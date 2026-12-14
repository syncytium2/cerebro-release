"""Smart-concatenate results (_sct waves) out of packed Igor experiments, at the precision Igor stored.

    python tools/pxp_sct.py FILE.pxp [FILE.pxp ...]                     list every _sct wave
    python tools/pxp_sct.py FILE.pxp ... -o out.csv [--only a_sct,b_sct] write them as CSV, every digit kept
    python tools/pxp_sct.py FILE.pxp ... --oracle data/oracle/smartconc  write test cases for the smart conc port
    python tools/pxp_sct.py FILE.pxp ... --runs OUT.json [--only a_sct]  write every stored version as a run, for the app
    python tools/pxp_sct.py FILE.pxp ... --spikes DIR [--only a_sct]     write spike files (docs/spike-file.md)
                            add --dat-series FILE.json (from scripts/dat-series.ts) so that, where the
                            experiment no longer says which series were joined, the recording does
                            add --pairing TABLE.tsv (from scripts/pair-imaging.ts) to record, in timeZero,
                            which imaging recording started with which of the cell's series

Why this exists. The lab's CSVs of event times were saved from Igor with 6 significant digits, so a
time past 1000 s is rounded to 10 ms. The experiment file still holds the wave as Igor computed it
(float64, or float32 in a few older files). This reads it from there.

The experiment files run to several GB, so this never loads one: it walks the file's records and
reads only the waves it wants. No packages needed. Only version-5 wave records are understood; any
other wave version is counted and reported, never guessed at.

--oracle writes one JSON per _sct wave: the series Igor concatenated (their start times, lengths and
peak times, from the copies smart conc leaves in the same data folder) and the _sct it produced.
Which series went in is not stored anywhere, so it is INFERRED: the largest set of series, in time
order, whose shifted peak times account for every _sct value. A series with no events leaves no trace
in _sct; those are settled by the recorded time in the wave note. A case is written only when the
set reproduces the count exactly; the JSON says how the selection was inferred.
"""

import argparse
import array
import datetime
import hashlib
import json
import os
import re
import struct
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from tool_version import tool_version, version_line  # noqa: E402

RAW_NAME = re.compile(r"^(?P<cell>.+?)g\d+s(?P<series>\d+)sw\d+t\d+$")


class Wave:
    __slots__ = ("path", "folder", "name", "dtype", "npnts", "dx", "x0", "note", "data")


def scan(path, want_data):
    """Yield a Wave for each version-5 numeric wave record. Data is read only if want_data(name) is true."""
    folders = ["root"]
    skipped = {}
    with open(path, "rb") as f:
        while True:
            head = f.read(8)
            if len(head) < 8:
                break
            rtype, _version, nbytes = struct.unpack("<HhI", head)
            rtype &= 0x7FFF
            start = f.tell()
            if rtype == 9:  # data folder start
                folders.append(f.read(min(nbytes, 32)).split(b"\0")[0].decode("latin-1"))
            elif rtype == 10:  # data folder end
                if len(folders) > 1:
                    folders.pop()
            elif rtype == 3:  # wave
                h = f.read(min(nbytes, 384))
                version = struct.unpack("<h", h[:2])[0] if len(h) >= 2 else None
                if version == 5 and len(h) >= 384:
                    wfm_size, formula_size, note_size = struct.unpack("<iii", h[4:16])
                    npnts, wtype = struct.unpack("<iH", h[76:82])
                    w = Wave()
                    w.path, w.folder = path, ":".join(folders)
                    w.name = h[92:124].split(b"\0")[0].decode("latin-1")
                    w.npnts = npnts
                    w.dx, w.x0 = struct.unpack("<d", h[148:156])[0], struct.unpack("<d", h[180:188])[0]
                    w.dtype = {2: "float32", 4: "float64"}.get(wtype)
                    w.data = None
                    if w.dtype and want_data(w.name):
                        a = array.array("f" if wtype == 2 else "d")
                        a.frombytes(f.read(npnts * a.itemsize))
                        if sys.byteorder == "big":
                            a.byteswap()
                        w.data = a
                    f.seek(start + 64 + wfm_size + formula_size)
                    w.note = f.read(note_size).decode("latin-1") if note_size > 0 else ""
                    yield w
                else:
                    key = f"wave record version {version}"
                    skipped[key] = skipped.get(key, 0) + 1
            f.seek(start + nbytes)
    if skipped:
        print(f"  {os.path.basename(path)}: not read: {skipped}", file=sys.stderr)


def note_keys(note):
    out = {}
    for part in re.split(r"[;\r\n]", note):
        if ":" in part:
            k, v = part.split(":", 1)
            out[k.strip()] = v.strip()
    return out


def fmt(x, dtype):
    # shortest text that reads back as the stored value
    return repr(x) if dtype == "float64" else "%.9g" % x


def has_events(s):
    return len(s["peakTimes"]) > 0 and s["peakTimes"][0] != 0


def five_digits(x):
    return float("%.5g" % x)


def infer_selection(sct, candidates, rec_duration, single=False):
    """The series Igor concatenated.

    A series with events is in if every one of its shifted peak times is in sct. A series with no
    events leaves no trace in sct, so those are settled by the recorded time in the wave note
    (RECDURATION, 5 significant digits): the subset whose lengths add up to it. With no note, none.
    If more than one such subset fits, nothing is returned: stating one of several as fact is worse
    than saying it is not known.

    `single`: the stored result is float32. Igor adds the offset inside a wave of the _ptb's type,
    so each stored value is float32(p + offset), and the sum must be rounded the same way to match.

    Candidates are tried in time order. Igor joined them in list order; a list that was ever out of
    time order will find no match here, which fails safe.
    """
    from itertools import combinations

    values = set(sct)
    rounded = (lambda x: struct.unpack("<f", struct.pack("<f", x))[0]) if single else (lambda x: x)
    for i, first in enumerate(candidates):  # the first series sets time zero, with or without events
        later = candidates[i:]
        firm = [s for s in later if has_events(s) and all(rounded(p + (s["start"] - first["start"])) in values for p in s["peakTimes"])]
        if not firm or sum(len(s["peakTimes"]) for s in firm) != len(sct):
            continue
        must = [] if has_events(first) else [first]
        if has_events(first) and first not in firm:
            continue
        empties = [s for s in later if not has_events(s) and s is not first]
        if rec_duration is None or len(empties) > 12:
            if must:
                continue
            return firm, "series without events left out: no RECDURATION to settle them"
        fitting = []
        for k in range(len(empties) + 1):
            for extra in combinations(empties, k):
                chosen = sorted(firm + must + list(extra), key=lambda s: s["start"])
                if five_digits(sum(s["duration"] for s in chosen)) == five_digits(rec_duration):
                    fitting.append(chosen)
        if len(fitting) == 1:
            return fitting[0], "series with events by their values; series without events by RECDURATION"
        if len(fitting) > 1:
            return None, None  # several sets of event-less series fit: not known from here
    return None, None


def candidates(w, raws, ptbs, folder):
    """Series of the _sct wave's cell found in one data folder of the same experiment, in time order."""
    cell = w.name[:-4]
    out = []
    for (path, fold, name), raw in raws.items():
        m = RAW_NAME.match(name)
        if path != w.path or fold != folder or m.group("cell") != cell:
            continue
        ptb = ptbs.get((path, fold, name))
        keys = note_keys(raw.note)
        if ptb is None or "START" not in keys:
            continue
        dur = keys.get("DURATION")
        out.append({
            "name": name, "series": int(m.group("series")), "start": float(keys["START"]),
            "duration": float(dur) if dur not in (None, "") else raw.npnts * raw.dx,
            "peakTimes": list(ptb.data), "peakTimesType": ptb.dtype,
            "label": keys.get("LABEL", ""), "dx": raw.dx,
        })
    out.sort(key=lambda s: s["start"])
    return out


def find_series(w, raws, ptbs):
    """(series, how, folder, how many were tried): smart conc's own copies first, then the originals in root."""
    rec = note_keys(w.note).get("RECDURATION")
    tried = 0
    for folder in dict.fromkeys([w.folder, "root"]):
        cands = candidates(w, raws, ptbs, folder)
        tried = max(tried, len(cands))
        if cands:
            chosen, how = infer_selection(list(w.data), cands, float(rec) if rec else None, single=w.dtype == "float32")
            if chosen:
                return chosen, how, folder, tried
    return None, None, None, tried


JAN_FIRST_1990 = 1580970496.0
MAC_BASE = 9561652096.0
WINDOWS_EPOCH = datetime.datetime(1601, 1, 1)


def acquisition_clock(stored):
    """HEKA's Windows recipe (TimeFormat.txt); same as acquisitionClock in src/core/heka.ts."""
    t = stored - JAN_FIRST_1990
    if t < 0:
        t += 4294967296.0
    whole = WINDOWS_EPOCH + datetime.timedelta(seconds=t + MAC_BASE)
    return whole.strftime("%Y-%m-%dT%H:%M:%S.") + "%03d" % (whole.microsecond // 1000)


def series_from_recording(times, note, rec_series):
    """Which series of the recording an Igor result was built from, when the experiment no longer says.

    The recording has every series' start stamp and length. A set of them fits when the recorded
    and total durations and every gap equal the wave note's (5 significant digits), and every
    event time falls inside one of the set's series. Returns the fitting sets: one is an answer,
    several is a question for a person, none means the result was not built from this recording
    as it stands.
    """
    from itertools import combinations

    num = lambda k: float(note[k]) if note.get(k) not in (None, "") else None
    lst = lambda k: [float(x) for x in note.get(k, "").split(",") if x != ""]
    duration, recorded, gs, ge = num("DURATION"), num("RECDURATION"), lst("GAPSTARTS"), lst("GAPENDS")
    found = []
    for i, first in enumerate(rec_series):
        rest = rec_series[i + 1:]
        if len(rest) > 14:
            return []
        for k in range(len(rest) + 1):
            for extra in combinations(rest, k):
                sel = [first] + list(extra)
                t0 = first["start"]
                if recorded is not None and five_digits(sum(x["duration"] for x in sel)) != five_digits(recorded):
                    continue
                if duration is not None and five_digits(sel[-1]["start"] + sel[-1]["duration"] - t0) != five_digits(duration):
                    continue
                gaps = [(a["start"] + a["duration"] - t0, b["start"] - t0) for a, b in zip(sel, sel[1:])]
                if len(gaps) != len(gs) or any(five_digits(a) != five_digits(x) or five_digits(b) != five_digits(y) for (a, b), x, y in zip(gaps, gs, ge)):
                    continue
                spans = [(x["start"] - t0, x["start"] - t0 + x["duration"]) for x in sel]
                if all(any(a - 1e-6 <= t <= b + 1e-6 for a, b in spans) for t in times):
                    found.append(sel)
    return found


def recording_fits(cell, times, note, recordings):
    """(stem, series set) for every way the stored result fits a recording.

    The cell's own recording is tried, then the other recordings of the same day: a second cell
    patched that day is often a later series of the first cell's file, not a file of its own.
    """
    recordings = recordings or {}
    day = re.match(r"\d{8}", cell)
    stems = [cell] + sorted(k for k in recordings if day and k != cell and k.startswith(day.group(0)))
    out = []
    for stem in stems:
        for sel in series_from_recording(times, note, recordings.get(stem, {}).get("series") or []):
            out.append((stem, sel))
    return out


def read_pairing(path):
    """Rows of the imaging pairing table (scripts/pair-imaging.ts) whose pairing is settled."""
    with open(path, encoding="utf-8") as f:
        lines = [line.rstrip("\r\n") for line in f if line.strip()]
    head = lines[0].split("\t")
    need = {"slice", "dat_file", "triggered_series", "clock_difference_s", "pairing_settled", "imaging_start_local"}
    if need - set(head):
        sys.exit(f"{path}: not a pairing table with imaging start times (missing {', '.join(sorted(need - set(head)))})")
    rows = [dict(zip(head, line.split("\t"))) for line in lines[1:]]
    return [r for r in rows if r["pairing_settled"] == "yes" and r["dat_file"] and r["triggered_series"]], os.path.basename(path)


def imaging_for(series, pairing):
    """timeZero.imaging: the imaging recordings that started with one of this file's series.

    Same rule as imagingFor in src/core/pairing.ts. The offset is the triggered series' place on
    the file's own time axis, so times minus offset_s are on that imaging recording's clock.
    """
    if not pairing:
        return []
    rows, table = pairing
    out = []
    for r in rows:
        stem, n = re.sub(r"\.dat$", "", r["dat_file"], flags=re.I), int(r["triggered_series"])
        hit = None
        for s in series:
            m = RAW_NAME.match(s["wave"])
            if s["series"] == n and m and m.group("cell") == stem:
                hit = s
                break
        if hit is None:
            continue
        out.append({"recording": r["slice"], "start": r["imaging_start_local"].replace(" ", "T"), "triggeredSeries": n,
                    "offset_s": hit["offset_s"], "clockDifference_s": float(r["clock_difference_s"]),
                    "source": "wall clocks of the two recordings; " + table})
    return out


def spike_file_text(d):
    """Same layout as serializeSpikeFile in src/core/spikeFile.ts: times one per line."""
    times = d["times"]
    head = json.dumps({**d, "times": "@@TIMES@@"}, indent=2, ensure_ascii=False)
    body = "[]" if not times else "[\n" + ",\n".join("    " + repr(t) for t in times) + "\n  ]"
    return head.replace('"@@TIMES@@"', body) + "\n"


def write_spike_files(scts, raws, ptbs, out_dir, only, commit, recordings=None, pairing=None):
    os.makedirs(out_dir, exist_ok=True)
    by_cell = {}
    for w in scts:
        if only is None or w.name in only:
            by_cell.setdefault(w.name[:-4], []).append(w)
    written = unchanged = 0
    for cell, waves in sorted(by_cell.items()):
        if any(list(w.data) != list(waves[0].data) for w in waves[1:]):
            where = "; ".join(f"{os.path.basename(w.path)} {w.folder} n={w.npnts}" for w in waves)
            print(f"  {cell}: {len(waves)} different versions ({where}); none written. Give one experiment, or the one you mean.", file=sys.stderr)
            continue
        w = waves[0]
        times = [float(x) for x in w.data]
        if any(t != t or t in (float("inf"), float("-inf")) for t in times):
            print(f"  {cell}: holds a value that is not a finite number; not written", file=sys.stderr)
            continue
        note = note_keys(w.note)
        chosen, how, folder, tried = find_series(w, raws, ptbs)
        num = lambda k: float(note[k]) if note.get(k) not in (None, "") else None
        lst = lambda k: [float(x) for x in note.get(k, "").split(",") if x != ""]
        if chosen:
            t0 = chosen[0]["start"]
            series, gaps, end = [], [], None
            for s in chosen:
                off = s["start"] - t0
                if end is not None:
                    gaps.append({"start_s": end, "end_s": off})
                end = off + s["duration"]
                has = len(s["peakTimes"]) > 0 and s["peakTimes"][0] != 0
                series.append({"series": s["series"], "wave": s["name"], "label": s["label"], "offset_s": off,
                               "duration_s": s["duration"], "sampleInterval_s": s["dx"], "events": len(s["peakTimes"]) if has else 0})
            zero = {"series": chosen[0]["series"], "wave": chosen[0]["name"], "patchmasterTime": t0,
                    "localClock": acquisition_clock(t0),
                    "chosenBy": "inferred from the Igor experiment: the first of the series whose events make up the stored times (" + how + ")"}
            duration, recorded = end, sum(s["duration"] for s in chosen)
            src_note = f"series, gaps and durations rebuilt from the waves in {folder} of the experiment"
        else:
            fits = recording_fits(cell, times, note, recordings)
        if not chosen and len(fits) == 1:
            stem, sel = fits[0]
            where = f"{stem}.dat, a recording named for another cell of the same day" if stem != cell else "the recording"
            t0 = sel[0]["start"]
            spans = [(x["start"] - t0, x["start"] - t0 + x["duration"]) for x in sel]
            series = [{"series": x["series"], "wave": x["wave"], "label": x["label"], "offset_s": a,
                       "duration_s": x["duration"], "sampleInterval_s": x["dx"],
                       "events": sum(1 for t in times if a - 1e-6 <= t <= b + 1e-6)} for x, (a, b) in zip(sel, spans)]
            gaps = [{"start_s": spans[i][1], "end_s": spans[i + 1][0]} for i in range(len(spans) - 1)]
            zero = {"series": sel[0]["series"], "wave": sel[0]["wave"], "patchmasterTime": t0, "localClock": acquisition_clock(t0),
                    "chosenBy": "recovered from " + where + ": the only set of its series whose lengths and gaps equal the "
                                "stored result's and that contains every event time. It is the series Igor counted from; "
                                "whether that was the series triggered with the imaging is not checked here"}
            duration, recorded = spans[-1][1], sum(x["duration"] for x in sel)
            src_note = "series, gaps and durations rebuilt from the PatchMaster recording " + os.path.basename(recordings[stem]["path"])
        elif not chosen:
            series = []
            day = sorted(k for k in (recordings or {}) if k.startswith(cell[:8]))
            why = ("several sets of series fit: " + " or ".join(f"{st}.dat " + ",".join(str(x["series"]) for x in f) for st, f in fits[:4])) if fits else \
                  ("no set of the recording's series fits it" if day == [cell] else
                   f"no set of series of that day's recordings ({', '.join(day)}) fits it" if day else "no recording was available to check against")
            zero = {"series": None, "wave": None, "patchmasterTime": None, "localClock": None,
                    "chosenBy": "unknown: Igor did not record which series were joined, the waves beside the result no longer reproduce it, and " + why}
            duration, recorded = num("DURATION"), num("RECDURATION")
            gaps = [{"start_s": a, "end_s": b} for a, b in zip(lst("GAPSTARTS"), lst("GAPENDS"))]
            src_note = "durations and gaps are from Igor's wave note, which keeps 5 significant digits; the series joined are not known"
        imaging = imaging_for(series, pairing)
        if imaging:
            zero["imaging"] = imaging
        if w.dtype == "float32":
            src_note += "; Igor held these times in single precision (about 0.1 ms at 1000 to 2000 s)"
        existing = [n for n in os.listdir(out_dir) if re.match(re.escape(cell) + r"\.r\d+\.spikes\.json$", n)]
        revision = 1 + max([int(re.search(r"\.r(\d+)\.spikes\.json$", n).group(1)) for n in existing], default=0)
        d = {
            "format": "cerebro-spikes", "version": 1, "cell": cell, "revision": revision,
            "source": {"kind": "igor-experiment", "file": os.path.basename(w.path), "bytes": os.path.getsize(w.path),
                       "version": w.folder + ":" + w.name, "precision": w.dtype, "note": src_note},
            "timeZero": zero, "units": "s", "times": times, "n": len(times),
            "sha256": hashlib.sha256(struct.pack("<%dd" % len(times), *times)).hexdigest(),
            "duration_s": duration, "recorded_s": recorded, "gaps": gaps, "series": series, "excluded": [],
            "detection": {"preset": None, "overrides": {}, "settings": None},
            "review": {"reviewed": None, "by": None, "at": None, "rejected": 0, "added": 0},
            "provenance": {"tool": "cerebro tools/pxp_sct.py", "commit": commit, **version_fields(),
                           "created": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")},
        }
        if existing:
            latest = max(existing, key=lambda n: int(re.search(r"\.r(\d+)\.spikes\.json$", n).group(1)))
            was = json.load(open(os.path.join(out_dir, latest), encoding="utf-8"))
            same = lambda a, b: {k: v for k, v in a.items() if k not in ("revision", "provenance")} == {k: v for k, v in b.items() if k not in ("revision", "provenance")}
            if same(was, json.loads(spike_file_text(d))):
                unchanged += 1
                continue
        with open(os.path.join(out_dir, f"{cell}.r{revision}.spikes.json"), "x", encoding="utf-8", newline="\n") as f:
            f.write(spike_file_text(d))
        written += 1
    print(f"wrote {written} spike files for {len(by_cell)} cells to {out_dir}; {unchanged} already there unchanged", file=sys.stderr)


def git_commit():
    return tool_version()["commit"]


def version_fields():
    """The tool's version, its date and the repo's born-on date, for a file's provenance (tool_version.py)."""
    v = tool_version()
    return {"version": v["version"], "versionDate": v["versionDate"], "born": v["born"]}


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--version", action="version", version=version_line(name="cerebro tools/pxp_sct.py"))
    ap.add_argument("pxp", nargs="+")
    ap.add_argument("-o", "--out", help="CSV to write, in the lab's format (single-quoted names, CR line ends)")
    ap.add_argument("--only", help="comma-separated wave names to export; default all")
    ap.add_argument("--oracle", help="folder for smart conc test cases (keep it under data/oracle/, which is never committed)")
    ap.add_argument("--spikes", help="folder for spike files, one per cell; never overwrites, a cell written again gets the next revision")
    ap.add_argument("--dat-series", help="JSON from scripts/dat-series.ts: the recordings' series, to recover which were joined")
    ap.add_argument("--runs", help="every stored version of each cell as a run (src/core/runs.ts), with the series it was built from, "
                                   "for the app to show several versions together. A name ending .json: one file. Otherwise a folder, "
                                   "one <cell>.runs.json per cell, never replaced (the data folder's runs/). Add --dat-series as for --spikes")
    ap.add_argument("--pairing", help="TSV from scripts/pair-imaging.ts: which series started with each imaging recording")
    args = ap.parse_args()

    need_inputs = bool(args.oracle or args.spikes or args.runs)
    wanted = lambda name: name.endswith("_sct") or (need_inputs and name.endswith("_ptb"))
    scts, ptbs, raws = [], {}, {}
    for path in args.pxp:
        for w in scan(path, wanted):
            if w.name.endswith("_sct") and w.data is not None:
                scts.append(w)
            elif w.name.endswith("_ptb") and w.data is not None:
                ptbs[(path, w.folder, w.name[:-4])] = w
            elif RAW_NAME.match(w.name):
                raws[(path, w.folder, w.name)] = w

    for w in scts:
        last = fmt(w.data[-1], w.dtype) if w.npnts else "-"
        print(f"{w.name}\t{w.dtype}\tn={w.npnts}\tlast={last}\t{w.folder}\t{os.path.basename(w.path)}")
    if not scts:
        print("no _sct waves found", file=sys.stderr)

    only = set(args.only.split(",")) if args.only else None
    if only and only - {w.name for w in scts}:
        sys.exit(f"not found: {', '.join(sorted(only - {w.name for w in scts}))}")

    if args.out:
        cols = [w for w in scts if only is None or w.name in only]
        names = [w.name for w in cols]
        dup = sorted({n for n in names if names.count(n) > 1})
        if dup:
            sys.exit(f"these waves appear more than once (several files or folders): {', '.join(dup)}. "
                     "Export one experiment at a time, or name the ones you want with --only.")
        rows = max((w.npnts for w in cols), default=0)
        lines = [",".join(f"'{n}'" for n in names)]
        for r in range(rows):
            lines.append(",".join(fmt(w.data[r], w.dtype) if r < w.npnts else "" for w in cols))
        with open(args.out, "w", newline="") as f:
            f.write("\r".join(lines) + "\r")
        print(f"wrote {args.out}: {len(cols)} columns, {rows} rows", file=sys.stderr)

    if args.oracle:
        os.makedirs(args.oracle, exist_ok=True)
        written = 0
        for w in scts:
            chosen, how, folder, tried = find_series(w, raws, ptbs)
            if not chosen:
                print(f"  {w.name}: no set of the {tried} series found reproduces its {w.npnts} values; no case written", file=sys.stderr)
                continue
            case = {
                "cell": w.name[:-4], "source": os.path.basename(w.path), "folder": w.folder,
                "selection": "inferred, not stored by Igor: " + how + "; inputs from " + folder,
                "sctType": w.dtype, "note": note_keys(w.note),
                "series": chosen, "sct": list(w.data),
            }
            with open(os.path.join(args.oracle, f"{os.path.basename(w.path)[:-4]}__{w.name[:-4]}.json".replace(" ", "_")), "w") as f:
                json.dump(case, f)
            written += 1
        print(f"wrote {written} of {len(scts)} cases to {args.oracle}", file=sys.stderr)

    if args.runs:
        recordings = json.load(open(args.dat_series, encoding="utf-8")) if args.dat_series else None
        runs, skipped = [], 0
        for w in scts:
            if only is not None and w.name not in only:
                continue
            cell, times = w.name[:-4], [float(x) for x in w.data]
            chosen, how, folder, tried = find_series(w, raws, ptbs)
            if chosen:
                series = [{"wave": s["name"], "start": s["start"], "duration": s["duration"]} for s in chosen]
            else:
                fits = recording_fits(cell, times, note_keys(w.note), recordings)
                if len(fits) != 1:
                    print(f"  {cell} in {os.path.basename(w.path)}: the series it was built from cannot be told; not written", file=sys.stderr)
                    skipped += 1
                    continue
                series = [{"wave": x["wave"], "start": x["start"], "duration": x["duration"]} for x in fits[0][1]]
            saved = datetime.datetime.fromtimestamp(os.path.getmtime(w.path)).strftime("%Y-%m-%d")
            runs.append({"cell": cell, "name": f"{os.path.basename(w.path)} (saved {saved})", "series": series, "times": times})
        if args.runs.lower().endswith(".json"):
            with open(args.runs, "w", encoding="utf-8") as f:
                json.dump({"format": "cerebro-runs", "version": 1, "runs": runs}, f)
            print(f"wrote {len(runs)} runs to {args.runs}; {skipped} left out", file=sys.stderr)
        else:
            # a folder: one file per cell, <cell>.runs.json, as the app's data folder expects. Never replaced.
            os.makedirs(args.runs, exist_ok=True)
            by_cell = {}
            for r in runs:
                by_cell.setdefault(r["cell"], []).append(r)
            written = same = differs = 0
            for cell, rs in sorted(by_cell.items()):
                path = os.path.join(args.runs, cell + ".runs.json")
                doc = {"format": "cerebro-runs", "version": 1, "runs": rs}
                if os.path.exists(path):
                    if json.load(open(path, encoding="utf-8")) == doc:
                        same += 1
                    else:
                        differs += 1
                        print(f"  {path} exists and differs; left as it is", file=sys.stderr)
                    continue
                with open(path, "x", encoding="utf-8") as f:
                    json.dump(doc, f)
                written += 1
            print(f"wrote {written} runs files ({len(runs)} runs, {len(by_cell)} cells) to {args.runs}; {same} already there unchanged, "
                  f"{differs} there and different, {skipped} runs left out", file=sys.stderr)

    if args.spikes:
        recordings = json.load(open(args.dat_series, encoding="utf-8")) if args.dat_series else None
        write_spike_files(scts, raws, ptbs, args.spikes, only, git_commit(), recordings, read_pairing(args.pairing) if args.pairing else None)


if __name__ == "__main__":
    main()

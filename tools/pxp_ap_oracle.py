"""Make AP-analysis test cases from Igor experiments: the sweeps APpropV2_2 analysed, and the table it wrote.

    tools/.venv/bin/python tools/pxp_ap_oracle.py FILE.pxp... -o OUTDIR
    tools/.venv/bin/python tools/pxp_ap_oracle.py --version

For each run of an AP macro in an experiment's command history (`ap2ndDer(10000,0.5,7)` and the like), this writes
OUTDIR/<experiment>/<run>/:
  manifest.json   the macro call, the method it implies, its cutoff, delay and smoothing; each analysed wave
                  (iwave, name, x scaling, number of points); and Igor's results table, one row per AP, with the
                  APpropV2_2 column names (ap_analysis_v1_5.ipf, lines 1003-1019, coding-project 65e61e9).
  <wave>.f32      each analysed sweep exactly as Igor stored it (float32, volts, x in seconds).

Two generations of APpropV2_2 made the lab's tables, and the manifest says which (`code`, `igor_code`):
  current  `ap2ndDer`, `ap2way`, `ap2serieslist`, `ap2sweeplist` with a dsmooth argument: coding-project 26e000e
           (2024-06-25; the same at 65e61e9 and 97e5561). 17 columns, table `<wave>_alldata<dsmooth>`.
  old      `ap()`, the first-derivative macro the lab used until June 2024. APpropV2_2's computation was the same
           from e1a4d7f (2021-02-24) through d117a88 (2022-12-13) to 71f9a78 (2024-06-11): dV/dt is not smoothed
           (ap() passes smoothing=1, and FindLevel /B=1 averages nothing); the backward search from the dV/dt peak
           runs to x = 0, not to the step onset; the window about each level crossing is 5 ms before and 10 ms after
           (later 10 and 20). 13 columns, table `<wave>_alldata`. ap() asks for its cutoff and delay in dialogs, so
           the call shows neither: the delay is read from what APpropV2_2 printed ("delay to current step"), the
           cutoff from the macro's own `print threshold` after the run. That code also printed, per AP, "ap thresh
           info: threshold, threshold_time, threshold_time - APloc" (6 significant digits), kept as `printed`.

Which sweeps a run analysed comes from what the run printed: APpropV2_2 prints "iwave wavename nspikes" for each wave.
The table is `<first wave>_alldata<dsmooth>`; a later run that starts on the same wave overwrites it, so only the last
such run is a test case. Nothing is inferred that the experiment does not say.

Reads the packed file record by record (as pxp_sct.py does), so experiments igor2 cannot load still work.
"""
import argparse
import json
import os
import re
import struct
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from tool_version import tool_version, version_line  # noqa: E402

COLUMNS = [
    "iwave", "spike", "interval", "APloc_corrected", "APampRel", "APfwhm", "AHPamp", "AHPloc", "AHPmin",
    "dAPriseMax", "threshold", "baseline", "APamp", "threshold_time_minus_delay", "minThreshold",
    "minThreshold_time", "minThresholdV",
]
MACROS = {
    # macro name: (method, which argument is the cutoff, the delay, dsmooth) as `! macros - v11.ipf` defines them
    "ap2ndder": "d2",
    "ap2serieslist": "d2",
    "ap2sweeplist": "d2",
    "ap2way": "d1",
    "ap": "d1",  # the old macro (module text)
}
CURRENT = "ap_analysis_v1_5.ipf APpropV2_2, coding-project master 65e61e9 (macros: ! macros - v11.ipf)"
OLD = ("ap_analysis_v1_5.ipf APpropV2_2 as at coding-project d117a88 (computation unchanged from e1a4d7f, 2021-02-24, "
       "to 71f9a78, 2024-06-11), run by the macro ap() in ! macros - v11.ipf (smoothing=1)")
NUM = r"[-+]?(?:\d+\.?\d*(?:[eE][-+]?\d+)?|\.\d+(?:[eE][-+]?\d+)?|NaN|inf)"


def records(path):
    """Yield (record type, folder path, bytes) for every record, reading only what is asked for later."""
    with open(path, "rb") as f:
        folders = ["root"]
        while True:
            head = f.read(8)
            if len(head) < 8:
                return
            rtype, _v, n = struct.unpack("<HhI", head)
            rtype &= 0x7FFF
            start = f.tell()
            if rtype == 9:
                folders.append(f.read(min(n, 32)).split(b"\0")[0].decode("latin-1"))
            elif rtype == 10:
                if len(folders) > 1:
                    folders.pop()
            else:
                yield rtype, ":".join(folders), f, start, n
            f.seek(start + n)


def wave_header(f, n):
    h = f.read(min(n, 384))
    if len(h) < 384 or struct.unpack("<h", h[:2])[0] != 5:
        return None
    wfm, formula, note = struct.unpack("<iii", h[4:16])
    npnts, wtype = struct.unpack("<iH", h[76:82])
    return {
        "name": h[92:124].split(b"\0")[0].decode("latin-1"),
        "npnts": npnts,
        "wtype": wtype,
        "ndim": list(struct.unpack("<4i", h[132:148])),
        "dx": struct.unpack("<d", h[148:156])[0],
        "x0": struct.unpack("<d", h[180:188])[0],
    }


def scan(path):
    history, waves = [], {}
    for rtype, folder, f, start, n in records(path):
        if rtype == 2:
            history.append(f.read(n).decode("utf-8", errors="replace"))
        elif rtype == 3 and folder == "root":
            w = wave_header(f, n)
            if w:
                w["offset"] = start + 384
                waves[w["name"]] = w
    return "\n".join(history).replace("\r", "\n"), waves


def runs_in(history):
    """Each AP macro call and the waves it printed, in order. For the old ap() macro, also the delay and cutoff it
    printed and its per-AP "ap thresh info" lines."""
    bullet = ("•", "â\u0080¢", "â¢")  # Igor marks each command run with a bullet
    out = []
    cur = None
    for line in history.split("\n"):
        s = line.strip().lstrip("﻿")
        m = re.match(r"•?\s*(ap2ndDer|ap2way|ap2serieslist|ap2sweeplist)\s*\(([^)]*)\)", s, re.I)
        # the old macro takes no arguments; only a command line counts
        old = re.match(r"•\s*ap\s*\(\s*\)\s*$", s)
        if m or old:
            args = [x.strip() for x in m.group(2).split(",")] if m else []
            cur = {"call": s.lstrip("".join(bullet)), "macro": m.group(1) if m else "ap", "args": args, "waves": [],
                   "printed": {}, "tail": []}
            out.append(cur)
            continue
        if cur is None:
            continue
        if line.startswith(bullet):
            cur = None
            continue
        if "USING 2ND DERIVATIVE" in line:  # printed per AP by the current code when use2ndDer=1
            cur["n2nd"] = cur.get("n2nd", 0) + 1
            continue
        d = re.match(r"^\s+appropV2_2, delay to current step:\s+(" + NUM + r")\s*$", line)
        if d:
            cur["delay_printed"] = float(d.group(1))
            continue
        w = re.match(r"^\s+(\d+)\s+(\S+)\s+(\d+)\s*$", line)
        if w:
            cur["waves"].append({"iwave": int(w.group(1)), "name": w.group(2), "nspikes": int(w.group(3))})
            cur["tail"] = []
            continue
        t = re.match(r"^\s+ap thresh info:\s+(" + NUM + r")\s+(" + NUM + r")\s+(" + NUM + r")\s*$", line)
        if t and cur["waves"]:
            cur["printed"].setdefault(cur["waves"][-1]["name"], []).append([float(t.group(k)) for k in (1, 2, 3)])
            continue
        n = re.match(r"^\s+(" + NUM + r")\s*$", line)
        if n and cur["waves"]:
            cur["tail"].append(float(n.group(1)))  # ap(): `print appropV2_2(...)` (NaN), then `print threshold`
    for r in out:
        if r["macro"] == "ap" and len(r["tail"]) >= 2:
            r["cutoff_printed"] = r["tail"][1]
    return out


def read_data(path, w):
    import array

    a = array.array("f" if w["wtype"] == 2 else "d")
    with open(path, "rb") as f:
        f.seek(w["offset"])
        a.frombytes(f.read(w["npnts"] * a.itemsize))
    if sys.byteorder == "big":
        a.byteswap()
    return a


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    p.add_argument("files", nargs="*")
    p.add_argument("-o", "--out")
    p.add_argument("--version", action="store_true")
    a = p.parse_args(argv)
    if a.version:
        print(version_line())
        return 0
    if not a.files or not a.out:
        p.error("give .pxp files and -o OUTDIR")
    v = tool_version()
    print(version_line(v))
    for path in a.files:
        exp = os.path.splitext(os.path.basename(path))[0]
        history, waves = scan(path)
        runs = runs_in(history)
        made = 0
        last_for_table = {}
        for i, r in enumerate(runs):
            # A series-list macro calls APpropV2_2 once per series, and each call numbers its waves from 0 and writes
            # its own table, named after its own first wave. So a run is cut where iwave starts again.
            segs = []
            for w in r["waves"]:
                if not segs or w["iwave"] <= segs[-1][-1]["iwave"]:
                    segs.append([])
                segs[-1].append(w)
            dsmooth = r["args"][2] if len(r["args"]) > 2 else ""
            for k, seg in enumerate(segs):
                last_for_table[f"{seg[0]['name']}_alldata{dsmooth}"] = (i, k, seg)
        for table, (i, k, seg) in last_for_table.items():
            r = {**runs[i], "waves": seg}
            t = waves.get(table)
            if not t:
                print(f"  {exp}: run {i} ({r['call']}): no table {table}", file=sys.stderr)
                continue
            nrows, ncols = t["ndim"][0], max(1, t["ndim"][1])
            flat = read_data(path, t)
            rows = [[flat[rr + nrows * c] for c in range(ncols)] for rr in range(nrows)]  # Igor stores column by column
            macro = r["macro"].lower()
            old = r["macro"] == "ap"
            if old and ("cutoff_printed" not in r or "delay_printed" not in r):
                print(f"  {exp}: run {i} ({r['call']}): its cutoff or delay was not printed", file=sys.stderr)
                continue
            if MACROS.get(macro) == "d2" and not r.get("n2nd") and nrows:
                # Before 2950596 (2024-06-13) these macros ran the 1st derivative with FindLevel /B=10 (jenn3.pxp,
                # jenn4.pxp in Dropbox `jenn thresh/`): development code, not described here. Say so; do not label it.
                print(f"  {exp}: run {i} ({r['call']}): APs but no 2nd-derivative printout; made by the June 2024 "
                      "development code, not a case", file=sys.stderr)
                continue
            out = os.path.join(a.out, exp, f"run{i}" + (f"s{k}" if k else ""))
            os.makedirs(out, exist_ok=True)
            entries = []
            for w in r["waves"]:
                rec = waves.get(w["name"])
                if not rec or rec["wtype"] != 2:
                    print(f"  {exp}: {w['name']} missing or not float32", file=sys.stderr)
                    continue
                with open(os.path.join(out, f"{w['name']}.f32"), "wb") as f:
                    f.write(read_data(path, rec).tobytes())
                entries.append({**w, "file": f"{w['name']}.f32", "dx": rec["dx"], "x0": rec["x0"], "npnts": rec["npnts"]})
            manifest = {
                "tool": {"name": "tools/pxp_ap_oracle.py", **v, "line": version_line(v)},
                "experiment": os.path.basename(path),
                "call": r["call"],
                "method": MACROS.get(macro),
                "code": "old" if old else "current",
                "cutoff": r["cutoff_printed"] if old else float(r["args"][0]) if r["args"] and r["args"][0] else None,
                "delay_s": r["delay_printed"] if old else float(r["args"][1]) if len(r["args"]) > 1 and r["args"][1] else None,
                # old: dV/dt not smoothed. 1 means none, to Igor (it smooths when dsmooth > 1) as to cerebro's box2way
                "dsmooth": 1 if old else int(float(r["args"][2])) if len(r["args"]) > 2 and r["args"][2] else None,
                "front_ms": 5 if old else 10,
                "back_ms": 10 if old else 20,
                "search_to": "x = 0" if old else "delay",
                "igor_code": OLD if old else CURRENT,
                "printed": r["printed"] if old else {},
                "table": table,
                "columns": COLUMNS[:ncols],
                "rows": rows,
                "waves": entries,
            }
            with open(os.path.join(out, "manifest.json"), "w") as f:
                json.dump(manifest, f, indent=1)
            made += 1
            print(f"{exp}: run {i}, {r['call']}: {len(entries)} waves, {nrows} APs in {table}")
        if not made:
            print(f"{exp}: no run with a table", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())

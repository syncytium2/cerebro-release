"""Export the sweeps of NWB intracellular recordings to cerebro's sweep format (docs/cc-sweeps.md).

  python tools/nwb_icephys.py FILE.nwb... -o OUTDIR
  python tools/nwb_icephys.py --version

Each NWB file becomes OUTDIR/<name>.cc.json (what every sweep is) and OUTDIR/<name>.cc.f32 (the samples). The values
are written as the file stores them, before its conversion factor, and nothing is corrected: the file's own unit,
conversion and series type go into the JSON beside the samples, and where they contradict one another, the kind of
recording, or the size of the values, the sweep carries a flag that says so. A reader decides what to do about a
flag; this tool does not.

Stimulus and response are paired by the NWB `sweep_number` attribute (and, where several stimuli share a sweep number,
by the electrode each links to), not by name or position. Stimuli that pair with no response, and entries that are
not series, are listed in the manifest's `notes`.

Needs h5py and numpy (the DANDI/NWB environment has both). Reads HDF5 directly, so it does not depend on the
file's NWB extensions loading. src/core/nwbSweeps.ts is the same reader in the page; the two agree exactly
(src/core/nwbSweeps.data.test.ts).
"""
import argparse
import hashlib
import json
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from tool_version import tool_version, version_line  # noqa: E402

FORMAT = "cerebro.cc-sweeps/1"
CURRENT_CLAMP = {"CurrentClampSeries", "IZeroClampSeries"}
VOLTAGE_CLAMP = {"VoltageClampSeries"}
# Responses recorded against a command, so a missing stimulus is worth a flag (I=0 has none by design).
COMMANDED = {"CurrentClampSeries", "VoltageClampSeries"}
# Conversions that turn a stored number into volts, or into amperes, as a recording would plausibly store them.
VOLT_SCALES = {1.0, 1e-3, 1e-6}
AMP_SCALES = {1.0, 1e-9, 1e-12}
# At most about this many samples, evenly spaced, decide whether a voltage's size is plausible.
PROBE = 10000
NAMES_SHOWN = 5


def text(v):
    """A string from an attribute or dataset; an array of strings (DANDI 001893 stores session_description as one)
    is joined with commas, as the page's String() does."""
    import numpy as np

    if isinstance(v, np.ndarray) and v.dtype.kind in "SOU":
        return ",".join(text(x) for x in v.ravel())
    return v.decode() if isinstance(v, bytes) else str(v)


def first(v):
    """A scalar from an attribute or dataset that may be an array of one (DANDI 001893 stores starting_time so)."""
    import numpy as np

    a = np.asarray(v).ravel()
    return a[0] if a.size else float("nan")


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


def near(x, scales):
    # files store the conversion as float32 as often as float64 (001893: 0.0010000000474974513), so 1e-6 relative
    return any(abs(x - s) <= 1e-6 * s for s in scales)


def fmt_rate(x):
    return "none" if x is None else f"{x:g}"


def is_series(node):
    import h5py

    return isinstance(node, h5py.Group) and isinstance(node.get("data"), h5py.Dataset)


def electrode_of(f, group):
    import h5py

    link = f.get(group.name + "/electrode", getlink=True) if "electrode" in group else None
    return link.path.rsplit("/", 1)[-1] if isinstance(link, h5py.SoftLink) and link.path else None


def series_info(f, group):
    data = group["data"]
    a = group.attrs
    st = group["starting_time"] if "starting_time" in group else None
    rate = st.attrs.get("rate") if st is not None else None
    t0 = float(first(st[()])) if st is not None else None
    desc = text(a.get("description", ""))
    try:
        meta = json.loads(desc)
    except ValueError:
        meta = None
    return {
        "name": group.name.rsplit("/", 1)[-1],
        "type": text(a.get("neurodata_type", "")),
        "unit": text(data.attrs.get("unit", "")),
        "conversion": float(first(data.attrs.get("conversion", 1.0))),
        "offset": float(first(data.attrs.get("offset", 0.0))),
        # a rate that is not a positive number (NaN, 0) is no rate: the sweep is flagged and not measured
        "rate": float(first(rate)) if rate is not None and float(first(rate)) > 0 else None,
        "startingTime": None if t0 is None or math.isnan(t0) else t0,
        "n": int(data.size),
        "dtype": str(data.dtype),
        "sweepNumber": int(first(a["sweep_number"])) if "sweep_number" in a else None,
        "electrode": electrode_of(f, group),
        "stimulusDescription": text(a.get("stimulus_description", "")),
        "description": meta if meta is not None else desc,
    }, t0 is not None and math.isnan(t0)


def median_size(s, d):
    """Median size of the finite values in the file's unit, from every k-th sample (k = n // PROBE, at least 1); the
    upper median, as src/core/ccSweeps.ts medianSize."""
    import numpy as np

    k = max(1, d.size // PROBE)
    v = np.abs(d[::k].astype(np.float64) * s["conversion"] + s["offset"])
    v = np.sort(v[np.isfinite(v)])
    return float(v[v.size // 2]) if v.size else None


def max_size(s, d):
    import numpy as np

    v = np.abs(d.astype(np.float64) * s["conversion"] + s["offset"])
    v = v[np.isfinite(v)]
    return float(v.max()) if v.size else None


def flags_for(resp, stim, rdata=None, sdata=None):
    """The same sentences, in the same order, as src/core/ccSweeps.ts flagsFor."""
    out = []
    cc = resp["type"] in CURRENT_CLAMP
    vc = resp["type"] in VOLTAGE_CLAMP
    if resp["type"].endswith("StimulusSeries"):
        out.append(f"a {resp['type']} is stored under acquisition, where the responses go")
    if cc and resp["unit"] != "volts":
        out.append(f"response is {resp['type']} but its unit is {resp['unit']!r}, not volts")
    if cc and not near(resp["conversion"], VOLT_SCALES):
        out.append(f"response conversion {resp['conversion']:g} does not scale a stored voltage to volts")
    if vc and not near(resp["conversion"], AMP_SCALES):
        out.append(f"response conversion {resp['conversion']:g} does not scale a stored current to amperes")
    if rdata is not None and cc and resp["unit"] == "volts":
        m = median_size(resp, rdata)
        if m is not None and m > 1:
            out.append("by the file's unit and conversion the voltage sits beyond 1 V (median size); no cell does: it looks like mV labelled volts")
    if rdata is not None and vc and resp["unit"] == "amperes":
        m = max_size(resp, rdata)
        if m is not None and m > 1e-6:
            out.append("by the file's unit and conversion the current reaches beyond 1 µA; no patch recording does: it looks like pA or nA labelled amperes")
    if resp["rate"] is None:
        out.append("response has no sampling rate (starting_time has no rate)")
    if stim is None:
        if resp["type"] in COMMANDED:
            out.append("no stimulus with this sweep number")
    else:
        if cc and stim["type"] != "CurrentClampStimulusSeries":
            out.append(f"current-clamp response paired with a {stim['type']}")
        if cc and stim["unit"] != "amperes":
            out.append(f"stimulus of a current-clamp sweep has unit {stim['unit']!r}, not amperes")
        if sdata is not None and cc and stim["unit"] == "amperes":
            m = max_size(stim, sdata)
            if m is not None and m > 1e-6:
                out.append("by the file's unit and conversion the stimulus reaches beyond 1 µA; no patch stimulus does: it looks like pA labelled amperes")
        if stim["n"] != resp["n"]:
            out.append(f"stimulus has {stim['n']} samples, response {resp['n']}")
        if stim["rate"] != resp["rate"]:
            out.append(f"stimulus rate {fmt_rate(stim['rate'])} differs from response rate {fmt_rate(resp['rate'])}")
    return out


def listed(names):
    more = f", and {len(names) - NAMES_SHOWN} more" if len(names) > NAMES_SHOWN else ""
    return ", ".join(names[:NAMES_SHOWN]) + more


def export(path, outdir, version):
    import h5py
    import numpy as np

    name = os.path.splitext(os.path.basename(path))[0]
    with h5py.File(path, "r") as f:
        not_series = []

        def read_group(gpath):
            out = []
            g = f[gpath] if gpath in f else {}
            for k in g:
                if is_series(g[k]):
                    info, t0nan = series_info(f, g[k])
                    out.append(info | {"_g": g[k], "_t0nan": t0nan, "_d": np.asarray(g[k]["data"][()], dtype="<f4").ravel()})
                else:
                    not_series.append(f"{gpath}/{k}")
            return out

        acq = read_group("acquisition")
        stims = {}
        for s in read_group("stimulus/presentation"):
            stims.setdefault(s["sweepNumber"], []).append(s)
        acq.sort(key=lambda r: (r["sweepNumber"] if r["sweepNumber"] is not None else 1 << 30, r["name"]))

        subj = f["general/subject"] if "general/subject" in f else None
        subject = {k: text(subj[k][()]) for k in subj} if subj is not None else {}
        session = text(f["session_description"][()]) if "session_description" in f else ""
        experiment = text(f["general/experiment_description"][()]) if "general/experiment_description" in f else ""

        sweeps, chunks, at, used = [], [], 0, set()
        for r in acq:
            cands = stims.get(r["sweepNumber"], []) if r["sweepNumber"] is not None else []
            if len(cands) > 1 and r["electrode"]:
                same = [s for s in cands if s["electrode"] == r["electrode"]]
                if len(same) == 1:
                    cands = same
            stim = cands[0] if len(cands) == 1 else None
            if stim is not None:
                used.add(id(stim))
            flags = flags_for(r, stim, r["_d"], stim["_d"] if stim is not None else None)
            if len(cands) > 1:
                flags.append(f"{len(cands)} stimuli share this sweep number; none paired")
            if r["_t0nan"]:
                flags.append("response starting_time is NaN")
            if stim is not None and stim["_t0nan"]:
                flags.append("stimulus starting_time is NaN")
            entry = {}
            for role, s in (("response", r), ("stimulus", stim)):
                if s is None:
                    entry[role] = None
                    continue
                d = s["_d"]
                info = {k: v for k, v in s.items() if not k.startswith("_")}
                info["at"] = at
                at += d.size
                chunks.append(d)
                entry[role] = info
            entry["flags"] = flags
            sweeps.append(entry)
        notes = []
        orphans = sorted(s["name"] for ss in stims.values() for s in ss if id(s) not in used)
        if orphans:
            notes.append(f"{len(orphans)} stimulus series are paired with no response, so are not shown: {listed(orphans)}")
        if not_series:
            notes.append(f"{len(not_series)} entries are not series, so are not shown: {listed(not_series)}")

    os.makedirs(outdir, exist_ok=True)
    bin_name = name + ".cc.f32"
    with open(os.path.join(outdir, bin_name), "wb") as out:
        for c in chunks:
            out.write(c.tobytes())
    manifest = {
        "format": FORMAT,
        "tool": {"name": "tools/nwb_icephys.py", **version, "line": version_line(version)},
        "source": {"file": os.path.basename(path), "sha256": sha256(path)},
        "name": name,
        "subject": subject,
        "sessionDescription": session,
        "experimentDescription": experiment,
        "samples": {"file": bin_name, "dtype": "float32", "endian": "little", "count": at},
        "sweeps": sweeps,
        "notes": notes,
    }
    with open(os.path.join(outdir, name + ".cc.json"), "w", encoding="utf-8") as out:
        json.dump(manifest, out, indent=1, ensure_ascii=False, allow_nan=False)
    nflag = sum(1 for s in sweeps if s["flags"])
    print(f"{name}: {len(sweeps)} sweeps, {nflag} flagged -> {outdir}")
    return manifest


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    p.add_argument("files", nargs="*", help="NWB files")
    p.add_argument("-o", "--out", help="output folder")
    p.add_argument("--version", action="store_true", help="print the version and stop")
    a = p.parse_args(argv)
    if a.version:
        print(version_line())
        return 0
    if not a.files or not a.out:
        p.error("give NWB files and -o OUTDIR")
    v = tool_version()
    print(version_line(v))
    for path in a.files:
        export(path, a.out, v)
    return 0


if __name__ == "__main__":
    sys.exit(main())

"""Run IPFX's spike detection on AP cases and write its thresholds, for scripts/ipfx-compare.ts.

  python tools/ipfx_cases.py CASES_ROOT -o ipfx.jsonl [--filter 0 5 ...]
  python tools/ipfx_cases.py --version

CASES_ROOT holds <experiment>/<run>/manifest.json and float32 sweeps in volts, the layout tools/pxp_ap_oracle.py writes
(the manifest's delay_s is the stimulus onset). Each sweep is run through IPFX's SpikeFeatureExtractor(start = onset,
end = the sweep's last sample) at its defaults except the filter, given in kHz (0 for none). Needs a Python with ipfx;
never ~/.venvs/nwb. The output names the IPFX version and this tool's version on its first line.
"""
import argparse
import json
import os
import sys
import warnings

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from tool_version import tool_version, version_line  # noqa: E402


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("root", nargs="?")
    p.add_argument("-o", "--out")
    p.add_argument("--filter", type=float, nargs="+", default=[0.0, 5.0], help="Bessel cutoffs to run, kHz (0: none)")
    p.add_argument("--version", action="store_true", help="print the version and stop")
    a = p.parse_args()
    if a.version:
        print(version_line())
        return
    if not a.root or not a.out:
        p.error("CASES_ROOT and -o are required")
    import numpy as np
    import importlib.metadata as md
    import logging
    warnings.filterwarnings("ignore")
    logging.disable(logging.CRITICAL)
    from ipfx.feature_extractor import SpikeFeatureExtractor
    v = tool_version()
    n = 0
    with open(a.out, "w") as out:
        out.write(json.dumps({"tool": {"name": "tools/ipfx_cases.py", **v, "line": version_line(v)}, "ipfx": md.version("ipfx"), "filters_kHz": a.filter}) + "\n")
        for exp in sorted(os.listdir(a.root)):
            for run in sorted(os.listdir(os.path.join(a.root, exp))):
                d = os.path.join(a.root, exp, run)
                if not os.path.exists(os.path.join(d, "manifest.json")):
                    continue
                m = json.load(open(os.path.join(d, "manifest.json")))
                for w in m["waves"]:
                    y = np.fromfile(os.path.join(d, w["file"]), dtype=np.float32).astype(np.float64)
                    t = w["x0"] + np.arange(len(y)) * w["dx"]
                    rec = {"exp": exp, "run": run, "wave": w["name"], "delay_s": m["delay_s"], "by_filter": {}}
                    for f in a.filter:
                        try:
                            df = SpikeFeatureExtractor(start=m["delay_s"], end=float(t[-1]), filter=f or None).process(t, y * 1e3, np.zeros_like(y))
                            rec["by_filter"][str(f)] = {"threshold": [int(x) for x in df["threshold_index"]] if len(df) else [],
                                                        "peak": [int(x) for x in df["peak_index"]] if len(df) else []}
                        except Exception as e:
                            rec["by_filter"][str(f)] = {"error": f"{type(e).__name__}: {e}"}
                    out.write(json.dumps(rec) + "\n")
                    n += 1
    print(f"wrote {a.out}: {n} sweeps ({version_line(v)})")


if __name__ == "__main__":
    main()

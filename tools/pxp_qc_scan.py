"""Screen Igor experiments for stored passive-property results: what could serve as an oracle for cerebro's QC.

    python3 tools/pxp_qc_scan.py FILE.pxp... [--json OUT.json]
    python3 tools/pxp_qc_scan.py --version

cerebro's current-clamp QC (src/core/apQc.ts passiveQc: Rin, tau, C, sag from the smallest negative current step) has
no Igor oracle yet (docs/parity.md). This lists, for each experiment, every trace of an Igor routine that measures
passive properties, so a candidate can be judged before anything is built on it. Igor code is coding-project
(`97e5561` unless noted); the routines and what they leave in an experiment:

Voltage clamp (a different measurement from cerebro's QC; an oracle only for a voltage-clamp passive port):
  panalSuperFly (get_passive_v4_1.ipf, last changed 2fa22f7, 2022-09-08): `<cell>_Rinput`, `_RinputOldStyle`,
  `_Rseries`, `_RseriesSub`, `_capa`, `_holdingc`, `_passn`; one row per "passive" series (-5 mV, 20 ms), measured
  on the series average `<series>sw1t1_avl` that it also stores.

Current clamp (what cerebro's QC measures):
  CCcap (ap_analysis_v1_5.ipf, last changed 2c778ed, 2020-04-24): stores nothing; prints one line per sweep,
  "<wave> Vbase ... dI ... tau: ... Rin: ... fit rin ... Cap: ... fit cap ...", so only the command history keeps it.
  eventM with m_rin=1 (event_analysis v0-2.ipf): `pspRin`, `pspMemTau` (a -5 pA, 100 ms pulse inside PSP sweeps).
  ccpass (psp_measure v3_0.ipf): `ccpassrin`, `ccpassbaseline`.
  analyzeAllHyperpolWaves (JJ_hyperpolAnalysis.ipf, 46b5cc5, 2022-03-15): `sagPeaks`, `SteadyStateAvgs`,
  `baselineAvgs`, `reboundPeaks`, `hyperpolWaves` (raw levels only; no sag ratio, no Rin, no tau).

Needs no packages; reads the packed file record by record, as tools/pxp_ap_oracle.py does.
"""
import argparse
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from pxp_ap_oracle import records, wave_header  # noqa: E402
from tool_version import tool_version, version_line  # noqa: E402

VC_SUFFIXES = ("_Rinput", "_RinputOldStyle", "_Rseries", "_RseriesSub", "_capa", "_holdingc")
CC_WAVES = {
    "eventM m_rin": ("pspRin", "pspMemTau"),
    "ccpass": ("ccpassrin", "ccpassbaseline"),
    "analyzeAllHyperpolWaves": ("sagPeaks", "SteadyStateAvgs", "baselineAvgs", "reboundPeaks", "hyperpolWaves"),
}
CCCAP_LINE = re.compile(r"Vbase.*dI.*tau:.*Rin:.*fit rin.*Cap:.*fit cap", re.I)


def scan(path):
    names, history = [], []
    for rtype, folder, f, start, n in records(path):
        if rtype == 2:
            history.append(f.read(n).decode("utf-8", errors="replace"))
        elif rtype == 3:
            w = wave_header(f, n)
            if w:
                names.append((folder, w["name"], w["npnts"]))
    history = "\n".join(history).replace("\r", "\n")
    short = {nm for _, nm, _ in names}
    vc = {}
    for folder, nm, npnts in names:
        if nm.endswith("_Rinput"):
            code = nm[: -len("_Rinput")]
            vc[code] = {"folder": folder, "series": npnts, "waves": [code + s for s in VC_SUFFIXES if code + s in short]}
    averages = sum(1 for _, nm, _ in names if nm.endswith("_avl"))
    cc = {k: [w for w in ws if w in short] for k, ws in CC_WAVES.items()}
    cc = {k: v for k, v in cc.items() if v}
    cccap = [ln.strip() for ln in history.split("\n") if CCCAP_LINE.search(ln)]
    calls = sorted({m.group(1) for m in re.finditer(r"•\s*(CCcap|cccapRunner|eventM|ccpass|analyzeAllHyperpolWaves)\b", history, re.I)})
    return {
        "experiment": os.path.basename(path),
        "voltage_clamp_passive": vc,
        "series_averages_avl": averages,
        "current_clamp_waves": cc,
        "cccap_printed_lines": len(cccap),
        "cccap_example": cccap[:3],
        "current_clamp_calls": calls,
    }


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    p.add_argument("files", nargs="*")
    p.add_argument("--json")
    p.add_argument("--version", action="store_true")
    a = p.parse_args(argv)
    v = tool_version()
    if a.version:
        print(version_line(v))
        return 0
    if not a.files:
        p.error("give .pxp files")
    print(version_line(v))
    out = []
    for path in a.files:
        r = scan(path)
        out.append(r)
        vc = ", ".join(f"{c} ({d['series']} series)" for c, d in r["voltage_clamp_passive"].items()) or "none"
        cc = "; ".join(f"{k}: {', '.join(ws)}" for k, ws in r["current_clamp_waves"].items())
        cc_parts = [x for x in [cc, f"CCcap printed {r['cccap_printed_lines']} lines" if r["cccap_printed_lines"] else "",
                                ("calls " + ", ".join(r["current_clamp_calls"])) if r["current_clamp_calls"] else ""] if x]
        print(f"{r['experiment']}: voltage clamp {vc}; {r['series_averages_avl']} series averages; "
              f"current clamp {' | '.join(cc_parts) or 'none'}")
    if a.json:
        with open(a.json, "w") as f:
            json.dump({"tool": {"name": "tools/pxp_qc_scan.py", **v, "line": version_line(v)}, "experiments": out}, f, indent=1)
    return 0


if __name__ == "__main__":
    sys.exit(main())

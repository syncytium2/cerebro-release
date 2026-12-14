"""Make Kv-kinetics test cases from an Igor experiment analysed with the masterKinetics panel (MKP).

    tools/.venv/bin/python tools/pxp_kv_oracle.py FILE.pxp -o OUTDIR
    tools/.venv/bin/python tools/pxp_kv_oracle.py --version

MKP names every result after the series it measured, `<datecode>s<series><suffix>`:
  _aPk         activation: peak of (raw series - subtraction series), its _timing, _tau; _gGHK, _gGHK_n, _gGHK_nC
               (Boltzmann coefficients), _gGHK_n_fit, _p (permeability)
  _aSS         sustained current: the subtraction series averaged at the end of the step; the same family of waves
  _iPk         inactivation: peak at the test pulse after one sweep was subtracted; _timing, _tau, _n, _nC
  _SIRI        onset of and recovery from inactivation: peaks of aligned, subtracted sweeps; _timing, _n; and
               `<datecode>s<series>_SIRItiming`, the variable interval of each sweep
and keeps intermediates under the raw sweeps' own names, `<datecode>g1s<series>sw<sweep>t<trace>`:
  t1, t2       the sweeps as loaded (current, V-mon)
  t1_sub       raw minus subtraction series, after the spike remover (activation)
  t1subSw<k>   raw minus sweep k (inactivation): k is the sweep chosen in the panel
  t1_a         aligned on the start of the test pulse (SIRI); t1_asubSw<k> minus sweep k

For each result series this writes OUTDIR/<experiment>/<datecode>s<series>.json: the results with their x scaling,
the panel's settings (root globals mkp_r1..r4, offsets, baseline, offline leak), the sweep subtracted where the
intermediates say, and the name of each intermediate, stored beside it as <name>.f32 (float32, as Igor kept it).
Nothing is inferred that the experiment does not say; which Igor code made it is for the test to state (the experiment
does not record it).
"""
import argparse
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from tool_version import tool_version, version_line  # noqa: E402

SUFFIXES = ["_aPk", "_aSS", "_iPk", "_SIRI"]
SETTINGS = [
    "mkp_r1start", "mkp_r1dur", "mkp_r1end", "mkp_r2start", "mkp_r2dur", "mkp_r2end",
    "mkp_r3start", "mkp_r3dur", "mkp_r3end", "mkp_r4start", "mkp_r4dur", "mkp_r4end",
    "actOff", "INactOff", "SIoff", "RIoff", "BL_tstart", "BL_tdelta",
    "offlineleaktoggleFLAG", "offlineleakseries", "offlineleakVm",
]


def name(k):
    return k.decode("latin-1") if isinstance(k, bytes) else str(k)


def load(path):
    """Waves and plain variables in the experiment's root folder."""
    from igor2 import packed
    _, fs = packed.load(path)
    root = fs["root"] if "root" in fs else fs[b"root"]
    waves, variables = {}, {}
    for k, v in root.items():
        n = name(k)
        if isinstance(v, dict):
            continue
        if type(v).__name__ == "WaveRecord":
            w = v.wave["wave"]
            h = w["wave_header"]
            x0 = h.get("sfB", h.get("hsB"))
            dx = h.get("sfA", h.get("hsA"))
            x0 = float(x0[0] if hasattr(x0, "__len__") else x0)
            dx = float(dx[0] if hasattr(dx, "__len__") else dx)
            waves[n] = (w["wData"], x0, dx)
        elif isinstance(v, bytes):
            variables[n] = v.decode("latin-1")
        else:
            try:
                variables[n] = float(v)
            except (TypeError, ValueError):
                pass
    return waves, variables


def values(d):
    return [None if x != x else float(x) for x in d.ravel().tolist()]


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("pxp", nargs="?")
    ap.add_argument("-o", "--out")
    ap.add_argument("--version", action="store_true")
    a = ap.parse_args(argv)
    v = tool_version()
    if a.version:
        print(version_line(v, "pxp_kv_oracle"))
        return 0
    if not a.pxp or not a.out:
        ap.error("give FILE.pxp and -o OUTDIR")
    waves, variables = load(a.pxp)
    settings = {k: variables.get(k) for k in SETTINGS}
    exp = os.path.splitext(os.path.basename(a.pxp))[0]
    outdir = os.path.join(a.out, exp)
    os.makedirs(outdir, exist_ok=True)

    results = {}
    for n in waves:
        m = re.fullmatch(r"(\d{8}[a-z])s(\d+)(_aPk|_aSS|_iPk|_SIRI)", n)
        if m:
            results.setdefault((m.group(1), int(m.group(2))), []).append(m.group(3))
    written = 0
    for (dc, sn), kinds in sorted(results.items()):
        base = f"{dc}s{sn}"
        case = {
            "tool": version_line(v, "pxp_kv_oracle"),
            "experiment": os.path.basename(a.pxp),
            "datecode": dc,
            "series": sn,
            "kinds": sorted(kinds),
            "settings": settings,
            "results": {},
            "intermediates": {},
        }
        for wn in sorted(waves):
            if wn == base + "_SIRItiming" or (wn.startswith(base + "_") and not wn.startswith(base + "_SIRItiming")):
                d, x0, dx = waves[wn]
                case["results"][wn[len(base):]] = {"x0": x0, "dx": dx, "y": values(d)}
        pat = re.compile(rf"{dc}g1s{sn}sw(\d+)t(\d)(_sub|subSw\d+|_a|_asubSw\d+)?")
        subs = set()
        for wn in sorted(waves):
            m = pat.fullmatch(wn)
            if not m:
                continue
            d, x0, dx = waves[wn]
            kind = m.group(3) or f"t{m.group(2)}"
            if m.group(3) and "subSw" in m.group(3):
                subs.add(int(m.group(3).split("subSw")[1]))
            fn = wn + ".f32"
            d.astype("<f4").tofile(os.path.join(outdir, fn))
            case["intermediates"].setdefault(kind, []).append(
                {"name": wn, "sweep": int(m.group(1)), "trace": int(m.group(2)), "x0": x0, "dx": dx, "n": int(d.size), "file": fn})
        case["subtractedSweep"] = sorted(subs)
        with open(os.path.join(outdir, base + ".json"), "w") as f:
            json.dump(case, f, indent=1)
        written += 1
    print(version_line(v, "pxp_kv_oracle"))
    print(f"{written} result series from {a.pxp} -> {outdir}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

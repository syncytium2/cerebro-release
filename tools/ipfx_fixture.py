"""Test cases for cerebro's port of IPFX's threshold (src/core/ipfx.ts), made by IPFX itself on model traces.

  python tools/ipfx_fixture.py -o src/core/ipfx.fixture.json
  python tools/ipfx_fixture.py --version

Needs a Python with ipfx and scipy (IPFX 2.1.2 was used); never ~/.venvs/nwb. No recordings are read: the traces are
a Hodgkin-Huxley model cell (classic HH kinetics, 20 pF, leak lowered and its reversal set to rest at -65 mV), driven
by a current step and by a dcPSP-like conductance, with 0.1 mV noise from a fixed seed. Each trace is stored as int16
in units of 0.01 mV; the sweep is float32(n * 1e-5) volts, as cerebro holds a sweep, and the TypeScript test rebuilds
it the same way.

For each trace and each setting the file holds what SpikeFeatureExtractor(start, end, ...).process returns for
threshold, peak and upstroke indexes, or the error IPFX raises. It also holds signal.bessel coefficients and one
filtfilt output, to check those steps on their own.

Two traces are padded with NaN after the recording, as Allen-style NWB sweeps are (DANDI 001893), and run through IPFX
as the raw arrays: with a filter IPFX then finds nothing, and without one its argmax lands on a NaN. `nanPad` gives the
number of NaN samples appended; the stored int16 holds only the recorded part.
"""
import argparse
import base64
import json
import os
import sys
import warnings

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from tool_version import tool_version, version_line  # noqa: E402


def hh(drive, dur, rate=20000, dt=5e-6, seed=0):
    import numpy as np
    area = 2e-5
    C = area * 1e-6
    gNa, gK, gL = 120e-3 * area, 36e-3 * area, 0.05e-3 * area
    ENa, EK = 0.050, -0.077

    def rates(v):
        u = v * 1e3
        return (0.1 * (u + 40) / (1 - np.exp(-(u + 40) / 10)), 4 * np.exp(-(u + 65) / 18), 0.07 * np.exp(-(u + 65) / 20),
                1 / (1 + np.exp(-(u + 35) / 10)), 0.01 * (u + 55) / (1 - np.exp(-(u + 55) / 10)), 0.125 * np.exp(-(u + 65) / 80))

    v = -0.065
    am, bm, ah, bh, an, bn = rates(v)
    m, h, n = am / (am + bm), ah / (ah + bh), an / (an + bn)
    EL = v + (gNa * m**3 * h * (v - ENa) + gK * n**4 * (v - EK)) / gL
    every = int(round(1 / rate / dt))
    out = []
    for i in range(int(round(dur / dt))):
        t = i * dt
        if i % every == 0:
            out.append(v)
        am, bm, ah, bh, an, bn = rates(v)
        I = gNa * m**3 * h * (v - ENa) + gK * n**4 * (v - EK) + gL * (v - EL)
        v += dt * (drive(t, v) - I) / C
        ms = dt * 1e3
        m += ms * (am * (1 - m) - bm * m)
        h += ms * (ah * (1 - h) - bh * h)
        n += ms * (an * (1 - n) - bn * n)
    rng = np.random.default_rng(seed)
    return np.array(out) + rng.normal(0, 0.1e-3, len(out))


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("-o", "--out", help="the fixture JSON to write")
    p.add_argument("--version", action="store_true", help="print the version and stop")
    a = p.parse_args()
    if a.version:
        print(version_line())
        return
    if not a.out:
        p.error("-o is required")
    import numpy as np
    import scipy
    import scipy.signal as signal
    import importlib.metadata as md
    warnings.filterwarnings("ignore")
    from ipfx.feature_extractor import SpikeFeatureExtractor

    on = 0.02
    traces = {
        "step-77pA-20k": (hh(lambda t, v: 77e-12 if t >= on else 0.0, 0.12, seed=1), 20000),
        "dcpsp-4nS-20k": (hh(lambda t, v: 4e-9 * (0 - v) if on <= t < on + 0.010 else 0.0, 0.05, seed=2), 20000),
    }
    traces["step-77pA-10k"] = (traces["step-77pA-20k"][0][::2], 10000)
    pads = {"step-77pA-20k+NaN100": ("step-77pA-20k", 100), "step-77pA-20k-cut+NaN5000": ("step-77pA-20k", 5000)}
    settings = [
        {"filter": None},
        {"filter": 5.0},
        {"filter": 10.0},
        {"filter": 4.0},
        {"filter": None, "thresh_frac": 0.2},
        {"filter": 5.0, "dv_cutoff": 50.0},
        {"filter": None, "max_interval": 0.0005},
    ]
    cases = []
    items = [(name, y, rate, 0) for name, (y, rate) in traces.items()]
    for name, (src, pad) in pads.items():
        y, rate = traces[src]
        if "-cut" in name:
            y = y[: int(0.08 * rate)]  # the recording ends during the spiking, so the last spike runs into the NaN
        items.append((name, y, rate, pad))
    for name, y, rate, pad in items:
        q = np.round(y * 1e5).astype(np.int16)
        v32 = (q.astype(np.float64) * 1e-5).astype(np.float32)
        vm = np.concatenate([v32.astype(np.float64) * 1e3, np.full(pad, np.nan)])
        t = np.arange(len(vm)) * (1.0 / rate)
        results = []
        for s in settings:
            try:
                df = SpikeFeatureExtractor(start=on, end=float(t[-1]), **s).process(t, vm, np.zeros_like(vm))
                res = {"threshold": [int(x) for x in df["threshold_index"]] if len(df) else [],
                       "peak": [int(x) for x in df["peak_index"]] if len(df) else [],
                       "upstroke": [int(x) for x in df["upstroke_index"]] if len(df) else []}
            except Exception as e:
                res = {"error": f"{type(e).__name__}: {e}"}
            results.append({"settings": s, **res})
        cases.append({"name": name, "rate": rate, "start": on, "nanPad": pad, "int16_10uV": base64.b64encode(q.tobytes()).decode(), "results": results})
    bessel = []
    for wn in (0.1, 0.25, 0.5, 0.9):
        b, a_ = signal.bessel(4, wn, "low")
        bessel.append({"wn": wn, "b": b.tolist(), "a": a_.tolist()})
    x = np.sin(np.arange(40) * 0.7) + np.arange(40) * 0.05
    b, a_ = signal.bessel(4, 0.3, "low")
    v = tool_version()
    json.dump({
        "tool": {"name": "tools/ipfx_fixture.py", **v, "line": version_line(v)},
        "ipfx": md.version("ipfx"), "scipy": scipy.__version__, "numpy": np.__version__,
        "cases": cases, "bessel": bessel,
        "filtfilt": {"wn": 0.3, "x": x.tolist(), "y": signal.filtfilt(b, a_, x).tolist()},
    }, open(a.out, "w"))
    print(f"wrote {a.out}: {len(cases)} traces x {len(settings)} settings ({version_line(v)})")


if __name__ == "__main__":
    main()

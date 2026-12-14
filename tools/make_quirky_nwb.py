"""Make model current-clamp NWB files that reproduce the storage quirks of public data, with known answers.

Usage: ~/.venvs/nwb/bin/python tools/make_quirky_nwb.py [OUT_DIR] [--speed]   (default data/fixtures-cc, untracked)
       --speed also writes OUT_DIR/speed/: 12 cells of 80 sweeps x 25,000 float64 samples (the real files' size),
       gzip 4 in chunks of 1563 (response) and 1407 (stimulus) samples as the real files are, Rs 5, 10, ... 60 MOhm, for timing loads of many files
       ~/.venvs/nwb/bin/python tools/make_quirky_nwb.py --version

Writes OUT_DIR/quirky.nwb (response 1.0 s, stimulus 0.9 s) and OUT_DIR/quirky-equal.nwb (both 0.9 s), each with
its <name>.answers.json. No real recording is read or copied; every number is made here.

The quirks and the layout follow task2's description of the real files (2026-11-14), structure only:
  - NWB 2.2.5; general/intracellular_ephys holds elec0 ("a mock intracellular electrode") and a sweep_table; no
    intracellular_recordings table, so pairing can only use sweep_number;
  - responses /acquisition/CurrentClampSeries000..., stimuli /stimulus/presentation/CurrentClampStimulusSeries000...,
    the name's number equal to sweep_number (uint32); stimulus_description 'NA'; gain 1.0;
  - float64 data, 25 kHz, resolution -1, no 'offset' attribute;
  - voltage stored in mV under unit "volts", conversion 1; current stored in pA under unit "amperes", conversion 1;
  - starting_time a scalar NaN;
  - one response has no stimulus, mid-sequence (sweep 10 here), so the stimulus names skip a number;
  - the step runs 0.1 to 0.7 s, inside the stimulus in both length cases.
pynwb writes NWB 2.11, so the file is edited afterwards with h5py toward that layout.

The model cell (all values are the answers):
  - rest -70 mV, input resistance 150 MOhm, membrane tau 20 ms;
  - an unbalanced bridge: Rs = 20 MOhm, so I*Rs is added to every recorded sample while current flows, and the jump
    at each step edge is I*Rs, instantaneous;
  - currents -150 to +250 pA in 20 pA steps;
  - an AP fires when the membrane (bridge excluded) reaches -45 mV: that is the true threshold, at every current;
    the true peak is +40 mV; recorded threshold and peak are both raised by I*Rs during the step;
  - after the step's end, sweeps at -100 pA or below fire one rebound AP 80 ms after offset (no current flowing);
  - a spontaneous AP fires 50 ms into the +30 pA sweep's baseline (before the step).
"""

import json
import math
import os
import sys
from datetime import datetime, timezone

import numpy as np

FS = 25000.0
DUR = 1.0
STIM_DUR = 0.9
ON, OFF = 0.1, 0.7
REST, RIN, TAU, RS = -70.0, 150e6, 0.020, 20e6
VTH, VPK = -45.0, 40.0
CURRENTS = list(range(-150, 251, 20))
GAP_SWEEP = 10  # the response whose stimulus is missing (real files: sweep 10, 5 or 8)


def version() -> str:
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    try:
        from tool_version import version_line  # type: ignore
        return version_line()
    except Exception:
        return "make_quirky_nwb (version helper unavailable)"


def ap_shape() -> np.ndarray:
    """Absolute membrane voltage from threshold (index 0): up to VPK in 0.5 ms, down to -60 mV by 1.5 ms."""
    n = int(0.0015 * FS) + 1
    v = np.empty(n)
    rise, fall = 0.0005, 0.0015
    for k in range(n):
        tk = k / FS
        if tk <= rise:
            v[k] = VTH + (VPK - VTH) * (tk / rise) ** 3
        else:
            x = (tk - rise) / (fall - rise)
            v[k] = VPK + (-60.0 - VPK) * (0.5 - 0.5 * math.cos(math.pi * min(x, 1.0)))
    return v


def sweep(i_pA: float, spont: bool, rs: float = RS):
    n = int(round(DUR * FS))
    t = np.arange(n) / FS
    i = np.where((t >= ON) & (t < OFF), i_pA, 0.0)
    vm = np.empty(n)
    v = REST
    aps = []
    shape = ap_shape()
    rebound_at = OFF + 0.080 if i_pA <= -100 else None
    spont_at = 0.050 if spont else None
    k = 0
    while k < n:
        tk = t[k]
        fire = v >= VTH
        if rebound_at is not None and abs(tk - rebound_at) < 0.5 / FS:
            fire, rebound_at = True, None
        if spont_at is not None and abs(tk - spont_at) < 0.5 / FS:
            fire, spont_at = True, None
        if fire:
            m = min(len(shape), n - k)
            vm[k:k + m] = shape[:m]
            cls = "evoked" if ON <= tk < OFF and i_pA > 0 else ("after step" if tk >= OFF else "before step")
            aps.append({"t_threshold_s": round(tk, 6), "i_at_threshold_pA": float(i[k]), "class": cls})
            k += m
            v = -60.0
            continue
        v_inf = REST + i[k] * 1e-12 * RIN * 1e3  # mV
        v = v + (v_inf - v) * (1.0 / FS) / TAU
        vm[k] = v
        k += 1
    rec = vm + i * 1e-12 * rs * 1e3  # the bridge: I*Rs added while current flows
    return rec, i, aps


def to_real_layout(path: str) -> None:
    """Edit pynwb's 2.11 output toward the real 2.2.5 layout: version string, no 'offset' attribute, sweep_number as
    uint32, and a sweep_table listing every series with its sweep number."""
    import h5py
    with h5py.File(path, "a") as f:
        f.attrs["nwb_version"] = "2.2.5"
        rows = []
        for grp in ("acquisition", "stimulus/presentation"):
            for _, g in f[grp].items():
                sn = int(g.attrs["sweep_number"])
                del g.attrs["sweep_number"]
                g.attrs.create("sweep_number", sn, dtype="uint32")
                if "offset" in g["data"].attrs:
                    del g["data"].attrs["offset"]
                rows.append((sn, g))
        ie = f["general/intracellular_ephys"]
        if "sweep_table" not in ie:
            st = ie.create_group("sweep_table")
            st.attrs["neurodata_type"] = "SweepTable"
            st.attrs["namespace"] = "core"
            st.attrs["description"] = "A sweep table groups different PatchClampSeries together."
            st.attrs["colnames"] = np.array(["series", "sweep_number"], dtype=h5py.string_dtype())
            st.create_dataset("id", data=np.arange(len(rows), dtype="int64"))
            st.create_dataset("sweep_number", data=np.array([r[0] for r in rows], dtype="uint32"))
            st.create_dataset("series", data=np.array([r[1].ref for r in rows], dtype=h5py.ref_dtype))
            st.create_dataset("series_index", data=np.arange(1, len(rows) + 1, dtype="int64"))


def build(out: str, name: str, resp_n: int, currents=None, rs: float = RS, compress: bool = False) -> None:
    currents = CURRENTS if currents is None else currents
    from pynwb import NWBHDF5IO, NWBFile
    from pynwb.icephys import CurrentClampSeries, CurrentClampStimulusSeries
    from hdmf.backends.hdf5.h5_utils import H5DataIO
    # the real files: gzip 4, no shuffle, chunks of 1563 samples (response) and 1407 (stimulus), about 16 a sweep
    z = (lambda a, ch: H5DataIO(a, compression="gzip", compression_opts=4, chunks=(min(ch, len(a)),))) if compress \
        else (lambda a, ch: a)

    nwb = NWBFile(session_description="model cell with storage quirks; not a recording",
                  identifier=f"cerebro-{name}-fixture", session_start_time=datetime(2026, 11, 14, tzinfo=timezone.utc),
                  notes=f"made by tools/make_quirky_nwb.py; {version()}")
    dev = nwb.create_device(name="model")
    el = nwb.create_icephys_electrode(name="elec0", description="a mock intracellular electrode", device=dev)
    answers = {"tool": version(), "rate_Hz": FS, "rest_mV": REST, "rin_MOhm": RIN / 1e6, "tau_ms": TAU * 1e3,
               "rs_MOhm": rs / 1e6, "bridge_jump_MOhm_onset_and_offset": rs / 1e6, "threshold_true_mV": VTH,
               "peak_true_mV": VPK, "step_s": [ON, OFF], "peak_vs_current_slope_mV_per_nA": rs / 1e6,
               "response_samples": resp_n, "stimulus_samples": int(STIM_DUR * FS), "sweeps": []}
    for sn, i_pA in enumerate(currents):
        rec, i, aps = sweep(float(i_pA), spont=(i_pA == 30), rs=rs)
        rec = rec[:resp_n]
        aps = [a for a in aps if a["t_threshold_s"] < resp_n / FS]
        nwb.add_acquisition(CurrentClampSeries(
            name=f"CurrentClampSeries{sn:03d}", data=z(rec.astype(np.float64), 1563), unit="volts", conversion=1.0, rate=FS,
            starting_time=math.nan, electrode=el, sweep_number=sn, gain=1.0, stimulus_description="NA"))
        if sn != GAP_SWEEP:
            nwb.add_stimulus(CurrentClampStimulusSeries(
                name=f"CurrentClampStimulusSeries{sn:03d}", data=z(i[: int(STIM_DUR * FS)].astype(np.float64), 1407),
                unit="amperes", conversion=1.0, rate=FS, starting_time=math.nan, electrode=el, sweep_number=sn,
                gain=1.0, stimulus_description="NA"))
        for a in aps:
            a["threshold_recorded_mV"] = VTH + a["i_at_threshold_pA"] * 1e-12 * rs * 1e3
            a["peak_recorded_mV"] = VPK + a["i_at_threshold_pA"] * 1e-12 * rs * 1e3
        entry = {"sweep_number": sn, "step_pA": i_pA, "aps": aps}
        if sn == GAP_SWEEP:
            entry["note"] = "response with no stimulus: its stimulus is missing from the file"
        answers["sweeps"].append(entry)
    ev = [s for s in answers["sweeps"] if s["sweep_number"] != GAP_SWEEP and s["step_pA"] > 0
          and any(a["class"] == "evoked" for a in s["aps"])]
    answers["rheobase_pA"] = min(s["step_pA"] for s in ev) if ev else None
    path = os.path.join(out, f"{name}.nwb")
    with NWBHDF5IO(path, "w") as io:
        io.write(nwb)
    to_real_layout(path)
    with open(os.path.join(out, f"{name}.answers.json"), "w") as f:
        json.dump(answers, f, indent=1)
    print(f"wrote {path} and {name}.answers.json: rheobase {answers['rheobase_pA']} pA, Rs {rs / 1e6:.0f} MOhm")


def main() -> None:
    if "--version" in sys.argv:
        print(version())
        return
    out = next((a for a in sys.argv[1:] if not a.startswith("-")), os.path.join("data", "fixtures-cc"))
    os.makedirs(out, exist_ok=True)
    build(out, "quirky", int(DUR * FS))             # response 1.0 s, stimulus 0.9 s (53 of the 80 real files)
    build(out, "quirky-equal", int(STIM_DUR * FS))  # both 0.9 s (27 of 80)
    if "--speed" in sys.argv:
        # the real files' size: 80 sweeps of 25,000 float64 samples (about 8-10 MB each); Tony opens 9-18 at once.
        # 12 cells, each with its own bridge error so every file has its own SHA-256.
        sp = os.path.join(out, "speed")
        os.makedirs(sp, exist_ok=True)
        cur80 = list(range(-150, 250, 5))  # 80 currents
        for c in range(12):
            build(sp, f"quirky80-cell{c:02d}", int(DUR * FS), currents=cur80, rs=(5 + 5 * c) * 1e6, compress=True)


if __name__ == "__main__":
    main()

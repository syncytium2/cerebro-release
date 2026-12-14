"""Extract waves and root variables from a packed Igor experiment for the oracle tests.

    tools/.venv/bin/python tools/pxp_extract.py FILE.pxp OUTDIR [--match REGEX]

Each numeric wave is written as raw little-endian samples, `<name>.f32` or
`<name>.f64` (the wave's own precision, never converted), and described in
`OUTDIR/manifest.json` with its x scaling, units and note. Root numeric and
string variables go in the manifest too: the BlastPanel era kept detection
parameters there (gdthresh, gpredsmooth, ...), so they are part of the oracle.

Binary rather than CSV because the raw sweeps are 6 million points each, and
because a float32 must come back as the same float32 for the reader test to be
exact.
"""

import json
import os
import re
import sys

import numpy as np
from igor2 import packed


def text(k):
    return k.decode("latin-1") if isinstance(k, bytes) else str(k)


def finite(x):
    """JSON has no NaN; an empty wave's scaling comes back as NaN, so write null."""
    return float(x) if x is not None and np.isfinite(x) else None


def main():
    args = sys.argv[1:]
    match = None
    if "--match" in args:
        i = args.index("--match")
        match = re.compile(args[i + 1])
        del args[i : i + 2]
    src, outdir = args
    os.makedirs(outdir, exist_ok=True)

    _, fs = packed.load(src)
    root = fs["root"] if "root" in fs else fs[b"root"]

    manifest = {"source": os.path.basename(src), "waves": {}, "variables": {}}
    for k, v in root.items():
        name = text(k)
        if type(v).__name__ == "WaveRecord":
            if match and not match.search(name):
                continue
            w = v.wave["wave"]
            data = np.asarray(w["wData"])
            if data.dtype.kind not in "fiu" or data.ndim != 1:
                continue
            if data.dtype == np.float64:
                ext, out = "f64", data.astype("<f8")
            else:
                # float32 stays float32; integer waves are widened losslessly to float64
                ext, out = ("f32", data.astype("<f4")) if data.dtype == np.float32 else ("f64", data.astype("<f8"))
            fname = f"{name}.{ext}"
            out.tofile(os.path.join(outdir, fname))
            hdr = w["wave_header"]
            sfA = hdr.get("sfA")
            sfB = hdr.get("sfB")
            manifest["waves"][name] = {
                "file": fname,
                "n": int(data.shape[0]),
                "dx": finite(sfA[0]) if sfA is not None else None,
                "x0": finite(sfB[0]) if sfB is not None else None,
                "note": text(w.get("note", b"") or b""),
            }
        elif isinstance(v, (float, np.floating, int)):
            manifest["variables"][name] = finite(v)
        elif isinstance(v, bytes):
            manifest["variables"][name] = text(v)

    with open(os.path.join(outdir, "manifest.json"), "w") as f:
        json.dump(manifest, f, indent=1, sort_keys=True, allow_nan=False)
    print(f"{len(manifest['waves'])} waves, {len(manifest['variables'])} variables -> {outdir}")


if __name__ == "__main__":
    main()

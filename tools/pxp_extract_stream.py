"""Extract waves and root variables from a packed Igor experiment too large, or too odd, for pxp_extract.py.

    tools/.venv/bin/python tools/pxp_extract_stream.py FILE.pxp OUTDIR --match REGEX [--folder root]

Writes what pxp_extract.py writes, in the same layout, so src/testing/oracle.ts reads either:
`<name>.f32` or `<name>.f64` per numeric wave (the wave's own precision, never converted) and
`OUTDIR/manifest.json` with each wave's x scaling and note, and the root variables.

The difference is how the experiment is read. pxp_extract.py loads the whole file through igor2,
which needs several times the file's size in memory and stops at the first record it cannot parse
(20260115.pxp, 1.2 GB, has one: "buffer is too small for requested array"). This walks the records
one at a time with the reader in pxp_sct.py, reads only the waves asked for, and parses only the
variables record of the root folder through igor2.

Only version-5 float32 and float64 waves are read. Others are counted and reported by the scan.
"""

import argparse
import json
import math
import os
import re
import struct
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import pxp_sct  # noqa: E402  (the streaming record reader)


def finite(x):
    return float(x) if x is not None and math.isfinite(x) else None


def text(k):
    return k.decode("latin-1") if isinstance(k, bytes) else str(k)


def root_variables(path):
    """Numeric and string variables of the root data folder, through igor2's variables-record parser."""
    from igor2.record.variables import VariablesRecord

    depth = 0
    with open(path, "rb") as f:
        while True:
            head = f.read(8)
            if len(head) < 8:
                return {}
            rtype, version, nbytes = struct.unpack("<HhI", head)
            rtype &= 0x7FFF
            start = f.tell()
            if rtype == 9:
                depth += 1
            elif rtype == 10:
                depth -= 1
            elif rtype == 1 and depth == 0:
                rec = VariablesRecord({"recordType": rtype, "version": version, "numDataBytes": nbytes}, f.read(nbytes), byte_order="<")
                v = rec.variables["variables"]
                out = {}
                for name, val in v.get("userVars", {}).items():
                    out[text(name)] = finite(val)
                for name, val in v.get("userStrs", {}).items():
                    out[text(name)] = text(val)
                return out
            f.seek(start + nbytes)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("pxp")
    ap.add_argument("outdir")
    ap.add_argument("--match", required=True, help="regular expression searched for in each wave name")
    ap.add_argument("--folder", default="root", help="data folder to take waves from, e.g. root or root:SCIW")
    args = ap.parse_args()

    match = re.compile(args.match)
    os.makedirs(args.outdir, exist_ok=True)
    manifest = {"source": os.path.basename(args.pxp), "folder": args.folder, "waves": {}, "variables": root_variables(args.pxp)}

    for w in pxp_sct.scan(args.pxp, lambda name: bool(match.search(name))):
        if w.folder != args.folder or w.data is None:
            continue
        ext = "f32" if w.dtype == "float32" else "f64"
        fname = f"{w.name}.{ext}"
        with open(os.path.join(args.outdir, fname), "wb") as f:
            w.data.tofile(f)  # scan() already put the samples in native order; this tool assumes a little-endian machine
        manifest["waves"][w.name] = {"file": fname, "n": w.npnts, "dx": finite(w.dx), "x0": finite(w.x0), "note": w.note}

    if sys.byteorder != "little":
        sys.exit("this tool writes native byte order and the oracle reader expects little-endian")
    with open(os.path.join(args.outdir, "manifest.json"), "w") as f:
        json.dump(manifest, f, indent=1, sort_keys=True, allow_nan=False)
    print(f"{len(manifest['waves'])} waves, {len(manifest['variables'])} variables -> {args.outdir}")


if __name__ == "__main__":
    main()

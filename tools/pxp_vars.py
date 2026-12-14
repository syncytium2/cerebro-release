"""The numeric variables stored in each data folder of a packed Igor experiment.

    python tools/pxp_vars.py FILE.pxp [FILE.pxp ...] [--json]

Why this exists. The detection panel keeps its settings as global variables in the experiment's root
folder (gdthresh, gpthresh, ...). They are the panel's values when the experiment was last saved: one
set for the whole experiment, not one per series (docs/handoffs/2026-11-13-igor-settings-survey.md).

Reads record headers only, so a file of several GB takes seconds. String variables are not read: their
records did not parse with the layout used here on the one file tried (20260304-4.pxp), so they are
counted and left alone. No packages needed.
"""

import json
import struct
import sys


def variables(path):
    """{folder: {name: value}} for every variables record in the experiment."""
    out = {}
    folders = ["root"]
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
            elif rtype == 1:  # variables
                b = f.read(nbytes)
                version = struct.unpack("<h", b[:2])[0]
                if version == 1:
                    nsys, nvar, _nstr = struct.unpack("<hhh", b[2:8])
                    p = 8
                else:
                    nsys, nvar, _nstr, _ndv, _nds = struct.unpack("<hhhhh", b[2:12])
                    p = 12
                p += nsys * 4  # the system variables, float32 each
                found = {}
                for _ in range(nvar):  # name[32], int16 type, int16 numType, float64 real, float64 imag, int32
                    if p + 56 > len(b):
                        break
                    name = b[p:p + 32].split(b"\0")[0].decode("latin-1")
                    found[name] = struct.unpack("<d", b[p + 36:p + 44])[0]
                    p += 56
                out[":".join(folders)] = found
            f.seek(start + nbytes)
    return out


def main():
    args = [a for a in sys.argv[1:] if a != "--json"]
    if not args:
        print(__doc__)
        sys.exit(2)
    as_json = "--json" in sys.argv
    result = {path: variables(path) for path in args}
    if as_json:
        print(json.dumps(result, indent=1))
        return
    for path, by_folder in result.items():
        print(path)
        for folder, found in by_folder.items():
            print(f"  [{folder}] {len(found)} numbers")
            for name, value in found.items():
                print(f"    {name} = {value!r}")


if __name__ == "__main__":
    main()

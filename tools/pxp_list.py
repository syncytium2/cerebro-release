"""List every wave and variable in a packed Igor experiment, by data folder.

    tools/.venv/bin/python tools/pxp_list.py FILE.pxp [--grep REGEX]
"""
import re
import sys

from igor2 import packed

args = sys.argv[1:]
pattern = None
if "--grep" in args:
    i = args.index("--grep")
    pattern = re.compile(args[i + 1])
    del args[i : i + 2]

_, fs = packed.load(args[0])


def name(k):
    return k.decode("latin-1") if isinstance(k, bytes) else str(k)


def walk(folder, path):
    for k, v in folder.items():
        label = f"{path}:{name(k)}"
        if isinstance(v, dict):
            walk(v, label)
        elif type(v).__name__ == "WaveRecord":
            w = v.wave["wave"]
            data = w["wData"]
            hdr = w["wave_header"]
            dx = hdr.get("sfA", hdr.get("hsA"))
            if dx is not None and hasattr(dx, "__len__"):
                dx = dx[0]
            line = f"W {label}\t{getattr(data, 'dtype', '?')}\t{getattr(data, 'shape', '?')}\tdx={dx}"
            if not pattern or pattern.search(line):
                print(line)
        else:
            line = f"V {label} = {v!r}"[:200]
            if not pattern or pattern.search(line):
                print(line)


walk(fs["root"] if "root" in fs else fs[b"root"], "root")

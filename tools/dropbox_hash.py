"""Dropbox content_hash: sha256 over the concatenated sha256 of each 4 MiB block."""
import hashlib
import sys

for path in sys.argv[1:]:
    blocks = b""
    with open(path, "rb") as f:
        while chunk := f.read(4 * 1024 * 1024):
            blocks += hashlib.sha256(chunk).digest()
    print(hashlib.sha256(blocks).hexdigest(), path)

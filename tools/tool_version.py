"""What every cerebro tool says about itself: version, its date, and the repo's born-on date.

The same as scripts/toolVersion.ts, for the Python tools (Tony, 2026-11-13: "all our tools should have a born on date
(first commit in the repo) and a version number and date"). Read from git each time.

  version      "v<N>": N commits from the first one to the one checked out.
  versionDate  the date of that commit (YYYY-MM-DD).
  born         the date of the repo's first commit (YYYY-MM-DD).
  commit       the full hash, with " (with uncommitted changes)" when the working copy differs from it.

Outside a git checkout every field is None.
"""
import os
import subprocess

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def tool_version(repo=REPO):
    def git(*args):
        return subprocess.run(["git", "-C", repo, *args], capture_output=True, text=True, check=True).stdout.strip()
    try:
        head = git("rev-parse", "HEAD")
        dirty = git("status", "--porcelain") != ""
        firsts = sorted(d for d in git("log", "--max-parents=0", "--format=%as", "HEAD").split("\n") if d)
        return {
            "version": "v" + git("rev-list", "--count", "HEAD"),
            "versionDate": git("log", "-1", "--format=%as", "HEAD"),
            "born": firsts[0] if firsts else None,
            "commit": head + (" (with uncommitted changes)" if dirty else ""),
        }
    except Exception:
        return {"version": None, "versionDate": None, "born": None, "commit": None}


def version_line(v=None, name="cerebro"):
    v = v or tool_version()
    if not v["version"]:
        return f"{name}, version unknown (not a git checkout)"
    dirty = ", with uncommitted changes" if v["commit"] and "uncommitted" in v["commit"] else ""
    return f"{name} {v['version']}, {v['versionDate']}{dirty} (born {v['born']})"


if __name__ == "__main__":
    print(version_line())

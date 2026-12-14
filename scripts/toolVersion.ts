// What every cerebro tool says about itself (Tony, 2026-11-13: "all our tools should have a born on date (first
// commit in the repo) and a version number and date"). Read from git each time it is asked, so a dev server or a
// long session never reports a version older than the code it runs.
//
//   version      "v<N>": N commits from the first one to the one checked out, counted along its history.
//   versionDate  the date of that commit (YYYY-MM-DD).
//   born         the date of the repo's first commit (YYYY-MM-DD).
//   commit       the full hash, with " (with uncommitted changes)" when the working copy differs from it.
//
// tools/tool_version.py is the same for the Python tools. Outside a git checkout every field is null.

import { execFileSync } from "node:child_process";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

export interface ToolVersion {
  version: string | null;
  versionDate: string | null;
  born: string | null;
  commit: string | null;
}

const REPO = dirname(dirname(fileURLToPath(import.meta.url)));

export function toolVersion(repo: string = REPO): ToolVersion {
  const git = (...args: string[]) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  try {
    const head = git("rev-parse", "HEAD");
    const dirty = git("status", "--porcelain") !== "";
    const firstDates = git("log", "--max-parents=0", "--format=%as", "HEAD").split("\n").filter(Boolean).sort();
    return {
      version: `v${git("rev-list", "--count", "HEAD")}`,
      versionDate: git("log", "-1", "--format=%as", "HEAD"),
      born: firstDates[0] ?? null,
      commit: dirty ? `${head} (with uncommitted changes)` : head,
    };
  } catch {
    return { version: null, versionDate: null, born: null, commit: null };
  }
}

/** One line for a person: "cerebro v72, 2026-11-13 (born 2026-09-18)". */
export function versionLine(v: ToolVersion, name = "cerebro"): string {
  if (!v.version) return `${name}, version unknown (not a git checkout)`;
  return `${name} ${v.version}, ${v.versionDate}${v.commit?.includes("uncommitted") ? ", with uncommitted changes" : ""} (born ${v.born})`;
}

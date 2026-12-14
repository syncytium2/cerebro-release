// Say whether this computer can run cerebro, and what is missing. Changes nothing.
//
//   node scripts/check-machine.mjs [DATA_FOLDER]
//
// DATA_FOLDER is the Dropbox data/ folder (lp/, spikes/, runs/, presets/) as this computer has it.

import { execFileSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

const rows = [];
const say = (ok, what, how = "") => rows.push(`${ok === true ? "ok  " : ok === false ? "MISS" : "note"}  ${what}${how ? `\n      ${how}` : ""}`);
const run = (cmd, args) => {
  try {
    return execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], shell: process.platform === "win32" }).trim();
  } catch {
    return null;
  }
};

// Node: the scripts run TypeScript by stripping types, unflagged from 22.18 (and 23.6)
const [maj, min] = process.versions.node.split(".").map(Number);
const nodeOk = maj > 23 || (maj === 23 && min >= 6) || (maj === 22 && min >= 18);
say(nodeOk, `Node ${process.versions.node}`, nodeOk ? "" : "the scripts need Node 22.18 or newer (nodejs.org, the LTS)");
const git = run("git", ["--version"])?.replace(/^git version /, "");
say(!!git, `git ${git ?? "not found"}`, git ? "" : "needed to clone and to stamp versions (git-scm.com)");
say(existsSync("node_modules"), "packages installed (node_modules)", existsSync("node_modules") ? "" : "run: npm ci");
const py = run("python", ["--version"]) ?? run("python3", ["--version"]) ?? run("py", ["-3", "--version"]);
say(py ? true : null, py ?? "Python not found", py ? "" : "only the tools/ scripts and the packaged app's server need it; the app itself does not");
const chrome = process.platform === "win32"
  ? ["C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", `${process.env.LOCALAPPDATA}/Google/Chrome/Application/chrome.exe`].some(existsSync)
  : process.platform === "darwin" ? ["/Applications/Google Chrome.app", "/Applications/Microsoft Edge.app"].some(existsSync) : !!run("which", ["google-chrome"]);
say(chrome ? true : false, `Chrome or Edge ${chrome ? "found" : "not found"}`, chrome ? "" : "the app opens the data folder only in Chrome or Edge");
say(existsSync("data/oracle") ? true : null, "test data (data/oracle/)", existsSync("data/oracle") ? "" : "absent: the tests against Igor output will skip. It is the lab's and is never committed; copy it from 065 if needed");

const data = process.argv[2];
if (data) {
  const parts = ["lp", "spikes", "runs", "presets"].map((p) => [p, existsSync(join(data, p))]);
  say(parts.every(([, ok]) => ok), `data folder ${data}: ${parts.map(([p, ok]) => `${p}/ ${ok ? "yes" : "no"}`).join(", ")}`);
  if (existsSync(join(data, "spikes"))) say(null, `${readdirSync(join(data, "spikes")).filter((n) => n.endsWith(".spikes.json")).length} spike files in it`);
} else {
  say(null, "data folder not checked", "give it: node scripts/check-machine.mjs \"<Dropbox>/Richard DeFazio/data\"");
}
console.log(rows.join("\n"));
process.exit(rows.some((r) => r.startsWith("MISS")) ? 1 : 0);

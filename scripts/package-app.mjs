// Make the app into a folder that runs on another computer with no git, no Node toolchain and no install: the built
// app, a local server (portable/serve.py, or serve.mjs where there is no Python), a launcher for Windows and macOS,
// and a README. Copy the folder anywhere, double-click "Start cerebro.cmd" (or start-cerebro.command), choose the
// data folder in the browser once.
//
//   node scripts/package-app.mjs OUTDIR [--allow-dirty]
//
// Writes OUTDIR/cerebro-v<N>-<date>/ and refuses if that folder is already there: a package is never replaced. Built
// from a working copy with uncommitted changes only with --allow-dirty, and then its version says so.

import { execSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { toolVersion, versionLine } from "./toolVersion.ts";

const REPO = dirname(dirname(fileURLToPath(import.meta.url)));
const args = process.argv.slice(2);
const allowDirty = args.includes("--allow-dirty");
const out = args.find((a) => !a.startsWith("--"));
if (!out) {
  console.error("usage: node scripts/package-app.mjs OUTDIR [--allow-dirty]");
  process.exit(2);
}

const v = toolVersion(REPO);
if (!v.version) throw new Error("not a git checkout: a package must say what made it");
if (v.commit?.includes("uncommitted") && !allowDirty) {
  console.error("The working copy has uncommitted changes, so the package could not name the code in it. Commit them, or pass --allow-dirty.");
  process.exit(1);
}
const name = `cerebro-${v.version}-${v.versionDate}`;
const target = join(out, name);
if (existsSync(target)) {
  console.error(`${target} is already there; nothing is replaced.`);
  process.exit(1);
}

console.log(`building ${versionLine(v)} …`);
execSync("npm run build", { cwd: REPO, stdio: "inherit" });

mkdirSync(target, { recursive: true });
cpSync(join(REPO, "dist"), join(target, "app"), { recursive: true });
cpSync(join(REPO, "portable", "serve.py"), join(target, "serve.py"));
cpSync(join(REPO, "portable", "serve.mjs"), join(target, "serve.mjs"));
cpSync(join(REPO, "portable", "start-cerebro.command"), join(target, "start-cerebro.command"));
// Windows runs a .cmd with CR LF line ends
const cmd = readFileSync(join(REPO, "portable", "Start cerebro.cmd"), "utf8").replace(/\r?\n/g, "\r\n");
writeFileSync(join(target, "Start cerebro.cmd"), cmd);
writeFileSync(join(target, "VERSION.json"), JSON.stringify({ ...v, packaged: new Date().toISOString() }, null, 2) + "\n");
writeFileSync(join(target, "README.txt"), `cerebro ${v.version}, ${v.versionDate} (born ${v.born})
Commit ${v.commit}

The cerebro app for loose-patch event detection, ready to run on this computer.

To start
  Windows: double-click "Start cerebro.cmd".
  macOS:   double-click start-cerebro.command (the first time: right-click, Open).
  A window stays open while the app runs; close it to stop. The app opens in the browser.

What it needs
  - Chrome or Edge. Other browsers cannot open the data folder.
  - Python 3 or Node, for the small local server that hands the app to the browser. A browser will not run the
    app from a file opened directly. The server answers this computer only (127.0.0.1).
  - The data folder (Dropbox data/: lp/, spikes/, runs/, presets/), synced to this computer. The first time, the
    page asks you to choose it; after that the browser remembers it at this address (http://localhost:8765/).

Nothing is uploaded: recordings are read in the browser, and spike files are written into the data folder you
choose, never replacing a file. The version above is shown in the app's top bar and written into every spike file.

Made by scripts/package-app.mjs in the cerebro repository. A newer package is a new folder beside this one.
`.replace(/\n/g, "\r\n"));
console.log(`\n${target}\n  ${versionLine(v)}\n  Start it with "Start cerebro.cmd" (Windows) or start-cerebro.command (macOS).`);

// Every PatchMaster recording under the given folders: its series' start
// stamps and lengths, as one JSON file. tools/pxp_sct.py reads it (--dat-series)
// to work out which series an Igor result was built from: the Igor experiment
// often no longer says, and the recording always does.
//
//   node scripts/dat-series.ts OUT.json FOLDER [FOLDER ...]
//
// Reads only each file's index, not its samples. A recording is named by its
// file name without .dat; if two files share a name, the first found is kept
// and the clash is reported.

import { readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { unitsOf } from "../src/core/collect.ts";
import { acquisitionClock, openHeka } from "../src/core/heka.ts";
import { fileSource } from "../src/node/fileSource.ts";

const [out, ...roots] = process.argv.slice(2);
if (!out || roots.length === 0) {
  console.error("usage: node scripts/dat-series.ts OUT.json FOLDER [FOLDER ...]");
  process.exit(2);
}
const dats = new Map<string, string>();
const walk = (dir: string) => {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.dat$/i.test(name)) {
      const stem = name.replace(/\.dat$/i, "");
      if (dats.has(stem)) console.error(`two files named ${name}: keeping ${dats.get(stem)}, ignoring ${p}`);
      else dats.set(stem, p);
    }
  }
};
for (const r of roots) walk(r);

const result: Record<string, unknown> = {};
let unreadable = 0;
for (const [stem, path] of [...dats].sort()) {
  const src = await fileSource(path);
  try {
    const units = unitsOf(await openHeka(src), stem);
    result[stem] = {
      path,
      series: units.map((u) => ({
        series: u.series.index, wave: u.wave, label: u.series.label, start: u.start, duration: u.duration,
        dx: u.trace.xInterval, clock: acquisitionClock(u.start),
      })),
    };
  } catch (e) {
    unreadable++;
    result[stem] = { path, error: e instanceof Error ? e.message : String(e) };
    console.error(`${path}: cannot be read (${e instanceof Error ? e.message : e})`);
  } finally {
    await src.close();
  }
}
writeFileSync(out, JSON.stringify(result, null, 1) + "\n");
console.error(`wrote ${out}: ${dats.size} recordings, ${unreadable} unreadable`);

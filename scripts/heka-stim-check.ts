// Check the stimulus tree against the recordings themselves, on every .dat under the folders given.
//
// For every sweep: its SwStimCount names a stimulation in the tree; that stimulation's name is the series' label; the
// series has no more sweeps than the stimulation asks for; and the length of every trace equals the stored segment
// durations sweepStimulus() gives for that sweep, to within one sample (shorter is counted apart: a recording stopped
// early). A sweep whose stimulus sweepStimulus() refuses in part is counted, with the reason.
//
//   node scripts/heka-stim-check.ts FOLDER_OR_FILE...

import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { openHeka } from "../src/core/heka.ts";
import { readStimTree, stimulationOf, sweepStimulus } from "../src/core/hekaStim.ts";
import { fileSource } from "../src/node/fileSource.ts";
import { toolVersion, versionLine } from "./toolVersion.ts";

const args = process.argv.slice(2);
if (args[0] === "--version" || args.length === 0) {
  console.log(versionLine(toolVersion(), "heka-stim-check"));
  if (args.length === 0) console.error("usage: node scripts/heka-stim-check.ts FOLDER_OR_FILE...");
  process.exit(args.length === 0 ? 2 : 0);
}

function* datFiles(p: string): Generator<string> {
  const st = statSync(p);
  if (st.isFile()) { if (/\.dat$/i.test(p)) yield p; return; }
  for (const name of readdirSync(p)) yield* datFiles(join(p, name));
}

const tally = {
  files: 0, noTree: 0, unreadable: 0, series: 0, sweeps: 0, traces: 0,
  stimMissing: 0, nameDiffers: 0, tooManySweeps: 0, refused: 0, lengthChecked: 0, traceShorter: 0, lengthWrong: 0,
};
const problems: string[] = [];
console.log(versionLine(toolVersion(), "heka-stim-check"));
for (const root of args) {
  for (const path of datFiles(root)) {
    tally.files++;
    const src = await fileSource(path);
    try {
      const f = await openHeka(src);
      const tree = await readStimTree(f);
      if (!tree) { tally.noTree++; continue; }
      for (const g of f.groups) for (const s of g.series) {
        tally.series++;
        const where = `${path} g${g.index}s${s.index} "${s.label}"`;
        const first = s.sweeps[0] && stimulationOf(tree, s.sweeps[0]);
        if (first && first.entryName !== s.label) {
          tally.nameDiffers++;
          problems.push(`${where}: stimulation is named "${first.entryName}"`);
        }
        if (first && s.sweeps.length > first.numberSweeps) {
          tally.tooManySweeps++;
          problems.push(`${where}: ${s.sweeps.length} sweeps, stimulation asks for ${first.numberSweeps}`);
        }
        for (const sw of s.sweeps) {
          tally.sweeps++;
          const st = stimulationOf(tree, sw);
          if (!st) { tally.stimMissing++; problems.push(`${where} sw${sw.index}: SwStimCount ${sw.stimCount} not in the tree`); continue; }
          const stim = sweepStimulus(st, sw.index);
          if (stim.refused.length) { tally.refused++; problems.push(`${where} sw${sw.index}: ${stim.refused.join("; ")}`); continue; }
          const stored = stim.storedDuration;
          for (const tr of sw.traces) {
            tally.traces++;
            tally.lengthChecked++;
            const recorded = tr.dataPoints * tr.xInterval;
            const off = (recorded - stored) / tr.xInterval;
            if (off < -1) {
              tally.traceShorter++;
              problems.push(`${where} sw${sw.index} t${tr.index}: recorded ${tr.dataPoints} points, shorter than the ${(stored / tr.xInterval).toFixed(1)} of the template`);
            } else if (off > 1) {
              tally.lengthWrong++;
              if (tally.lengthWrong <= 40) problems.push(`${where} sw${sw.index} t${tr.index}: recorded ${tr.dataPoints} points, segments give ${(stored / tr.xInterval).toFixed(1)}`);
            }
          }
        }
      }
    } catch (e) {
      tally.unreadable++;
      problems.push(`${path}: ${(e as Error).message}`);
    } finally {
      await src.close();
    }
  }
}
for (const p of problems) console.log(p);
console.log(JSON.stringify(tally));

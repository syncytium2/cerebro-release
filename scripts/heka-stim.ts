// Print a PatchMaster bundle's stimulus tree as stored, series by series: the stimulation each series' sweeps name
// (SwStimCount), its channels and their segments. Nothing is interpreted: levels and durations are the stored values.
//
//   node scripts/heka-stim.ts FILE.dat [SERIES]

import { openHeka } from "../src/core/heka.ts";
import { readStimTree, stimulationOf } from "../src/core/hekaStim.ts";
import { fileSource } from "../src/node/fileSource.ts";
import { toolVersion, versionLine } from "./toolVersion.ts";

const args = process.argv.slice(2);
if (args[0] === "--version") {
  console.log(versionLine(toolVersion(), "heka-stim"));
  process.exit(0);
}
const [path, only] = args;
if (!path) {
  console.error("usage: node scripts/heka-stim.ts FILE.dat [SERIES]");
  process.exit(2);
}
const src = await fileSource(path);
const f = await openHeka(src);
const tree = await readStimTree(f);
console.log(versionLine(toolVersion(), "heka-stim"));
if (!tree) {
  console.log("No stimulus tree (.pgf) in this bundle.");
  process.exit(0);
}
console.log(`pgf "${tree.versionName}", ${tree.stimulations.length} stimulation(s)`);
const n = (x: number) => (Number.isFinite(x) ? Number(x.toPrecision(6)).toString() : String(x));
for (const g of f.groups) {
  for (const s of g.series) {
    if (only && String(s.index) !== only) continue;
    const counts = [...new Set(s.sweeps.map((sw) => sw.stimCount))];
    console.log(`g${g.index} s${s.index} "${s.label}": ${s.sweeps.length} sweep(s), SwStimCount ${counts.join(",")}`);
    for (const c of counts) {
      const st = stimulationOf(tree, s.sweeps.find((sw) => sw.stimCount === c)!);
      if (!st) { console.log(`  stimulation ${c}: not in the tree`); continue; }
      const t0 = s.sweeps[0].traces[0];
      console.log(`  stimulation ${st.index} "${st.entryName}": ${st.numberSweeps} sweeps, dt ${n(st.sampleInterval)} s, ` +
        `sweep interval ${n(st.sweepInterval)} s, data start segment ${st.dataStartSegment} time ${n(st.dataStartTime)} s` +
        `${st.isGapFree ? ", gap free" : ""}; trace 1 ${t0?.dataPoints} pts @ ${t0?.xInterval}`);
      for (const ch of st.channels) {
        console.log(`    ch${ch.index} ${ch.amplMode ?? "?"} DAC ${ch.dacChannel} [${ch.dacUnit}] ADC ${ch.adcChannel} [${ch.yUnit}] ` +
          `holding ${n(ch.holding)} stimToDac 0b${ch.stimToDacId.toString(2)} linked ${ch.linkedChannel} write ${ch.doWrite}`);
        for (const sg of ch.segments) {
          console.log(`      seg${sg.index} ${sg.class ?? `class ${sg.classCode}`} ${sg.store} ` +
            `V ${n(sg.voltage)} src ${sg.voltageSource} ${sg.voltageIncMode} ×${n(sg.deltaVFactor)} +${n(sg.deltaVIncrement)} | ` +
            `T ${n(sg.duration)} src ${sg.durationSource} ${sg.durationIncMode} ×${n(sg.deltaTFactor)} +${n(sg.deltaTIncrement)}`);
        }
      }
    }
  }
}
await src.close();

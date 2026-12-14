// Simulated current-clamp cells from conductance-based models (src/core/simulatedCc.ts), in cerebro's sweep format:
// a regular-spiking pyramidal cell and a fast-spiking interneuron, each a family of current steps.
//
//   node scripts/simulated-cc.ts OUTDIR [--seed N]
//
// scripts/synthetic-cc.ts makes the other kind: RC cells with drawn-in spikes, whose passive answers are exact.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SIMULATED_CELLS, SIMULATED_CC_SOURCE, simulatedCc, spikeTimes, simulateStep } from "../src/core/simulatedCc.ts";
import { toolVersion } from "./toolVersion.ts";

const v = toolVersion();
const line = `cerebro ${v.version}, ${v.versionDate} (born ${v.born})`;
if (process.argv.includes("--version")) {
  console.log(`simulated-cc, ${line}`);
  process.exit(0);
}
const out = process.argv[2];
if (!out || out.startsWith("--")) {
  console.error("usage: node scripts/simulated-cc.ts OUTDIR [--seed N]");
  process.exit(2);
}
const at = process.argv.indexOf("--seed");
const seed = at > 0 ? Number(process.argv[at + 1]) : undefined;
mkdirSync(out, { recursive: true });
console.log(`simulated-cc, ${line}. Models: ${SIMULATED_CC_SOURCE}`);
for (const cell of SIMULATED_CELLS) {
  const { manifest, samples } = simulatedCc(cell, { name: "scripts/simulated-cc.ts", ...v, line }, { seed });
  writeFileSync(join(out, `${cell.name}.cc.f32`), Buffer.from(samples.buffer));
  writeFileSync(join(out, `${cell.name}.cc.json`), JSON.stringify(manifest, null, 1));
  const first = cell.amps.find((a) => a > 0 && spikeTimes(simulateStep(cell, a), 0.05).length > 0);
  console.log(`${cell.name}: ${cell.label}, ${cell.amps.length} steps ${cell.amps[0]} to ${cell.amps[cell.amps.length - 1]} pA, first spike at ${first} pA, 20 kHz`);
}

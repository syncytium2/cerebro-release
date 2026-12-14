// A simulated loose-patch recording as a PatchMaster .dat, with the event times that were put in, for trying cerebro
// and for the tour's pictures without anyone's recordings (src/core/simulatedLp.ts).
//
//   node scripts/simulated-lp.ts OUT.dat [--seed N] [--seconds 120,90]
//
// Writes OUT.dat and OUT.truth.json (each series' event times and sizes and its artifacts' times and kinds, the seed and cerebro's version). Nothing in
// the file was recorded. The same seed gives the same bytes.

import { writeFileSync } from "node:fs";
import { simulatedLp } from "../src/core/simulatedLp.ts";
import { toolVersion } from "./toolVersion.ts";

const v = toolVersion();
const line = `simulated-lp, cerebro ${v.version ?? "version unknown"}, ${v.versionDate ?? "date unknown"} (born ${v.born ?? "unknown"})`;
const args = process.argv.slice(2);
if (args.includes("--version")) {
  console.log(line);
  process.exit(0);
}
let out: string | undefined;
let seed = 20261213;
let seconds: number[] | undefined;
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--seed") seed = Number(args[++i]);
  else if (args[i] === "--seconds") seconds = args[++i].split(",").map(Number);
  else out = args[i];
}
if (!out || !Number.isInteger(seed) || seconds?.some((s) => !(s > 2))) {
  console.error("usage: node scripts/simulated-lp.ts OUT.dat [--seed N] [--seconds 120,90]");
  process.exit(2);
}
console.log(line);
const sim = simulatedLp({ seed, seriesSeconds: seconds });
writeFileSync(out, sim.bytes);
const truthPath = out.replace(/\.dat$/i, "") + ".truth.json";
writeFileSync(truthPath, JSON.stringify({
  what: "Event times put into a simulated loose-patch recording. Nothing here was recorded.",
  tool: line, commit: v.commit ?? null, seed, rate_Hz: sim.rate, noiseSd_A: sim.noiseSd_A, series: sim.truth,
}, null, 1) + "\n");
for (const s of sim.truth) console.log(`  series ${s.series}: ${s.duration_s} s from ${s.start}, ${s.events.length} events, ${s.artifacts.length} artifacts (${[...new Set(s.artifacts.map((x) => x.kind))].join(", ")})${s.events.some((e) => e.widening !== 1) ? "; the events get smaller and wider" : ""}`);
console.log(`wrote ${out} (${(sim.bytes.length / 1e6).toFixed(1)} MB) and ${truthPath}`);

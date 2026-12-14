// A made-up imaging recording for the join page's calcium view (ADR 636b), from a cerebro spike file:
//
//   node scripts/klab-synthetic.ts CELL.rN.spikes.json OUT.klab.json [SLICE_ID]
//
// The calcium follows the file's own events and means nothing (src/core/klabSynthetic.ts). SLICE_ID names the imaging
// recording (default: the first the spike file names, else "synthetic_001"). The lab's real files come from interface2.

import { readFileSync, writeFileSync } from "node:fs";
import { syntheticKlab } from "../src/core/klabSynthetic.ts";
import { parseSpikeFile } from "../src/core/spikeFile.ts";
import { toolVersion } from "./toolVersion.ts";

const v = toolVersion();
const line = `klab-synthetic, cerebro ${v.version ?? "version unknown"}, ${v.versionDate ?? "date unknown"} (born ${v.born ?? "unknown"})`;
const args = process.argv.slice(2);
if (args.includes("--version")) {
  console.log(line);
  process.exit(0);
}
const [spikes, out, sliceGiven] = args;
if (!spikes || !out) {
  console.error("usage: node scripts/klab-synthetic.ts CELL.rN.spikes.json OUT.klab.json [SLICE_ID]");
  process.exit(2);
}
const file = await parseSpikeFile(readFileSync(spikes, "utf8"));
const slice = sliceGiven ?? file.timeZero.imaging?.[0]?.recording ?? "synthetic_001";
const klab = syntheticKlab(file, slice);
(klab.provenance as Record<string, unknown>).tool = line;
(klab.provenance as Record<string, unknown>).commit = v.commit;
(klab.provenance as Record<string, unknown>).created = new Date().toISOString();
writeFileSync(out, JSON.stringify(klab), { flag: "wx" });
console.log(line);
console.log(`${out}: ${slice}, ${klab.n_frames} frames, ${klab.n_roi} ROIs, made from ${file.cell} revision ${file.revision} (${file.n} events). Synthetic: not a recording.`);

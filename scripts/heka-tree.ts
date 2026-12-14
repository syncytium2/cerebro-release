// Print a PatchMaster bundle's groups, series, sweeps and traces.
//
//   node scripts/heka-tree.ts FILE.dat

import { openHeka, wallClock } from "../src/core/heka.ts";
import { fileSource } from "../src/node/fileSource.ts";

const path = process.argv[2];
if (!path) {
  console.error("usage: node scripts/heka-tree.ts FILE.dat");
  process.exit(2);
}
const src = await fileSource(path);
const f = await openHeka(src);
console.log(`${f.signature} ${f.version} (${f.littleEndian ? "little" : "big"}-endian); root "${f.rootVersionName}"`);
for (const g of f.groups) {
  console.log(`g${g.index} "${g.label}"`);
  for (const s of g.series) {
    const first = s.sweeps[0];
    const tr = first?.traces.map((t) => `t${t.index} ${t.label} [${t.yUnit}] ${t.dataPoints}pts @${t.xInterval}${t.xUnit} ${t.dataFormat}${t.interleaveSize ? " interleaved" : ""}`);
    console.log(`  s${s.index} "${s.label}" ${s.sweeps.length} sweep(s), ${first ? wallClock(first.time) : "-"}; ${tr?.join("; ")}`);
  }
}
await src.close();

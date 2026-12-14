// Recover a PatchMaster recording a crash left unfinished: the series running at the crash, whose samples are in the
// .dat but in no tree. See src/core/hekaRecover.ts for what the recovered series is given and why, and
// docs/heka-recover.md for how to use this.
//
//   node scripts/heka-recover.ts BROKEN.dat
//       Report only: the series the .pul describes, and the samples after them.
//   node scripts/heka-recover.ts BROKEN.dat -o RECOVERED.dat --start "2025-09-25 12:08:03" --start-source "imaging start"
//   node scripts/heka-recover.ts BROKEN.dat -o RECOVERED.dat --end-at-file-time
//       Write a new bundle with the lost series added, and RECOVERED.recovery.json saying how it was made.
//       --start: the series' start, acquisition-computer local time, with --start-source saying where it came from.
//       --end-at-file-time: start = the .dat's last-written time minus the lost samples' duration (the .dat is written
//       as samples arrive, so its last write is the crash, to about a second).
//
// The broken files are only read. The output must not exist.

import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { pipeline } from "node:stream/promises";
import { acquisitionClock, openHeka, patchmasterTimeFromClock, readTrace } from "../src/core/heka.ts";
import { addLostSeries, BUNDLE_HEADER_SIZE, bundleHeader, findLostSeries } from "../src/core/hekaRecover.ts";
import { parseTree, serializeTree, type Tree } from "../src/core/hekaTree.ts";
import { fileSource } from "../src/node/fileSource.ts";
import { toolVersion, versionLine } from "./toolVersion.ts";

const args = process.argv.slice(2);
const version = toolVersion();
if (args.includes("--version")) {
  console.log(versionLine(version, "cerebro heka-recover"));
  process.exit(0);
}
const opt = (name: string) => {
  const i = args.indexOf(name);
  if (i < 0) return undefined;
  const v = args[i + 1];
  args.splice(i, 2);
  return v;
};
const out = opt("-o");
const startArg = opt("--start");
const startSource = opt("--start-source");
const endAtFileTime = args.includes("--end-at-file-time");
const datPath = args.find((a) => !a.startsWith("--"));
if (!datPath) {
  console.error("usage: node scripts/heka-recover.ts BROKEN.dat [-o OUT.dat (--start TIME --start-source TEXT | --end-at-file-time)]");
  process.exit(2);
}
console.log(versionLine(version, "cerebro heka-recover"));

const stem = basename(datPath).replace(/\.dat$/i, "");
const dir = dirname(datPath);
const part = (ext: string) => {
  const p = join(dir, stem + ext);
  return existsSync(p) ? p : undefined;
};
const header = readFileSync(datPath).subarray(0, BUNDLE_HEADER_SIZE);
const sig = new TextDecoder("latin1").decode(header.subarray(0, 4));
const itemCount = new DataView(header.buffer, header.byteOffset).getInt32(48, true);
if (sig === "DAT2" || itemCount !== 0) {
  console.error(`${datPath} is a finished bundle (${sig}, ${itemCount} items), not a broken recording`);
  process.exit(1);
}
const pulPath = part(".pul");
if (!pulPath) {
  console.error(`No ${stem}.pul beside ${datPath}: nothing says what the samples are`);
  process.exit(1);
}
const readTree = (p: string | undefined): Tree | undefined => (p ? parseTree(new Uint8Array(readFileSync(p))) : undefined);
const pul = readTree(pulPath)!;
const datSize = statSync(datPath).size;
const datMtime = statSync(datPath).mtime;

const pad = (n: number, w = 2) => String(n).padStart(w, "0");
const localClock = (d: Date) =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;

const src = await fileSource(datPath);
const pulSrc = await fileSource(pulPath);
const before = await openHeka(src, { pul: pulSrc });
console.log(`${basename(datPath)}: unbundled (${sig}), ${datSize} bytes, last written ${localClock(datMtime)}`);
for (const g of before.groups) for (const s of g.series) {
  const sw = s.sweeps[0];
  const tr = sw?.traces[0];
  console.log(`  g${g.index}s${s.index} "${s.label}" ${acquisitionClock(s.time)}  ${tr ? (tr.dataPoints * tr.xInterval).toFixed(1) : "?"} s`);
}
const lost = findLostSeries(pul, datSize);
if (!lost) {
  console.log("No samples after the described series: nothing to recover.");
  process.exit(0);
}
const fileTimeStart = patchmasterTimeFromClock(localClock(datMtime)) - lost.durationS;
console.log(
  `  not described: ${datSize - lost.describedEnd} bytes from byte ${lost.describedEnd} = ${lost.points} samples, ` +
    `${lost.durationS.toFixed(1)} s${lost.leftoverBytes ? ` (+${lost.leftoverBytes} bytes of a partial sample)` : ""}`,
);
console.log(`  if it ran until the .dat was last written, it started ${acquisitionClock(fileTimeStart)}`);
if (!out) {
  console.log("Report only. Give -o OUT.dat and a start (--start/--start-source or --end-at-file-time) to write a recovered copy.");
  process.exit(0);
}
if (existsSync(out)) {
  console.error(`${out} exists; not replacing it`);
  process.exit(1);
}
let start: number;
let source: string;
if (startArg && !endAtFileTime) {
  if (!startSource) {
    console.error("--start needs --start-source saying where the time came from");
    process.exit(2);
  }
  start = patchmasterTimeFromClock(startArg);
  source = startSource;
} else if (endAtFileTime && !startArg) {
  start = fileTimeStart;
  source = `.dat last written ${localClock(datMtime)} minus ${lost.durationS.toFixed(1)} s`;
} else {
  console.error("Give exactly one of --start (with --start-source) or --end-at-file-time");
  process.exit(2);
}
const comment = `recovered after crash; start: ${source}`;
// The samples' range, which PatchMaster stores with each trace, read in pieces.
const tmpl = before.groups[before.groups.length - 1].series.at(-1)!.sweeps.at(-1)!.traces[0];
let min = Infinity;
let max = -Infinity;
for (let i = 0; i < lost.points; i += 1 << 20) {
  const n = Math.min(1 << 20, lost.points - i);
  const chunk = await readTrace(before, { ...tmpl, dataOffset: lost.describedEnd + i * lost.bytesPerSample, dataPoints: n, interleaveSize: 0 });
  for (const x of chunk) {
    if (x < min) min = x;
    if (x > max) max = x;
  }
}
const rec = addLostSeries({ pul, pgf: readTree(part(".pgf")), amp: readTree(part(".amp")) }, lost, start, comment, { min, max });

// The bundle: header, the .dat's samples as they are, then the trees in PatchMaster's order.
const le = pul.littleEndian;
const trees: [string, Uint8Array][] = [[".pul", serializeTree(rec.pul)]];
if (rec.pgf) trees.push([".pgf", serializeTree(rec.pgf)]);
if (rec.amp) trees.push([".amp", serializeTree(rec.amp)]);
for (const ext of [".sol", ".onl", ".mrk", ".mth"]) {
  const p = part(ext);
  if (p) trees.push([ext, new Uint8Array(readFileSync(p))]);
}
const items: Record<string, { start: number; length: number }> = { ".dat": { start: BUNDLE_HEADER_SIZE, length: datSize - BUNDLE_HEADER_SIZE } };
let pos = datSize;
for (const [ext, bytes] of trees) {
  items[ext] = { start: pos, length: bytes.byteLength };
  pos += bytes.byteLength;
}
const ws = createWriteStream(out, { flags: "wx" });
ws.write(bundleHeader(header, items, le));
await pipeline(createReadStream(datPath, { start: BUNDLE_HEADER_SIZE }), ws, { end: false });
for (const [, bytes] of trees) ws.write(bytes);
await new Promise<void>((res, rej) => ws.end((e?: Error | null) => (e ? rej(e) : res())));

// Read it back the ordinary way, and check the recovered samples are the bytes after the described ones.
const outSrc = await fileSource(out);
const after = await openHeka(outSrc);
const g = after.groups[after.groups.length - 1];
const s = g.series[g.series.length - 1];
const tr = s.sweeps[0].traces[0];
const got = await readTrace(after, tr);
const raw = await src.read(lost.describedEnd, Math.min(1000, lost.points) * lost.bytesPerSample);
const rawView = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
let same = true;
for (let i = 0; i < Math.min(1000, lost.points) && lost.bytesPerSample === 2; i++) {
  if (got[i] !== rawView.getInt16(2 * i, le) * tr.dataScaler) same = false;
}
const allSeries = after.groups.reduce((a, gr) => a + gr.series.length, 0);
console.log(`Wrote ${out}: ${allSeries} series; g${g.index}s${s.index} starts ${acquisitionClock(s.time)}, ${tr.dataPoints} samples (${(tr.dataPoints * tr.xInterval).toFixed(1)} s); first samples ${same ? "match" : "DO NOT match"} the .dat`);
await outSrc.close();
await src.close();
await pulSrc.close();
if (!same) process.exit(1);

const sha = (p: string) => createHash("sha256").update(readFileSync(p)).digest("hex");
const sources = [datPath, ...[".pul", ".pgf", ".amp", ".sol", ".onl", ".mrk", ".mth"].map(part).filter((p): p is string => !!p)];
const report = {
  tool: "cerebro scripts/heka-recover.ts",
  ...version,
  made: new Date().toISOString(),
  output: { file: basename(out), bytes: statSync(out).size, sha256: sha(out) },
  sources: sources.map((p) => ({ file: basename(p), bytes: statSync(p).size, lastWritten: localClock(statSync(p).mtime), sha256: sha(p) })),
  described: before.groups.flatMap((gr) => gr.series.map((x) => ({ group: gr.index, series: x.index, label: x.label, start: acquisitionClock(x.time) }))),
  recovered: {
    group: g.index,
    series: s.index,
    copiedFrom: `g${lost.template.group}s${lost.template.series}`,
    firstByte: lost.describedEnd,
    samples: lost.points,
    sampleInterval_s: lost.sampleInterval,
    duration_s: lost.durationS,
    partialSampleBytes: lost.leftoverBytes,
    start: acquisitionClock(start),
    startSource: source,
    seriesComment: comment.slice(0, 79),
    notes: [
      "Records are copies of the template series with time, counts and sample range changed; CRC fields are stale.",
      "The start time is not in the broken files; it is the one given above.",
    ],
  },
};
const reportPath = out.replace(/\.dat$/i, "") + ".recovery.json";
writeFileSync(reportPath, JSON.stringify(report, null, 2) + "\n", { flag: "wx" });
console.log(`Wrote ${reportPath}`);

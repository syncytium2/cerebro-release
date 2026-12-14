// Rebuild a saved cell's review from its spike file and its recording, and say
// whether it comes out as the file recorded it: detect each series again with
// the settings the file names, and compare with the saved times.
//
//   node scripts/reload-check.ts FILE.spikes.json RECORDING.dat [FILE.spikes.json RECORDING.dat]...
//
// Reads only. One line per series, then the cell's totals against the file's
// counts of rejected and added events (src/core/reload.ts). A file that records each
// series' settings and turned-down times (from 2026-11-16) is checked time by time, and
// one that records its recording's SHA-256 is checked against the recording given.

import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { detectEvents } from "../src/core/detect.ts";
import { igorWaveName, openHeka, readTraceAsIgorWave } from "../src/core/heka.ts";
import { checkRebuilt, checkRecordedTimes, restoreSeries, savedSeriesAverage, savedSeriesTimes, seriesSettings, type RebuiltSeries } from "../src/core/reload.ts";
import { averageTags, reviewedEvents } from "../src/core/review.ts";
import type { SpikeFile } from "../src/core/spikeFile.ts";
import { sha256Source } from "../src/core/sha256.ts";
import { fileSource } from "../src/node/fileSource.ts";
import { toolVersion, versionLine } from "./toolVersion.ts";

const args = process.argv.slice(2);
const VERSION = versionLine(toolVersion(), "reload-check");
if (args.includes("--version")) {
  console.log(VERSION);
  process.exit(0);
}
console.log(VERSION);
if (args.length === 0 || args.length % 2 !== 0) {
  console.error("usage: node scripts/reload-check.ts FILE.spikes.json RECORDING.dat [FILE.spikes.json RECORDING.dat]...");
  process.exit(2);
}

for (let a = 0; a < args.length; a += 2) {
  const spikes = JSON.parse(readFileSync(args[a], "utf8")) as SpikeFile;
  const datPath = args[a + 1];
  const stem = basename(datPath).replace(/\.dat$/i, "");
  console.log(`${basename(args[a])}: ${spikes.n} events in ${spikes.series.length} series, reviewed ${spikes.review.reviewed}, ` +
    `rejected ${spikes.review.rejected}, added ${spikes.review.added}, preset ${spikes.detection?.preset ?? "none"}`);
  const saved = savedSeriesTimes(spikes);
  const average = savedSeriesAverage(spikes);
  let exact = 0;
  let avgIn = 0;
  let avgOut = 0;
  const source = await fileSource(datPath);
  if (spikes.source.sha256) {
    const sha = await sha256Source(source);
    console.log(sha === spikes.source.sha256 ? "  recording: the same file the spike file was made from (SHA-256 agrees)"
      : `  recording: NOT the file the spike file was made from (SHA-256 ${sha.slice(0, 12)}…, the file says ${spikes.source.sha256.slice(0, 12)}…)`);
  }
  const heka = await openHeka(source);
  const rebuilt: RebuiltSeries[] = [];
  let skipped = 0;
  for (let i = 0; i < spikes.series.length; i++) {
    const s = spikes.series[i];
    const params = seriesSettings(spikes, i)?.params;
    if (!params) {
      console.log(`  series ${s.series}: no settings in the file${s.runs ? " (merged from several runs)" : ""}; not rebuilt`);
      skipped++;
      continue;
    }
    let trace = null;
    for (const g of heka.groups)
      for (const hs of g.series)
        for (const sw of hs.sweeps)
          for (const t of sw.traces) if (igorWaveName(stem, g, hs, sw, t) === s.wave) trace = t;
    if (!trace) {
      console.log(`  series ${s.series}: ${s.wave} is not in ${basename(datPath)}; not rebuilt`);
      skipped++;
      continue;
    }
    const rec = s.record;
    if (rec) {
      const how = Object.entries(rec.overrides).map(([k, v]) => `${k} ${v}`).join(", ");
      console.log(`  series ${s.series} settings: ${rec.preset}${how ? ` (${how})` : ""}; ` +
        (rec.settingsChecked ? `checked by ${rec.settingsChecked.by ?? "someone unnamed"} ${rec.settingsChecked.at}${rec.settingsChecked.note ? `: ${rec.settingsChecked.note}` : ""}` : "not checked") +
        `; ${rec.detections.length} detection${rec.detections.length === 1 ? "" : "s"} run in the review`);
    }
    const raw = await readTraceAsIgorWave(heka, trace);
    const detected = detectEvents(raw, params).events;
    const restored = restoreSeries(raw, detected, saved[i], params, { confirmed: false, duration_s: s.duration_s, average: average ? average[i] : null });
    const r = restored.rebuilt;
    rebuilt.push(r);
    // the review put back, as it would be saved again: the same times, to the bit?
    const again = reviewedEvents(detected, restored.review).map((e) => e.peakTime + s.offset_s);
    const before = spikes.times.slice(spikes.series.slice(0, i).reduce((n, x) => n + x.events, 0)).slice(0, s.events);
    exact += again.length === before.length ? again.filter((t, k) => t === before[k]).length : 0;
    const tags = averageTags(detected, restored.review, params.traceDuration_ms * 1e-3, s.duration_s);
    for (const tag of tags.values()) { if (tag.code > 1) avgIn++; if (tag.code < 0) avgOut++; }
    const inAverage = [...tags.values()].filter((t) => t.inAverage).length;
    if (rec && rec.detected !== detected.length) console.log(`  series ${s.series}: DIFFERS: detected ${detected.length}, the file says the detector gave ${rec.detected}`);
    console.log(`  series ${s.series}: detected ${detected.length}, saved ${s.events}, in both ${r.kept}, turned down ${r.rejected.length}, added ${r.added.length}` +
      (r.added.length ? ` (measured again ${restored.measured}, placed at the saved time ${restored.placed})` : "") +
      (average ? `; average ${inAverage}, saved ${average[i].length}` : ""));
  }
  const c = checkRebuilt(rebuilt, spikes.review);
  const verdict = skipped ? `${skipped} series not rebuilt, so the totals cannot be checked` :
    c.agrees === null ? "the file records no counts to check against" :
    c.agrees ? "AGREES with the file's counts" : `DIFFERS: ${c.differences.join("; ")}`;
  console.log(`  total: turned down ${c.rejected}, added ${c.added}. ${verdict}`);
  const timed = skipped ? null : checkRecordedTimes(rebuilt, spikes);
  if (timed) console.log(timed.length ? `  times: DIFFER from the file's record: ${timed.join("; ")}` : "  times: every event turned down and added is the one the file records");
  if (!skipped) console.log(`  saved again it would hold ${exact} of ${spikes.n} times identical to the bit` +
    (spikes.average ? `; average put in by hand ${avgIn}, taken out ${avgOut}, and the file says ${spikes.average.byHand.in} and ${spikes.average.byHand.out}` : ""));
}

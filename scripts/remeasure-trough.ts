// Remeasure saved cells with follow-the-trough (presets/lp4.json, Tony 2026-12-04): detect each series again with
// the settings its file names, and again with the same settings plus followTrough_ms 1, and move every event whose
// peak the second finds later to that peak. Nothing else changes: the same events, the same review (turned down,
// added by hand, the average list), the same t = 0.
//
//   node scripts/remeasure-trough.ts DATA_FOLDER CELL... [--write] [--tsv OUT.tsv]
//   node scripts/remeasure-trough.ts --version
//
// Without --write it only lists: each event that moves, from and to, with its amplitude before and after. With
// --write, each cell where something moves gets its next revision in DATA_FOLDER/spikes (never replacing a file),
// naming the settings as lp4 (lp3 plus the setting) so that "Continue review" detects again with them and finds the
// same review. A cell is refused, and nothing is written for it, when the two detections do not give the same
// events, or when the saved times cannot be put back on the detected events as the file's own counts say.
//
// The times a person added by hand are left where they were put.

import { readdirSync, readFileSync, statSync, writeFileSync, existsSync } from "node:fs";
import { basename, join } from "node:path";
import { detectEvents, type DetectParams } from "../src/core/detect.ts";
import { igorWaveName, openHeka, readTraceAsIgorWave } from "../src/core/heka.ts";
import { savedSeriesTimes, seriesSettings } from "../src/core/reload.ts";
import { SAME_EVENT_S } from "../src/core/runs.ts";
import { buildSpikeFile, parseSpikeFile, serializeSpikeFile, spikeFileName, type SpikeFile } from "../src/core/spikeFile.ts";
import { fileSource } from "../src/node/fileSource.ts";
import { toolVersion } from "./toolVersion.ts";

const TOOL = "scripts/remeasure-trough.ts";
const FOLLOW_MS = 1;
const v = toolVersion();
const says = `${TOOL} ${v.version ?? "(no version)"} (${v.versionDate ?? "?"}; cerebro born ${v.born ?? "?"})`;

const args = process.argv.slice(2);
if (args.includes("--version")) {
  console.log(says);
  process.exit(0);
}
const write = args.includes("--write");
const tsvAt = args.indexOf("--tsv");
const tsvPath = tsvAt >= 0 ? args[tsvAt + 1] : null;
const positional = args.filter((a, i) => !a.startsWith("--") && !(tsvAt >= 0 && i === tsvAt + 1));
const [data, ...cells] = positional;
if (!data || cells.length === 0) {
  console.error("usage: node scripts/remeasure-trough.ts DATA_FOLDER CELL... [--write] [--tsv OUT.tsv]");
  process.exit(2);
}
console.log(says + (write ? ", writing" : ", listing only (--write to write)"));

const spikesDir = join(data, "spikes");
const spikeNames = readdirSync(spikesDir);
const dats = new Map<string, string>();
const walk = (d: string) => {
  for (const n of readdirSync(d)) {
    const p = join(d, n);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.dat$/i.test(n)) dats.set(n.toLowerCase(), p);
  }
};
walk(join(data, "lp"));

const pA = (a: number) => (a * 1e12).toFixed(1);
const rows: string[] = ["cell\tfrom_file\tseries\tkind\ttime_from_s\ttime_to_s\tshift_ms\tamp_from_pA\tamp_to_pA"];
let movedKept = 0, cellsToWrite = 0;
const refused: string[] = [];

/** The settings with the setting added, and what to call them: lp3 becomes lp4; any other keeps its name, the setting shown as changed. */
function followed(preset: string, overrides: Partial<Record<keyof DetectParams, number>>, settings: DetectParams) {
  const params = { ...settings, followTrough_ms: FOLLOW_MS };
  return preset === "lp3"
    ? { preset: "lp4", overrides: { ...overrides }, settings: params }
    : { preset, overrides: { ...overrides, followTrough_ms: FOLLOW_MS }, settings: params };
}

/** Index of the time in `ts` (ascending) nearest `t` within `tol`, or -1. */
function nearest(ts: readonly number[], t: number, tol: number): number {
  let lo = 0, hi = ts.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (ts[m] < t) lo = m + 1;
    else hi = m;
  }
  let best = -1;
  for (const j of [lo - 1, lo]) if (j >= 0 && j < ts.length && Math.abs(ts[j] - t) <= tol && (best < 0 || Math.abs(ts[j] - t) < Math.abs(ts[best] - t))) best = j;
  return best;
}

for (const cell of cells) {
  const revs = spikeNames.map((n) => /^(.*)\.r(\d+)\.spikes\.json$/.exec(n)).filter((m): m is RegExpExecArray => !!m && m[1] === cell).map((m) => Number(m[2]));
  if (!revs.length) { refused.push(`${cell}: no spike file`); continue; }
  const rev = Math.max(...revs);
  const fromName = spikeFileName(cell, rev);
  const file = await parseSpikeFile(readFileSync(join(spikesDir, fromName), "utf8"));
  const dat = dats.get(file.source.file.toLowerCase());
  if (file.source.kind !== "patchmaster" || !dat) { refused.push(`${cell}: ${dat ? "times not from a recording" : `recording ${file.source.file} not found`}`); continue; }
  if (file.series.some((s, i) => s.events > 0 && !seriesSettings(file, i))) { refused.push(`${cell}: a series does not say the settings it was detected with`); continue; }
  // saved before 2026-11-16: no per-series record of what was turned down, so the moves are listed, not written
  const listOnly = file.series.some((s) => s.events > 0 && !s.record);
  const heka = await openHeka(await fileSource(dat));
  const stem = basename(dat).replace(/\.dat$/i, "");
  const saved = savedSeriesTimes(file);

  let problem: string | null = null;
  let moved = 0;
  const newSeries: SpikeFile["series"] = [];
  const newTimes: number[] = [];
  /** File-clock time before -> after, for the average list. */
  const moves = new Map<number, number>();
  const cellRows: string[] = [];

  for (let i = 0; i < file.series.length && !problem; i++) {
    const s = file.series[i];
    const set = seriesSettings(file, i);
    const r = s.record ?? (set ? { preset: set.preset, overrides: set.overrides, settings: set.params, detected: NaN, rejected_s: [], added_s: [], settingsChecked: null, detections: [] } : undefined);
    if (s.events === 0 || !r?.settings || (r.settings.followTrough_ms ?? 0) > 0) {
      // nothing detected here, or already measured this way
      newSeries.push(s);
      newTimes.push(...saved[i].map((t) => t + s.offset_s));
      continue;
    }
    let trace = null;
    for (const g of heka.groups) for (const hs of g.series) for (const sw of hs.sweeps) for (const t of sw.traces) if (igorWaveName(stem, g, hs, sw, t) === s.wave) trace = t;
    if (!trace) { problem = `series ${s.series}: wave ${s.wave} not in the recording`; break; }
    const raw = await readTraceAsIgorWave(heka, trace);
    const f = followed(r.preset, r.overrides, r.settings);
    const a = detectEvents(raw, r.settings).events;
    const b = detectEvents(raw, f.settings).events;
    if (a.length !== b.length || a.some((e, j) => e.derivTime !== b[j].derivTime)) {
      problem = `series ${s.series}: with the setting, detection gives ${b.length} events against ${a.length}, or not the same ones`;
      break;
    }
    if (s.record && a.length !== r.detected) { problem = `series ${s.series}: detecting again gives ${a.length} events; the file says ${r.detected}`; break; }
    const aT = a.map((e) => e.peakTime);
    // the saved times: each detected one is put back on its event; a time no event gives was added by hand
    const used = new Set<number>();
    const keptNew: number[] = [];
    let added = 0;
    for (const t of saved[i]) {
      const j = nearest(aT, t, SAME_EVENT_S);
      if (j < 0 || used.has(j)) { keptNew.push(t); added++; continue; }
      used.add(j);
      keptNew.push(b[j].peakTime);
      if (b[j].peakTime !== a[j].peakTime) {
        moved++;
        moves.set(t + s.offset_s, b[j].peakTime + s.offset_s);
        cellRows.push([cell, fromName, s.series, "kept", (t + s.offset_s).toFixed(5), (b[j].peakTime + s.offset_s).toFixed(5),
          ((b[j].peakTime - a[j].peakTime) * 1e3).toFixed(2), pA(a[j].relPeak), pA(b[j].relPeak)].join("\t"));
      }
    }
    const rejectedNew: number[] = [];
    for (const t of r.rejected_s) {
      const j = nearest(aT, t, SAME_EVENT_S);
      if (j < 0 || used.has(j)) { problem = `series ${s.series}: a time the file lists as turned down (${t.toFixed(4)} s) is not a detected event`; break; }
      used.add(j);
      rejectedNew.push(b[j].peakTime);
      if (b[j].peakTime !== a[j].peakTime) {
        cellRows.push([cell, fromName, s.series, "turned down", (t + s.offset_s).toFixed(5), (b[j].peakTime + s.offset_s).toFixed(5),
          ((b[j].peakTime - a[j].peakTime) * 1e3).toFixed(2), pA(a[j].relPeak), pA(b[j].relPeak)].join("\t"));
      }
    }
    if (problem) break;
    if (s.record && (added !== r.added_s.length || used.size !== a.length)) {
      problem = `series ${s.series}: the saved times do not account for the detected events as the file says (added ${added}, file ${r.added_s.length}; matched ${used.size} of ${a.length})`;
      break;
    }
    keptNew.sort((x, y) => x - y);
    rejectedNew.sort((x, y) => x - y);
    newSeries.push({
      ...s,
      record: {
        ...r,
        preset: f.preset,
        overrides: f.overrides,
        settings: f.settings,
        rejected_s: rejectedNew,
        detections: [...r.detections, { at: new Date().toISOString(), preset: f.preset, overrides: f.overrides, events: b.length }],
      },
    });
    newTimes.push(...keptNew.map((t) => t + s.offset_s));
  }

  if (problem) { refused.push(`${cell} (${fromName}): ${problem}`); continue; }
  rows.push(...cellRows);
  movedKept += moved;
  console.log(`${cell} (${fromName}): ${moved} kept event${moved === 1 ? "" : "s"} move${cellRows.length > moved ? `, ${cellRows.length - moved} turned down move too` : ""}`);
  for (const row of cellRows) {
    const c = row.split("\t");
    console.log(`  series ${c[2]} ${c[3]}: ${c[4]} -> ${c[5]} s (${c[6]} ms), ${c[7]} -> ${c[8]} pA`);
  }
  // only a kept event moving changes what the file says; turned-down ones alone leave it right under lp3
  if (moved === 0) continue;
  if (listOnly) {
    refused.push(`${cell} (${fromName}): saved before series kept their own review record, so not written; take it up in the app with lp4`);
    continue;
  }
  cellsToWrite++;
  if (!write) continue;

  // the cell's settings blocks, where they were the ones changed above
  const swap = <T extends { preset: string | null; overrides: Partial<Record<keyof DetectParams, number>>; settings: DetectParams | null }>(d: T): T =>
    d.settings && d.preset !== null && !(d.settings.followTrough_ms ?? 0) ? { ...d, ...followed(d.preset, d.overrides, d.settings) } : d;
  const detection: SpikeFile["detection"] = { ...swap(file.detection), ...(file.detection.slice ? { slice: swap(file.detection.slice) } : {}) };
  const average = file.average ? { ...file.average, times: file.average.times.map((t) => moves.get(t) ?? t).sort((x, y) => x - y) } : undefined;
  const revision = rev + 1;
  const outName = spikeFileName(cell, revision);
  const outPath = join(spikesDir, outName);
  if (existsSync(outPath)) { refused.push(`${cell}: ${outName} is already there; nothing replaced`); continue; }
  const { format: _f, version: _v, units: _u, n: _n, sha256: _s, ...rest } = file;
  const built = await buildSpikeFile({
    ...rest,
    revision,
    times: newTimes,
    series: newSeries,
    detection,
    ...(average ? { average } : {}),
    provenance: { tool: TOOL, commit: v.commit, version: v.version, versionDate: v.versionDate, born: v.born, created: new Date().toISOString() },
  });
  writeFileSync(outPath, serializeSpikeFile(built), { flag: "wx" });
  console.log(`  wrote ${outName}`);
}

if (tsvPath) writeFileSync(tsvPath, rows.join("\n") + "\n");
console.log(`${movedKept} kept events move, in ${cellsToWrite} cell${cellsToWrite === 1 ? "" : "s"}${write ? " (written)" : ""}.`);
if (refused.length) console.log(`Not done:\n  ${refused.join("\n  ")}`);

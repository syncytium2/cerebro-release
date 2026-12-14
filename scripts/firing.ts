// Firing properties of loose-patch cells in the calcium-imaging analysis windows: Igor's vary-burst-window tool
// (src/core/burst.ts, src/core/burstGroup.ts) run on each cell's reviewed spike file, in the windows interface2
// scores (src/core/timingWindows.ts). docs/firing-cohorts.md says what it is for and what it rests on.
//
//   node scripts/firing.ts --db4 indiegroups_db4.xlsx --focus docs/pairing/focus.tsv --spikes SPIKES_DIR
//       [--senk-ttx REGIONS.csv] [--apv NAME=REGIONS.csv,PAIRS5.csv ...] [--no-ephys docs/pairing/no-ephys.tsv]
//       --bw-min S --bw-step S --bw-count N --rate-over window|recorded [--selected-bw S] -o OUTDIR
//
// --senk-ttx    interface2's regions.csv for the senktide/TTX set. Its slices are the roster; the arm is the first
//               treatment (region 2). Windows: the 20-min rule, baseline and treat1 only (Tony, 2026-12-03).
// --apv         a cohort scored in pairs5, both pairs (Tony, 2026-12-03): its regions.csv (the periods) and one of
//               interface2's pairs5 CSVs, whose slices are the roster. Repeat for each cohort (DI, male).
// --db4         db4 (interface2's workbook). Its exp_timing sheet is the source of every period, as for interface2.
//               interface2's files give the rosters, the imaging end (an open end closes there) and the windows they
//               shipped. Where db4's periods equal the export's, the windows must equal interface2's, or the run
//               stops. Where db4 has changed since the export (Tony corrected 20260630_325 on 2026-12-03), db4's
//               periods are used and every row of that slice says how the export differs.
// --bw-*        the burst windows, as the panel's start, step and count (Igor's panel: 0.01, 0.01, 100). Required.
// --rate-over   what rates are divided by: the window's length (Igor's default) or the time recorded in it (Igor's
//               useRecDur: the loose-patch recording's gaps and any part of the window after it ended are left out).
// --selected-bw also write every cell's values at this window (the panel's group table and region tables).
//
// Loose patch (Tony, 2026-12-03): each window is cut to the cell's first-AP-to-last-AP span over the whole recording
// (the last AP may be in high K+). Inside the span a window with no AP is 0 Hz; a window wholly outside it, or a cell
// with no AP, is not measurable and has no rate. slices.csv says whether high K+ exists and has APs.
//
// A slice on the roster with no spike file is a row that says why (no-ephys.tsv), never a silent drop.

import { createHash } from "node:crypto";
import { inflateRawSync } from "node:zlib";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { analyzeRegion, burstWindows, DEFAULT_INTERVAL_PRECISION, variableBurstWindow, type RegionBurstAnalysis } from "../src/core/burst.ts";
import { BURST_PARAMETERS, cellsAtBurstWindow, groupMaxBurstWindow, regionsTable, type BurstParameter, type CellRegionAnalysis } from "../src/core/burstGroup.ts";
import { parseSpikeFile } from "../src/core/spikeFile.ts";
import { apSpan, closePeriods, cutToApSpan, isHighK, pairWindows, regionWindows, type Period, type SpanWindow } from "../src/core/timingWindows.ts";
import { toolVersion, versionLine } from "./toolVersion.ts";

const TOOL = "cerebro scripts/firing.ts";
const args = process.argv.slice(2);
if (args.includes("--version")) {
  console.log(versionLine(toolVersion(), TOOL));
  process.exit(0);
}
function fail(msg: string): never {
  console.error(`firing: ${msg}`);
  process.exit(1);
}
function opt(name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}
function opts(name: string): string[] {
  return args.flatMap((a, i) => (a === name ? [args[i + 1]] : []));
}
const num = (name: string): number => {
  const v = opt(name);
  if (v === undefined) fail(`${name} is required: no burst setting is chosen silently`);
  const x = Number(v);
  if (!Number.isFinite(x)) fail(`${name}: not a number: ${v}`);
  return x;
};

const db4Path = opt("--db4") ?? fail("--db4 is required: db4 exp_timing is the source of the periods");
const focusPath = opt("--focus") ?? fail("--focus is required");
const spikesDir = opt("--spikes") ?? fail("--spikes is required");
const outDir = opt("-o") ?? fail("-o is required");
const noEphysPath = opt("--no-ephys");
const senkTtxPath = opt("--senk-ttx");
const apvSpecs = opts("--apv");
if (!senkTtxPath && apvSpecs.length === 0) fail("give --senk-ttx and/or --apv");
const bwMin = num("--bw-min");
const bwStep = num("--bw-step");
const bwCount = num("--bw-count");
const rateOver = opt("--rate-over");
if (rateOver !== "window" && rateOver !== "recorded") fail("--rate-over must be window or recorded");
const selectedBwArg = opt("--selected-bw");
// Windows such as 0.01 x k are not exact in binary; the panel builds them as min + step x index, and so does this.
const WINDOWS = burstWindows(bwMin, bwStep, bwCount);
let selectedBw: number | undefined;
if (selectedBwArg !== undefined) {
  const want = Number(selectedBwArg);
  const k = [...WINDOWS].findIndex((w) => Math.abs(w - want) < bwStep / 1000);
  if (k < 0) fail(`--selected-bw ${selectedBwArg} is not one of the burst windows`);
  selectedBw = WINDOWS[k];
}

// ---------------------------------------------------------------------------
// Inputs

function readTable(path: string, sep: string): Record<string, string>[] {
  const lines = readFileSync(path, "utf8").split(/\r?\n/).filter((l) => l.length > 0);
  const head = lines[0].split(sep).map((h) => h.replace(/^"|"$/g, ""));
  return lines.slice(1).map((l) => Object.fromEntries(l.split(sep).map((v, i) => [head[i], v.replace(/^"|"$/g, "")])));
}
const sha256 = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");
const inputs: { role: string; path: string; sha256: string }[] = [];
const noteInput = (role: string, path: string) => inputs.push({ role, path: resolve(path), sha256: sha256(path) });

noteInput("focus", focusPath);
const focus = new Map(readTable(focusPath, "\t").map((r) => [r.slice, r]));
const noEphys = new Map<string, Record<string, string>>();
if (noEphysPath) {
  noteInput("no-ephys", noEphysPath);
  for (const r of readTable(noEphysPath, "\t")) noEphys.set(r.slice, r);
}

// ---------------------------------------------------------------------------
// db4: an .xlsx is a zip of XML parts. Read with node's zlib, values as stored (no number formatting applied).

function unzip(buf: Buffer): Map<string, Buffer> {
  let eocd = buf.length - 22;
  while (eocd >= 0 && buf.readUInt32LE(eocd) !== 0x06054b50) eocd--;
  if (eocd < 0) throw new Error("not a zip file");
  const count = buf.readUInt16LE(eocd + 10);
  let at = buf.readUInt32LE(eocd + 16);
  const out = new Map<string, Buffer>();
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(at) !== 0x02014b50) throw new Error("bad zip directory");
    const method = buf.readUInt16LE(at + 10);
    const size = buf.readUInt32LE(at + 20);
    const nameLen = buf.readUInt16LE(at + 28);
    const extra = buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32);
    const local = buf.readUInt32LE(at + 42);
    const name = buf.toString("utf8", at + 46, at + 46 + nameLen);
    const dataAt = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const raw = buf.subarray(dataAt, dataAt + size);
    out.set(name, method === 8 ? inflateRawSync(raw) : Buffer.from(raw));
    at += 46 + nameLen + extra;
  }
  return out;
}
const unxml = (t: string) => t.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");

/** One sheet of an .xlsx as rows keyed by the header row's names. */
function readSheet(path: string, sheet: string): Record<string, string>[] {
  const z = unzip(readFileSync(path));
  const text = (n: string) => z.get(n)?.toString("utf8") ?? "";
  const shared = [...text("xl/sharedStrings.xml").matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => unxml([...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join("")));
  const sheetTag = [...text("xl/workbook.xml").matchAll(/<sheet\b[^>]*>/g)].map((m) => m[0]).find((t) => t.includes(`name="${sheet}"`));
  if (!sheetTag) throw new Error(`no sheet ${sheet}`);
  const rid = /r:id="([^"]+)"/.exec(sheetTag)![1];
  const relTag = [...text("xl/_rels/workbook.xml.rels").matchAll(/<Relationship\b[^>]*>/g)].map((m) => m[0]).find((t) => t.includes(`Id="${rid}"`))!;
  const target = /Target="([^"]+)"/.exec(relTag)![1].replace(/^\//, "");
  const rows = [...text(target.startsWith("xl/") ? target : `xl/${target}`).matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)].map((r) => {
    const cells: Record<string, string> = {};
    for (const c of r[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const col = /r="([A-Z]+)/.exec(c[1])![1];
      const type = /t="([^"]+)"/.exec(c[1])?.[1];
      const body = c[2] ?? "";
      const v = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1];
      if (type === "s" && v !== undefined) cells[col] = shared[Number(v)];
      else if (type === "inlineStr") cells[col] = unxml([...body.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join(""));
      else if (v !== undefined) cells[col] = unxml(v);
    }
    return cells;
  });
  const head = rows[0] ?? {};
  return rows.slice(1).map((r) => Object.fromEntries(Object.entries(head).map(([col, name]) => [name, (r[col] ?? "").trim()])));
}

noteInput("db4", db4Path);
const db4Timing = new Map(readSheet(db4Path, "exp_timing").map((r) => [r.experiment_id, r]));

/** db4 exp_timing periods of a slice, s; an end of "inf" (or blank, for the last) is open. */
function db4Periods(slice: string): { label: string; start: number; end: number }[] {
  const r = db4Timing.get(slice) ?? fail(`${slice} has no row in db4 exp_timing`);
  const min = (v: string) => (/^inf$/i.test(v) || v === "" ? Infinity : Number(v) * 60);
  const out = [{ label: "baseline", start: min(r.baseline_start), end: min(r.baseline_end) }];
  for (let k = 1; r[`treat${k}_name`]; k++) out.push({ label: r[`treat${k}_name`], start: min(r[`treat${k}_start`]), end: min(r[`treat${k}_end`]) });
  return out;
}

interface RegionRow { label: string; idx: number; start: number; end: number; aStart: number; aEnd: number }
function regionsBySlice(path: string): Map<string, RegionRow[]> {
  const m = new Map<string, RegionRow[]>();
  for (const r of readTable(path, ",")) {
    const row = { label: r.label, idx: Number(r.region_idx), start: Number(r.start_sec), end: Number(r.end_sec), aStart: Number(r.analysis_start_sec), aEnd: Number(r.analysis_end_sec) };
    if (!m.has(r.slice_id)) m.set(r.slice_id, []);
    m.get(r.slice_id)!.push(row);
  }
  for (const rows of m.values()) rows.sort((a, b) => a.idx - b.idx);
  return m;
}
const CLOSE = 1e-6;

/** A slice's periods from db4, closed at the imaging end the export gives; and how they differ from the export's. */
function slicePeriodsFor(slice: string, rows: RegionRow[]): { periods: Period[]; differs: string } {
  const imagingEnd = rows[rows.length - 1].end;
  // A period db4 starts at or after the imaging end has no length on the imaging clock; interface2's export leaves it
  // out (20260702_338's second TTX, from 52 min, when the imaging ends at 52 min), and so does this.
  const all = db4Periods(slice);
  const kept = all.filter((p) => p.start < imagingEnd - CLOSE);
  for (const p of all.slice(kept.length)) notes.push(`${slice}: db4 period "${p.label}" from ${fmtS(p.start)} s starts at or after the imaging end (${fmtS(imagingEnd)} s); left out, as in interface2's export`);
  const periods = closePeriods(kept.map((p, i) => (i === kept.length - 1 && p.end > imagingEnd ? { ...p, end: imagingEnd } : p)), imagingEnd);
  const same = periods.length === rows.length && periods.every((p, i) => Math.abs(p.start - rows[i].start) < CLOSE && Math.abs(p.end - rows[i].end) < CLOSE);
  const show = (ps: { start: number; end: number }[]) => ps.map((p) => `${fmtS(p.start)}-${fmtS(p.end)}`).join(", ");
  return { periods, differs: same ? "" : `db4 periods ${show(periods)} s differ from the export's ${show(rows)} s` };
}
const fmtS = (x: number) => String(Math.round(x * 1000) / 1000);
const changedSlices: { slice: string; differs: string }[] = [];
const notes: string[] = [];

/** One window of one slice to score. */
interface Target {
  cohort: string;
  slice: string;
  window: string;
  pair: string;
  role: string;
  periodLabel: string;
  periodStart: number;
  periodEnd: number;
  start: number;
  end: number;
  flags: string[];
}
const targets: Target[] = [];
/** Every period of each slice, high K+ included: the last AP may fall in any of them. */
const slicePeriods = new Map<string, { cohort: string; periods: Period[] }>();
const rosters: { cohort: string; slices: string[] }[] = [];
const armOf = (label: string) => (/senk/i.test(label) ? "senktide" : /ttx/i.test(label) ? "TTX" : label);

if (senkTtxPath) {
  noteInput("senk-ttx regions", senkTtxPath);
  const regions = regionsBySlice(senkTtxPath);
  for (const [slice, rows] of regions) {
    const { periods, differs } = slicePeriodsFor(slice, rows);
    const w = regionWindows(periods);
    if (differs) changedSlices.push({ slice, differs });
    else {
      rows.forEach((r, i) => {
        if (Math.abs(w[i].start - r.aStart) > CLOSE || Math.abs(w[i].end - r.aEnd) > CLOSE) {
          fail(`${slice} ${r.label}: cerebro's window ${w[i].start}-${w[i].end} s differs from interface2's ${r.aStart}-${r.aEnd} s`);
        }
      });
    }
    const cohort = `treat1 ${armOf(periods[1]?.label ?? "?")}`;
    slicePeriods.set(slice, { cohort, periods });
    for (const x of w.slice(0, 2)) {
      targets.push({
        cohort, slice, window: x.periodIndex === 0 ? "baseline" : "treat1", pair: "", role: "", periodLabel: x.label,
        periodStart: x.periodStart, periodEnd: x.periodEnd, start: x.start, end: x.end,
        flags: [...(x.meetsFloor === false ? ["below 15 min floor"] : []), ...(x.tooShort ? ["too short"] : []), ...(differs ? [differs] : [])],
      });
    }
    // The 5-min windows as well (Tony, 2026-12-04: "the last 5 of baseline vs first 5 of treat1 (after sol delay 2min)";
    // "interface2 has a 'short' window which was used in the published work"). interface2's short_window_5 (aCa5z run
    // mode: baseline_window_max 5, treatment_window 5, solution_delay 2, all through if2_region_windows) gives the same
    // two windows as pairs5 pair 1, so they are computed here with pairWindows and named base_last5 and t1_first5.
    // Checked on 2026-12-04: the durations of every window of the 29 senktide slices agree with the published
    // export (lme-data/04-data/2026-05-23/short_window_5_ROI, FAST), which gives durations, not bounds.
    const p = pairWindows(periods);
    for (const x of p.windows.filter((v) => v.pair === 1)) {
      targets.push({
        cohort, slice, window: x.name, pair: "1", role: x.role, periodLabel: x.label, periodStart: x.periodStart,
        periodEnd: x.periodEnd, start: x.start, end: x.end, flags: [...(x.tooShort ? ["too short"] : []), ...(differs ? [differs] : [])],
      });
    }
  }
  for (const arm of ["treat1 senktide", "treat1 TTX"]) {
    rosters.push({ cohort: arm, slices: [...new Set(targets.filter((t) => t.cohort === arm).map((t) => t.slice))] });
  }
}

for (const spec of apvSpecs) {
  const m = /^([^=]+)=([^,]+),(.+)$/.exec(spec) ?? fail(`--apv ${spec}: expected NAME=REGIONS.csv,PAIRS5.csv`);
  const [, name, regionsPath, pairsPath] = m;
  noteInput(`apv ${name} regions`, regionsPath);
  noteInput(`apv ${name} pairs5`, pairsPath);
  const cohort = `APV+CNQX then GZ ${name}`;
  const regions = regionsBySlice(regionsPath);
  const shipped = readTable(pairsPath, ",");
  const slices = [...new Set(shipped.map((r) => r.slice_id))];
  for (const slice of slices) {
    const rows = regions.get(slice) ?? fail(`${slice} is in ${basename(pairsPath)} but not in ${basename(regionsPath)}`);
    const { periods, differs } = slicePeriodsFor(slice, rows);
    if (differs) changedSlices.push({ slice, differs });
    slicePeriods.set(slice, { cohort, periods });
    const p = pairWindows(periods);
    for (const w of p.windows) {
      const s = shipped.find((r) => r.slice_id === slice && r.window_id === w.name);
      if (!differs && (!s || Math.abs(Number(s.win_start_sec) - w.start) > CLOSE || Math.abs(Number(s.win_end_sec) - w.end) > CLOSE)) {
        fail(`${slice} ${w.name}: cerebro's window ${w.start}-${w.end} s differs from interface2's ${s ? `${s.win_start_sec}-${s.win_end_sec} s` : "(none)"}`);
      }
      targets.push({
        cohort, slice, window: w.name, pair: String(w.pair), role: w.role, periodLabel: w.label, periodStart: w.periodStart,
        periodEnd: w.periodEnd, start: w.start, end: w.end, flags: [...(w.tooShort ? ["too short"] : []), ...(p.overlap ? ["overlap"] : []), ...(differs ? [differs] : [])],
      });
    }
  }
  rosters.push({ cohort, slices });
}

// ---------------------------------------------------------------------------
// Spike files: the highest revision in the folder is current (docs/spike-file.md).

const spikeNames = readdirSync(spikesDir).filter((f) => f.endsWith(".spikes.json"));
function currentSpikeFile(cell: string): string | undefined {
  const re = new RegExp(`^${cell.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\.r(\\d+)\\.spikes\\.json$`);
  let best: [number, string] | undefined;
  for (const f of spikeNames) {
    const m = re.exec(f);
    if (m && (!best || Number(m[1]) > best[0])) best = [Number(m[1]), f];
  }
  return best?.[1];
}

interface CellData {
  slice: string;
  cell: string;
  spikeFile: string;
  db4Group: string;
  reviewed: boolean | null;
  times: Float64Array;
  duration: number;
  gapStarts: number[];
  gapEnds: number[];
}
const cellData = new Map<string, CellData>();
const missing = new Map<string, string>();
for (const slice of new Set(targets.map((t) => t.slice))) {
  const f = focus.get(slice);
  const cell = f?.cell;
  const file = cell ? currentSpikeFile(cell) : undefined;
  if (!cell || !file) {
    const ne = noEphys.get(slice);
    missing.set(slice, ne ? `${ne.reason} (${ne.decided}: "${ne.tony_said}")` : f ? `no spike file (focus.tsv: ${f.state})` : "not in focus.tsv");
    continue;
  }
  if (f.spike_file && f.spike_file !== file) notes.push(`${slice}: focus.tsv names ${f.spike_file}; the folder's current revision is ${file}, which is used`);
  const sf = await parseSpikeFile(readFileSync(join(spikesDir, file), "utf8"));
  if (sf.duration_s === null) {
    missing.set(slice, `${file} states no recording duration, so windows cannot be measured against it`);
    continue;
  }
  cellData.set(slice, {
    slice, cell, spikeFile: file, db4Group: f.group ?? "", reviewed: sf.review?.reviewed ?? null,
    times: Float64Array.from(sf.times), duration: sf.duration_s,
    gapStarts: sf.gaps.map((g) => g.start_s), gapEnds: sf.gaps.map((g) => g.end_s),
  });
}

// ---------------------------------------------------------------------------
// Analysis

/** Time recorded inside [a, b): the loose-patch recording runs from 0 to its duration, less its gaps. */
function recordedIn(c: CellData, a: number, b: number): number {
  let t = Math.max(0, Math.min(b, c.duration) - Math.max(a, 0));
  for (let i = 0; i < c.gapStarts.length; i++) t -= Math.max(0, Math.min(b, c.gapEnds[i]) - Math.max(a, c.gapStarts[i]));
  return t;
}

const vbw = new Map<string, ReturnType<typeof variableBurstWindow>>();
for (const c of cellData.values()) {
  vbw.set(c.slice, variableBurstWindow(c.times, WINDOWS, { duration: c.duration, gapStarts: c.gapStarts, gapEnds: c.gapEnds }, DEFAULT_INTERVAL_PRECISION));
}

// Loose patch: each window is cut to the cell's first-AP-to-last-AP span (Tony, 2026-12-03; timingWindows.ts).
interface Scored {
  t: Target; c: CellData | undefined; cut: SpanWindow | null; cutS: number; recordedS: number; events: number;
  analysis: RegionBurstAnalysis | null; status: string;
}
const scored: Scored[] = targets.map((t) => {
  const c = cellData.get(t.slice);
  if (!c) return { t, c, cut: null, cutS: NaN, recordedS: NaN, events: NaN, analysis: null, status: `not analysed: ${missing.get(t.slice)}` };
  const cut = cutToApSpan(t.start, t.end, apSpan(c.times));
  if (cut.status !== "measurable") return { t, c, cut, cutS: NaN, recordedS: NaN, events: NaN, analysis: null, status: `not measurable: ${cut.status}` };
  const cutS = cut.end - cut.start;
  const recordedS = recordedIn(c, cut.start, cut.end);
  const events = c.times.filter((x) => x >= cut.start && x < cut.countEnd).length;
  const rateDuration = rateOver === "window" ? cutS : recordedS;
  if (!(rateDuration > 0)) return { t, c, cut, cutS, recordedS, events, analysis: null, status: "not measurable: no recorded time in the window" };
  const analysis = analyzeRegion(vbw.get(t.slice)!, { start: cut.start, end: cut.countEnd, rateDuration });
  return { t, c, cut, cutS, recordedS, events, analysis, status: "measured" };
});

// ---------------------------------------------------------------------------
// Output

const tv = toolVersion();
const created = new Date().toISOString();
const ver = [tv.version ?? "", tv.versionDate ?? "", tv.born ?? ""];
const VER_HEAD = ["cerebro_version", "cerebro_version_date", "cerebro_born"];
const fmt = (x: number | null | undefined) => (x === null || x === undefined || Number.isNaN(x) ? "" : String(x));
const q = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
function writeCsv(name: string, head: string[], rows: (string | number)[][]) {
  const lines = [[...head, ...VER_HEAD].join(","), ...rows.map((r) => [...r.map((v) => (typeof v === "number" ? fmt(v) : q(v))), ...ver].join(","))];
  writeFileSync(join(outDir, name), lines.join("\n") + "\n");
  written.push(name);
}
const written: string[] = [];
mkdirSync(outDir, { recursive: true });

const idCols = (s: Scored) => [s.t.cohort, s.t.slice, s.c?.cell ?? "", s.c?.db4Group ?? focus.get(s.t.slice)?.group ?? "", s.t.window];
const ID_HEAD = ["cohort", "slice", "cell", "db4_group", "window"];

writeCsv("windows.csv",
  [...ID_HEAD, "pair", "role", "period_label", "period_start_s", "period_end_s", "window_start_s", "window_end_s",
    "span_start_s", "span_end_s", "span_s", "recorded_s", "events", "rate_hz", "spike_file", "reviewed", "status", "flags"],
  scored.map((s) => [...idCols(s), s.t.pair, s.t.role, s.t.periodLabel, s.t.periodStart, s.t.periodEnd, s.t.start, s.t.end,
    s.cut?.start ?? NaN, s.cut?.end ?? NaN, s.cutS, s.recordedS, s.events,
    s.analysis ? s.events / (rateOver === "window" ? s.cutS : s.recordedS) : NaN,
    s.c?.spikeFile ?? "", s.c ? String(s.c.reviewed) : "", s.status,
    [...s.t.flags,
      ...(s.analysis && s.cutS < s.t.end - s.t.start - CLOSE ? [`cut to the AP span: ${fmt(s.cutS)} of ${fmt(s.t.end - s.t.start)} s`] : []),
      ...(s.analysis && s.cutS < 240 ? ["under 4 min after the cut"] : []),
      ...(s.analysis && s.recordedS < s.cutS - CLOSE ? [`recorded ${fmt(s.recordedS)} of ${fmt(s.cutS)} s`] : [])].join("; ")]));

// Per slice: the AP span, and whether high K+ exists and has APs (an AP there is what shows the cell was still
// recorded through the treatments before it).
const sliceRows: (string | number)[][] = [];
for (const [slice, { cohort, periods }] of slicePeriods) {
  const c = cellData.get(slice);
  const hik = periods.filter((p, i) => i > 0 && isHighK(p.label));
  const span = c ? apSpan(c.times) : null;
  const periodAt = (x: number) => periods.find((p, i) => x >= p.start && (x < p.end || i === periods.length - 1))?.label ?? "after the last period";
  const hikAps = c ? hik.reduce((n, p) => n + c.times.filter((x) => x >= p.start && x < p.end).length, 0) : NaN;
  sliceRows.push([cohort, slice, c?.cell ?? "", c ? c.times.length : NaN, span?.first ?? NaN, span ? periodAt(span.first) : "",
    span?.last ?? NaN, span ? periodAt(span.last) : "", c?.duration ?? NaN, periods[periods.length - 1].end,
    hik.length > 0 ? "yes" : "no", hik.map((p) => `${p.label} ${fmt(p.start)}-${fmt(p.end)}`).join("; "), hikAps,
    c ? "" : `not analysed: ${missing.get(slice)}`]);
}
writeCsv("slices.csv",
  ["cohort", "slice", "cell", "events", "first_ap_s", "first_ap_period", "last_ap_s", "last_ap_period", "loose_patch_end_s",
    "imaging_end_s", "hik_present", "hik_periods", "hik_aps", "status"],
  sliceRows);

const PARAMS = Object.keys(BURST_PARAMETERS) as BurstParameter[];
writeCsv("cells_by_burst_window.csv", [...ID_HEAD, "burst_window_s", ...PARAMS],
  scored.flatMap((s) => (s.analysis ? s.analysis.summaries.map((u) => [...idCols(s), u.burstWindow, ...PARAMS.map((p) => u[BURST_PARAMETERS[p]])]) : [])));

writeCsv("cells_max_burst_window.csv", [...ID_HEAD, "max_burst_window_s", "max_bursts"],
  scored.filter((s) => s.analysis).map((s) => {
    const a = s.analysis!;
    return [...idCols(s), a.maxBurstWindow, Math.max(...a.summaries.map((u) => u.bursts))];
  }));

// The group analyses: a group is a cohort, a region is one window name.
const groupRows: (string | number)[][] = [];
const curveRows: (string | number)[][] = [];
const byWindow = new Map<string, CellRegionAnalysis[]>();
for (const s of scored) {
  const key = `${s.t.cohort}|${s.t.window}`;
  if (!byWindow.has(key)) byWindow.set(key, []);
  byWindow.get(key)!.push({ cell: s.c?.cell ?? s.t.slice, group: s.t.cohort, windows: WINDOWS, analysis: s.analysis });
}
for (const [key, cells] of byWindow) {
  const [cohort, window] = key.split("|");
  for (const g of groupMaxBurstWindow(cells, WINDOWS)) {
    groupRows.push([cohort, window, cells.length, g.cells.length, g.cellMaxBurstWindows.filter((x) => !Number.isNaN(x)).length,
      g.meanOfCellMaxBurstWindows, g.maxBurstWindowOfMeanFrequency, String(g.anyBursts)]);
    g.meanBurstFrequency.forEach((bf, k) => curveRows.push([cohort, window, WINDOWS[k], bf]));
  }
}
writeCsv("groups_max_burst_window.csv",
  ["cohort", "window", "cells_on_roster", "cells_analysed", "cells_with_bursts", "mean_of_cell_max_burst_window_s", "max_burst_window_of_mean_bf_s", "any_bursts"],
  groupRows);
writeCsv("groups_mean_burst_frequency.csv", ["cohort", "window", "burst_window_s", "mean_bf"], curveRows);

if (selectedBw !== undefined) {
  const atRows: (string | number)[][] = [];
  for (const [key, cells] of byWindow) {
    const [cohort, window] = key.split("|");
    for (const r of cellsAtBurstWindow(cells, WINDOWS, selectedBw)) {
      atRows.push([cohort, r.cell, window, selectedBw, ...PARAMS.map((p) => (r.summary ? r.summary[BURST_PARAMETERS[p]] : NaN))]);
    }
  }
  writeCsv("cells_at_selected_burst_window.csv", ["cohort", "cell", "window", "burst_window_s", ...PARAMS], atRows);
  for (const cohort of new Set(targets.map((t) => t.cohort))) {
    const regions = new Map([...byWindow].filter(([k]) => k.startsWith(`${cohort}|`)).map(([k, v]) => [k.split("|")[1], v]));
    const rows: (string | number)[][] = [];
    for (const p of PARAMS) {
      const t = regionsTable(regions, WINDOWS, selectedBw, p);
      t.regions.forEach((r, i) => rows.push([cohort, p, r, selectedBw!, ...t.values[i]]));
      if (p === PARAMS[PARAMS.length - 1]) {
        writeCsv(`regions_${cohort.replace(/[^A-Za-z0-9]+/g, "_")}.csv`, ["cohort", "parameter", "window", "burst_window_s", ...t.cells.map((c) => c.cell)], rows);
      }
    }
  }
}

const run = {
  tool: TOOL, ...tv, created,
  settings: {
    burstWindows: { min: bwMin, step: bwStep, count: bwCount }, rateOver, intervalPrecision: DEFAULT_INTERVAL_PRECISION,
    selectedBurstWindow: selectedBw ?? null,
    apSpan: "each window cut to the cell's first AP .. last AP over the whole recording; outside: not measurable; inside with no AP: 0 Hz (Tony, 2026-12-03)",
    timing: "interface2 if2_region_windows (long_window_20: baseline and treat1) and short_window_5 (base_last5, t1_first5; the windows of if2_pair_windows pair 1) for senktide/TTX; if2_pair_windows (pairs5, both pairs) for APV+CNQX then GZ; b3b60dc7",
  },
  inputs,
  rosters: rosters.map((r) => ({
    cohort: r.cohort, slices: r.slices.length, analysed: r.slices.filter((s) => cellData.has(s)).length,
    notAnalysed: r.slices.filter((s) => !cellData.has(s)).map((s) => ({ slice: s, why: missing.get(s) })),
  })),
  periodsChangedSinceExport: changedSlices,
  notes,
  files: written,
};
writeFileSync(join(outDir, "run.json"), JSON.stringify(run, null, 2) + "\n");
for (const r of run.rosters) console.error(`${r.cohort}: ${r.slices} on the roster, ${r.analysed} analysed${r.notAnalysed.length ? `; not: ${r.notAnalysed.map((x) => x.slice).join(", ")}` : ""}`);
for (const c of changedSlices) console.error(`${c.slice}: ${c.differs}; db4 used`);
for (const n of notes) console.error(`note: ${n}`);
console.error(`wrote ${[...written, "run.json"].map((f) => join(outDir, f)).join(", ")}`);

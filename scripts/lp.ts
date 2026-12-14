// The loose-patch pipeline: PatchMaster files in, one stream of event times per cell out.
//
//   node scripts/lp.ts FILE.dat [FILE.dat ...] --list
//   node scripts/lp.ts FILE.dat [FILE.dat ...] --preset presets/lp3.ibt -o out.csv
//
// For each file: choose the series (by label, or by number), detect events in
// each with the given settings, then smart-concatenate them so every event time
// counts from the start of the cell's first series. This is the Collector, the
// detector and smart conc run end to end, with no review step: nothing here
// accepts or rejects an event by eye.
//
// Options
//   --list                 show each file's series, labels, times and gaps, then stop
//   --preset FILE          detection settings (required to detect): one of the lab's .ibt files,
//                          or a settings file saved by --save-settings
//   --save-settings FILE   save the settings used (preset plus --set) as a named, readable file
//   --tuned-at KHZ         with --save-settings: the sampling rate these settings are for
//   --set key=value        override one setting; repeatable
//   --label "LP 60min"     take the series with this label. Needed when a file
//                          holds more than one label and --series is not given.
//   --series 1,2,5         take these series. With several files: STEM:1,2,5 (repeatable)
//   --split-before 4       series 4 starts a second cell. With several files: STEM:4 (repeatable)
//   --gap-flag 600         warn when the gap before a series exceeds this many seconds
//   --trace 1              which trace of each sweep
//   -o out.csv             event times: one column per cell, in the lab's format
//                          (names in single quotes, CR line ends). A sidecar
//                          out.json records the settings and what was done.
//   --spikes DIR           write one exchange file per cell, <cell>.r<N>.spikes.json (docs/spike-file.md):
//                          full-precision times, a hash, and what t = 0 is. Never overwrites: a
//                          cell exported again gets the next revision number.
//   --pairing TABLE.tsv    with --spikes: the imaging pairing table (scripts/pair-imaging.ts). Where it
//                          names one of the cell's series, the file's timeZero says which imaging
//                          recording started with it and how far that is from t = 0.
//   --events FILE.csv      also write every event's measurements, one row each
//   --digits 10            significant digits for the times in out.csv
//
// A file is one cell unless told otherwise. A long gap between series can mean
// a second cell; the program warns and leaves the decision to you (--split-before).

import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { toolVersion, versionLine } from "./toolVersion.ts";
import { detectEvents, summarizeDecisions, DECISIONS, type DetectParams, type DetectResult } from "../src/core/detect.ts";
import { igorWaveName, openHeka, readTraceAsIgorWave, acquisitionClock, type HekaFile, type HekaGroup, type HekaSeries, type HekaSweep, type HekaTrace } from "../src/core/heka.ts";
import { imagingFor, parsePairingTable, type PairingRow } from "../src/core/pairing.ts";
import { PARAM_KEYS, diffParams, parseSettings, sampleRateNote, serializeSettings, settingsFromIbt, validateParams, type DetectionSettings } from "../src/core/settings.ts";
import { smartConc, type SmartConcResult } from "../src/core/smartConc.ts";
import { buildSpikeFile, nextRevision, parseSpikeFile, serializeSpikeFile, spikeFileName } from "../src/core/spikeFile.ts";
import { fileSource } from "../src/node/fileSource.ts";

function fail(msg: string): never {
  console.error(`lp: ${msg}`);
  process.exit(2);
}

// ---------------------------------------------------------------------------
// Arguments

const args = process.argv.slice(2);
if (args.includes("--version")) {
  console.log(versionLine(toolVersion(), "cerebro scripts/lp.ts"));
  process.exit(0);
}
const paths: string[] = [];
let list = false;
let presetPath: string | undefined;
let out: string | undefined;
let eventsOut: string | undefined;
let spikesDir: string | undefined;
let pairingPath: string | undefined;
let saveSettings: string | undefined;
let tunedAtKHz: number | undefined;
let label: string | undefined;
let traceIndex = 1;
let gapFlag = 600;
let digits = 10;
const overrides: Partial<Record<keyof DetectParams, number>> = {};
const seriesArgs: string[] = [];
const splitArgs: string[] = [];
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  const next = () => args[++i] ?? fail(`${a} needs a value`);
  if (a === "--list") list = true;
  else if (a === "--preset") presetPath = next();
  else if (a === "--label") label = next();
  else if (a === "--series") seriesArgs.push(next());
  else if (a === "--split-before") splitArgs.push(next());
  else if (a === "--gap-flag") gapFlag = Number(next());
  else if (a === "--trace") traceIndex = Number(next());
  else if (a === "--digits") digits = Number(next());
  else if (a === "-o") out = next();
  else if (a === "--events") eventsOut = next();
  else if (a === "--spikes") spikesDir = next();
  else if (a === "--pairing") pairingPath = next();
  else if (a === "--save-settings") saveSettings = next();
  else if (a === "--tuned-at") tunedAtKHz = Number(next());
  else if (a === "--set") {
    const [k, val] = next().split("=");
    if (!PARAM_KEYS.includes(k as keyof DetectParams)) fail(`--set: unknown setting "${k}". Settings: ${PARAM_KEYS.join(", ")}`);
    if (val === undefined || Number.isNaN(Number(val))) fail(`--set ${k}: "${val}" is not a number`);
    overrides[k as keyof DetectParams] = Number(val);
  } else if (a.startsWith("-")) fail(`unknown option ${a}`);
  else paths.push(a);
}
if (paths.length === 0) fail("no .dat file given. See the top of scripts/lp.ts for usage.");
if (!(gapFlag > 0)) fail("--gap-flag must be a positive number of seconds");
if (!(digits >= 1 && digits <= 17)) fail("--digits must be between 1 and 17");

const stems = paths.map((p) => basename(p).replace(/\.dat$/i, ""));
if (new Set(stems).size !== stems.length) fail("two files have the same name; their cells could not be told apart");

/** "STEM:1,2" or, with a single file, "1,2" -> numbers per file stem. */
function perStem(values: string[], option: string): Map<string, number[]> {
  const m = new Map<string, number[]>();
  for (const v of values) {
    const colon = v.lastIndexOf(":");
    let stem: string;
    let nums: string;
    if (colon >= 0) [stem, nums] = [v.slice(0, colon), v.slice(colon + 1)];
    else if (stems.length === 1) [stem, nums] = [stems[0], v];
    else fail(`${option} ${v}: with several files, say which one, e.g. ${option} ${stems[0]}:${v}`);
    if (!stems.includes(stem)) fail(`${option} ${v}: no file named ${stem}.dat was given`);
    const parsed = nums.split(",").map(Number);
    if (parsed.some((n) => !Number.isInteger(n) || n < 1)) fail(`${option} ${v}: series numbers must be whole numbers from 1`);
    m.set(stem, [...(m.get(stem) ?? []), ...parsed]);
  }
  return m;
}
const seriesPick = perStem(seriesArgs, "--series");
const splitBefore = perStem(splitArgs, "--split-before");

// ---------------------------------------------------------------------------
// One recorded sweep of one series: what Igor holds as a wave

interface Unit {
  wave: string;
  group: HekaGroup;
  series: HekaSeries;
  sweep: HekaSweep;
  trace: HekaTrace;
  start: number;
  duration: number;
}

function unitsOf(file: HekaFile, stem: string): Unit[] {
  const units: Unit[] = [];
  for (const g of file.groups)
    for (const s of g.series)
      for (const sw of s.sweeps) {
        const t = sw.traces.find((tr) => tr.index === traceIndex);
        if (!t) continue;
        units.push({
          wave: igorWaveName(stem, g, s, sw, t), group: g, series: s, sweep: sw, trace: t,
          start: sw.time, duration: t.dataPoints * t.xInterval,
        });
      }
  return units;
}

const hms = (seconds: number) => {
  const s = Math.round(seconds);
  return s >= 3600 ? `${Math.floor(s / 3600)}h${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}m` : s >= 60 ? `${Math.floor(s / 60)}m${String(s % 60).padStart(2, "0")}s` : `${s}s`;
};

function printListing(stem: string, file: HekaFile, units: Unit[]) {
  console.log(`${stem}.dat  (PatchMaster ${file.version})`);
  if (file.groups.length > 1) console.log(`  ${file.groups.length} groups: series numbers repeat across groups, so --series cannot tell them apart`);
  const labels = new Map<string, number>();
  units.forEach((u, i) => {
    labels.set(u.series.label, (labels.get(u.series.label) ?? 0) + 1);
    const gap = i === 0 ? null : u.start - (units[i - 1].start + units[i - 1].duration);
    const gapText = gap === null ? "" : `  gap ${hms(gap)}${gap > gapFlag ? "  <-- long gap: a second cell?" : ""}`;
    console.log(
      `  ${u.wave.slice(stem.length).padEnd(12)} "${u.series.label}"  ${acquisitionClock(u.start).replace("T", " ").slice(0, 19)}  ` +
        `${hms(u.duration).padStart(7)}  ${(1 / u.trace.xInterval / 1000).toFixed(0)} kHz  ${u.trace.label} [${u.trace.yUnit}]${gapText}`,
    );
  });
  console.log(`  labels: ${[...labels].map(([l, n]) => `"${l}" x${n}`).join(", ")}`);
}

// ---------------------------------------------------------------------------
// Settings

let params: DetectParams | undefined;
let preset: DetectionSettings | undefined;
const rateNotes = new Set<string>();
if (!list) {
  if (!presetPath) fail("--preset is required: the settings decide the result, so there is no silent default. (--list needs none.)");
  if (!out && !spikesDir) fail("say where the result goes: -o out.csv, --spikes DIR, or both");
  try {
    preset = /\.ibt$/i.test(presetPath)
      ? settingsFromIbt(basename(presetPath), new Uint8Array(readFileSync(presetPath)))
      : parseSettings(readFileSync(presetPath, "utf8"));
  } catch (e) {
    fail(`${presetPath}: ${e instanceof Error ? e.message : e}`);
  }
  params = { ...preset.params, ...overrides } as DetectParams;
  const wrong = validateParams(params);
  if (wrong.length) fail(`these settings cannot be used: ${wrong.join("; ")}`);
  const changed = diffParams(preset.params, params);
  console.error(`settings: "${preset.name}"${changed.length ? ", with " + changed.map((c) => `${c.key} ${c.from} -> ${c.to}`).join(", ") : ", unchanged"}`);
  if (tunedAtKHz !== undefined && !(tunedAtKHz > 0)) fail("--tuned-at needs a sampling rate in kHz, e.g. --tuned-at 20");
  if (saveSettings) {
    const saved: DetectionSettings = {
      ...preset,
      name: basename(saveSettings).replace(/\.json$/i, ""),
      tunedSampleInterval_s: tunedAtKHz !== undefined ? 1 / (tunedAtKHz * 1000) : preset.tunedSampleInterval_s,
      params,
      origin: { kind: "cerebro", basedOn: preset.name },
    };
    writeFileSync(saveSettings, serializeSettings(saved), { flag: "wx" });
    console.error(`saved settings to ${saveSettings}`);
  }
}

// ---------------------------------------------------------------------------
// Run

// version, its date, the repo's born-on date and the commit; all null outside a git checkout
const tv = toolVersion();
const commit = tv.commit;
const versionFields = { version: tv.version, versionDate: tv.versionDate, born: tv.born };
const created = new Date().toISOString();
const spikeFilesWritten: string[] = [];
if (spikesDir && !list) mkdirSync(spikesDir, { recursive: true });
if (pairingPath && !spikesDir) fail("--pairing only does something with --spikes");
let pairing: PairingRow[] = [];
if (pairingPath) {
  try {
    pairing = parsePairingTable(readFileSync(pairingPath, "utf8"));
  } catch (e) {
    fail(`${pairingPath}: ${e instanceof Error ? e.message : e}`);
  }
}

interface SeriesReport {
  wave: string;
  series: number;
  label: string;
  startWallClock: string;
  duration_s: number;
  sampleInterval_s: number;
  offset_s: number;
  gapBefore_s: number;
  crossings: number;
  events: number;
  decisions: Record<string, number>;
}
interface CellReport {
  name: string;
  file: string;
  events: number;
  duration_s: number;
  recDuration_s: number;
  gapDuration_s: number;
  gapStarts_s: number[];
  gapEnds_s: number[];
  series: SeriesReport[];
}

const columns: { name: string; times: Float64Array }[] = [];
const cellReports: CellReport[] = [];
const warnings: string[] = [];
const warn = (msg: string) => { warnings.push(msg); console.error(`  WARNING: ${msg}`); };
const eventHeader = ["cell", "wave", "series", "label", "event", "sct_time_s", "peak_time_s", "deriv_time_s", "deriv_A_per_s", "peak_A",
  "amplitude_A", "baseline_A", "t50rise_s", "fwhm_s", "decay1090_s", "area_As", "back_interval_s", "forward_interval_s"];
const eventRows: string[] = [];

for (let f = 0; f < paths.length; f++) {
  const stem = stems[f];
  const src = await fileSource(paths[f]);
  try {
    let file: HekaFile;
    try {
      file = await openHeka(src);
    } catch (e) {
      console.error(`${stem}.dat: cannot be read (${e instanceof Error ? e.message : e}); skipped`);
      warnings.push(`${stem}.dat could not be read and was skipped`);
      continue;
    }
    const all = unitsOf(file, stem);
    if (list) {
      printListing(stem, file, all);
      continue;
    }

    // --- the Collector's job: which series
    let chosen: Unit[];
    const picked = seriesPick.get(stem);
    if (picked) {
      if (file.groups.length > 1) fail(`${stem}.dat has ${file.groups.length} groups; --series cannot say which group. Not supported yet.`);
      const missing = picked.filter((n) => !all.some((u) => u.series.index === n));
      if (missing.length) fail(`${stem}.dat has no series ${missing.join(", ")} with trace ${traceIndex}. Use --list.`);
      chosen = all.filter((u) => picked.includes(u.series.index));
    } else {
      const labels = [...new Set(all.map((u) => u.series.label))];
      let want = label;
      if (want === undefined) {
        if (labels.length !== 1) fail(`${stem}.dat holds ${labels.length} labels (${labels.map((l) => `"${l}"`).join(", ")}). Say which with --label, or pick with --series.`);
        want = labels[0];
      }
      chosen = all.filter((u) => u.series.label === want);
      if (chosen.length === 0) fail(`${stem}.dat has no series labelled "${want}". Its labels: ${labels.map((l) => `"${l}"`).join(", ")}`);
    }
    console.error(`${stem}.dat: ${chosen.length} of ${all.length} series, label ${[...new Set(chosen.map((u) => `"${u.series.label}"`))].join(", ")}`);

    if (new Set(chosen.map((u) => u.group.index)).size > 1) fail(`${stem}.dat: the chosen series come from more than one PatchMaster group, which is not supported yet`);

    // --- cells: one per file unless split
    const splits = splitBefore.get(stem) ?? [];
    for (const n of splits) {
      const at = chosen.findIndex((u) => u.series.index === n);
      if (at < 0) fail(`--split-before ${stem}:${n}: series ${n} is not among the chosen series`);
      if (at === 0) fail(`--split-before ${stem}:${n}: series ${n} is the first chosen series, so there is nothing before it to split from`);
    }
    const cells: Unit[][] = [];
    chosen.forEach((u, i) => {
      const newCell = i === 0 || (splits.includes(u.series.index) && chosen[i - 1].series.index !== u.series.index);
      if (newCell) cells.push([]);
      cells[cells.length - 1].push(u);
    });

    for (const cell of cells) {
      const name = cells.length === 1 ? stem : `${stem}s${cell[0].series.index}`;
      const detected: { unit: Unit; result: DetectResult }[] = [];
      for (const u of cell) {
        const result = detectEvents(await readTraceAsIgorWave(file, u.trace), params!);
        detected.push({ unit: u, result });
      }
      const conc: SmartConcResult = smartConc(
        detected.map(({ unit, result }) => ({
          name: unit.wave, start: unit.start, duration: unit.duration,
          peakTimes: result.events.map((e) => e.peakTime),
        })),
      );

      const seriesReports: SeriesReport[] = detected.map(({ unit: u, result: r }, i) => {
        const info = conc.series[i];
        const decisions = Object.fromEntries([...summarizeDecisions(r.decisions)].map(([k, n]) => [DECISIONS[k], n]));
        console.error(
          `  ${name}  ${u.wave.slice(stem.length).padEnd(12)} +${info.offset.toFixed(1).padStart(8)} s  ${hms(u.duration).padStart(7)}  ` +
            `${String(r.levels.length).padStart(7)} crossings -> ${String(r.events.length).padStart(5)} events` +
            (i > 0 ? `  (gap ${hms(info.gapBefore)})` : ""),
        );
        if (i > 0 && info.gapBefore > gapFlag) {
          warn(`${hms(info.gapBefore)} gap before series ${u.series.index} of ${stem}.dat. If that is a second cell, rerun with --split-before ${stem}:${u.series.index}`);
        }
        if (i > 0 && info.gapBefore < 0) warn(`series ${u.series.index} of ${stem}.dat starts before the previous series ends; the times will overlap`);
        if (info.nEvents !== r.events.length) warn(`${u.wave}: first peak time is exactly 0, so smart conc dropped the series' ${r.events.length} events (Igor does the same)`);
        r.events.forEach((e, k) =>
          eventRows.push([name, u.wave, u.series.index, JSON.stringify(u.series.label), k, e.peakTime + info.offset, e.peakTime, e.derivTime,
            e.deriv, e.peak, e.relPeak, e.baseline, e.t50rise, e.fwhm, e.decay1090, e.area, r.backInt[k], r.forInt[k]].join(",")),
        );
        return {
          wave: u.wave, series: u.series.index, label: u.series.label, startWallClock: acquisitionClock(u.start),
          duration_s: u.duration, sampleInterval_s: u.trace.xInterval, offset_s: info.offset, gapBefore_s: info.gapBefore,
          crossings: r.levels.length, events: r.events.length, decisions,
        };
      });
      for (const u of cell) {
        const rateNote = sampleRateNote(preset!, u.trace.xInterval);
        if (rateNote && !rateNotes.has(rateNote)) {
          rateNotes.add(rateNote);
          // not knowing the tuned rate is a fact to state; a known mismatch is a warning
          if (preset!.tunedSampleInterval_s === null) console.error(`  note: ${rateNote}`);
          else warn(rateNote);
        }
      }
      const intervals = new Set(cell.map((u) => u.trace.xInterval));
      if (intervals.size > 1) warn(`${name}: series were sampled at different rates; smoothing settings are in points, so they act differently on each`);
      if (conc.gapDuration / conc.duration > 0.01) {
        console.error(`  ${name}: gaps are ${(100 * conc.gapDuration / conc.duration).toFixed(1)}% of the ${hms(conc.duration)} total`);
      }
      console.error(`  ${name}: ${conc.times.length} events in ${hms(conc.duration)} (${hms(conc.recDuration)} recorded)`);
      columns.push({ name: `${name}_sct`, times: conc.times });

      // t = 0 is the start of the first series given for the cell, as in Igor's smart conc
      const zero = cell[0];
      console.error(`  ${name}: t = 0 is series ${zero.series.index}, ${acquisitionClock(zero.start).replace("T", " ").slice(0, 19)} on the acquisition computer`);
      if (spikesDir) {
        // series of this cell's stretch of the file that are not in the times
        const ci = cells.indexOf(cell);
        const from = ci === 0 ? 0 : all.indexOf(cells[ci - 1][cells[ci - 1].length - 1]) + 1;
        const to = ci === cells.length - 1 ? all.length : all.indexOf(cells[ci + 1][0]);
        const excluded = all.slice(from, to).filter((u) => !cell.includes(u)).map((u) => ({
          series: u.series.index, wave: u.wave, label: u.series.label,
          reason: picked ? "not among the series given with --series" : `label is "${u.series.label}", not the label chosen`,
        }));
        const imaging = imagingFor(pairing, stem, seriesReports, pairingPath ? basename(pairingPath) : "");
        for (const im of imaging) {
          console.error(`  ${name}: imaging recording ${im.recording} started with series ${im.triggeredSeries}` +
            (im.offset_s === 0 ? ", which is t = 0" : `, ${im.offset_s.toFixed(3)} s after t = 0: subtract that for the imaging clock`));
        }
        const revision = nextRevision(name, readdirSync(spikesDir));
        const spikeFile = await buildSpikeFile({
          cell: name, revision,
          source: { kind: "patchmaster", file: basename(paths[f]), bytes: statSync(paths[f]).size, version: file.version, precision: "float64", note: null },
          timeZero: {
            series: zero.series.index, wave: zero.wave, patchmasterTime: zero.start, localClock: acquisitionClock(zero.start),
            chosenBy: "command line: the first series given for this cell",
            ...(imaging.length ? { imaging } : {}),
          },
          times: conc.times, duration_s: conc.duration, recorded_s: conc.recDuration,
          gaps: conc.gapStarts.map((g, i) => ({ start_s: g, end_s: conc.gapEnds[i] })),
          series: seriesReports.map((r) => ({
            series: r.series, wave: r.wave, label: r.label, offset_s: r.offset_s, duration_s: r.duration_s,
            sampleInterval_s: r.sampleInterval_s, events: conc.series[seriesReports.indexOf(r)].nEvents,
          })),
          excluded,
          detection: { preset: preset!.name, overrides, settings: params! },
          review: { reviewed: false, by: null, at: null, rejected: 0, added: 0 },
          provenance: { tool: "cerebro scripts/lp.ts", commit, ...versionFields, created },
        });
        const target = join(spikesDir, spikeFileName(name, revision));
        if (existsSync(target)) fail(`${target} already exists; refusing to overwrite`);
        const text = serializeSpikeFile(spikeFile);
        await parseSpikeFile(text); // what was written must read back intact
        writeFileSync(target, text, { flag: "wx" });
        spikeFilesWritten.push(target);
      }
      cellReports.push({
        name, file: basename(paths[f]), events: conc.times.length, duration_s: conc.duration, recDuration_s: conc.recDuration,
        gapDuration_s: conc.gapDuration, gapStarts_s: conc.gapStarts, gapEnds_s: conc.gapEnds, series: seriesReports,
      });
    }
  } finally {
    await src.close();
  }
}

if (list) process.exit(0);
if (columns.length === 0) fail("nothing was detected: no file could be read");

// ---------------------------------------------------------------------------
// Output. The lab's files, as Igor saved them: names in single quotes, columns
// of unequal length padded with empty fields, CR line ends.

if (out) {
  const fmt = (x: number) => String(Number(x.toPrecision(digits)));
  const rows = Math.max(...columns.map((c) => c.times.length));
  const lines = [columns.map((c) => `'${c.name}'`).join(",")];
  for (let r = 0; r < rows; r++) lines.push(columns.map((c) => (r < c.times.length ? fmt(c.times[r]) : "")).join(","));
  writeFileSync(out!, lines.join("\r") + "\r");

  const sidecar = out!.replace(/\.csv$/i, "") + ".json";
  writeFileSync(
    sidecar,
    JSON.stringify(
      {
        tool: "cerebro scripts/lp.ts",
        commit,
        ...versionFields,
        reviewed: false,
        note: "Detected automatically. No event was accepted, rejected or added by eye.",
        preset: basename(presetPath!),
        overrides,
        settings: params,
        trace: traceIndex,
        gapFlag_s: gapFlag,
        warnings,
        cells: cellReports,
      },
      null,
      2,
    ) + "\n",
  );
}
if (eventsOut) writeFileSync(eventsOut, [eventHeader.join(","), ...eventRows].join("\n") + "\n");

const written = [out, out ? out.replace(/\.csv$/i, "") + ".json" : undefined, eventsOut, ...spikeFilesWritten].filter(Boolean);
console.error(`wrote ${written.join(", ")}`);
if (warnings.length) console.error(`${warnings.length} warning${warnings.length === 1 ? "" : "s"} above; they are also in the sidecar`);

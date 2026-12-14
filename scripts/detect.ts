// Detect events (PSCs, loose-patch action currents) in a PatchMaster file.
//
//   node scripts/detect.ts FILE.dat --preset presets/lp2.ibt [--series 8,9] [-o events.csv]
//   node scripts/detect.ts FILE.dat --preset lp2.ibt --set peakThreshold_pA=25
//
// One CSV row per event, every series together, with the settings in `#`
// header lines. The decision summary for each series goes to stderr.

import { readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { detectEvents, summarizeDecisions, DECISIONS, type DetectParams } from "../src/core/detect.ts";
import { igorWaveName, openHeka, readTraceAsIgorWave } from "../src/core/heka.ts";
import { parseIbt } from "../src/core/presets.ts";
import { pickParams } from "../src/core/settings.ts";
import { fileSource } from "../src/node/fileSource.ts";

function usage(msg?: string): never {
  if (msg) console.error(msg);
  console.error("usage: node scripts/detect.ts FILE.dat --preset FILE.ibt [--series 1,2] [--trace 1] [--set key=value]... [-o out.csv]");
  process.exit(2);
}

const args = process.argv.slice(2);
let path: string | undefined, presetPath: string | undefined, out: string | undefined;
let seriesFilter: Set<number> | null = null;
let traceIndex = 1;
const overrides: Record<string, number> = {};
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === "--preset") presetPath = args[++i];
  else if (a === "--series") seriesFilter = new Set(args[++i].split(",").map(Number));
  else if (a === "--trace") traceIndex = Number(args[++i]);
  else if (a === "-o") out = args[++i];
  else if (a === "--set") {
    const [k, val] = args[++i].split("=");
    overrides[k] = Number(val);
  } else if (a.startsWith("-")) usage(`unknown option ${a}`);
  else path = a;
}
if (!path) usage();
if (!presetPath) usage("--preset is required: the settings are the model, so there is no silent default");

const params: DetectParams = { ...pickParams(parseIbt(new Uint8Array(readFileSync(presetPath)))), ...overrides };
const stem = basename(path).replace(/\.dat$/i, "");
const src = await fileSource(path);
const file = await openHeka(src);

const header = ["wave", "series", "label", "event", "deriv_time_s", "deriv_A_per_s", "peak_time_s", "peak_A", "amplitude_A", "baseline_A",
  "t50rise_s", "fwhm_s", "decay1090_s", "area_As", "back_interval_s", "forward_interval_s", "in_average"];
const rows: string[] = [];
for (const g of file.groups)
  for (const s of g.series) {
    if (seriesFilter && !seriesFilter.has(s.index)) continue;
    for (const sw of s.sweeps) {
      const t = sw.traces.find((tr) => tr.index === traceIndex);
      if (!t) continue;
      const name = igorWaveName(stem, g, s, sw, t);
      const r = detectEvents(await readTraceAsIgorWave(file, t), params);
      const summary = [...summarizeDecisions(r.decisions)].map(([k, n]) => `${DECISIONS[k]} ${n}`).join(", ");
      console.error(`${name} "${s.label}": ${r.levels.length} crossings -> ${r.events.length} events (${summary})`);
      r.events.forEach((e, i) =>
        rows.push([name, s.index, JSON.stringify(s.label), i, e.derivTime, e.deriv, e.peakTime, e.peak, e.relPeak, e.baseline,
          e.t50rise, e.fwhm, e.decay1090, e.area, r.backInt[i], r.forInt[i], r.avgList[i]].join(",")),
      );
    }
  }
await src.close();

const csv = [
  `# cerebro detect: ${basename(path)}`,
  `# preset: ${basename(presetPath)}${Object.keys(overrides).length ? ` with ${JSON.stringify(overrides)}` : ""}`,
  `# settings: ${JSON.stringify(params)}`,
  header.join(","),
  ...rows,
].join("\n") + "\n";
if (out) writeFileSync(out, csv);
else process.stdout.write(csv);

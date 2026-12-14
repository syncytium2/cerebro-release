// One landscape page per cell that Igor stored in several different versions:
// the raw trace of every series a version was built from, with each version's
// events on it in its own colour, a row of ticks per version below, and the
// port's own detection as a further row. Made to choose between versions.
//
//   node scripts/conflict-pages.ts VERSIONS.json SERIES.json OUTDIR --preset presets/lp3.ibt [--raw DIR]
//
// VERSIONS.json: a list of {cell, experiment, mtime, n, times, series: [{series, wave, start, duration}], chosen?}
//   (every stored version of each cell; made by hand from tools/pxp_sct.py's functions).
// SERIES.json:   from scripts/dat-series.ts, to find each cell's recording.
// --raw DIR:     for a cell with no recording on this machine: WAVE.f32 files (little-endian float32,
//                the sweep as the Igor experiment holds it), 20 kHz assumed from the version's series.
// --preset:      settings for the port's own detection. Required: settings decide the result.
//
// Writes OUTDIR/<cell>.pdf, OUTDIR/conflicts.pdf (all pages) and OUTDIR/<cell>.png. Needs Chrome.
// Nothing here is committed: the pages are made from the lab's recordings.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
// @ts-expect-error a plain JavaScript module with no types
import { launchBrowser } from "./launch-browser.mjs";
import { unitsOf } from "../src/core/collect.ts";
import { detectEvents } from "../src/core/detect.ts";
import { openHeka, readTraceAsIgorWave } from "../src/core/heka.ts";
import { parseSettings, settingsFromIbt } from "../src/core/settings.ts";
import { fileSource } from "../src/node/fileSource.ts";

interface VSeries { series: number; wave: string; start: number; duration: number }
interface Version { cell: string; experiment: string; mtime: number; n: number; times: number[]; series: VSeries[]; chosen?: boolean }

const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args.splice(i, 2)[1] : undefined;
};
const presetPath = flag("--preset");
const rawDir = flag("--raw");
const [versionsPath, seriesPath, outDir] = args;
if (!versionsPath || !seriesPath || !outDir || !presetPath) {
  console.error("usage: node scripts/conflict-pages.ts VERSIONS.json SERIES.json OUTDIR --preset presets/lp3.ibt [--raw DIR]");
  process.exit(2);
}
const versions = JSON.parse(readFileSync(versionsPath, "utf8")) as Version[];
const recordings = JSON.parse(readFileSync(seriesPath, "utf8")) as Record<string, { path: string }>;
const preset = /\.ibt$/i.test(presetPath) ? settingsFromIbt(basename(presetPath), new Uint8Array(readFileSync(presetPath))) : parseSettings(readFileSync(presetPath, "utf8"));
mkdirSync(outDir, { recursive: true });

// colour-blind-safe; the port's row is drawn in the page's ink
const COLORS = ["#0072B2", "#D55E00", "#009E73", "#CC79A7"];
const W = 1056, H = 816; // 11 x 8.5 in at 96 px/in
const LEFT = 64, RIGHT = 20, TOP = 104, ROW_H = 26, COLS = 3900;
const MATCH_S = 0.0005;
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
const day = (mtime: number) => new Date(mtime * 1000).toISOString().slice(0, 10);

const pages: { cell: string; svg: string }[] = [];
for (const cell of [...new Set(versions.map((v) => v.cell))].sort()) {
  // versions holding the same times are one entry, naming every experiment
  const groups: { v: Version; experiments: string[]; chosen: boolean }[] = [];
  for (const v of versions.filter((x) => x.cell === cell).sort((a, b) => a.mtime - b.mtime)) {
    const same = groups.find((g) => g.v.n === v.n && g.v.series[0].wave === v.series[0].wave && g.v.times.every((t, i) => Math.abs(t - v.times[i]) < MATCH_S));
    if (same) {
      same.experiments.push(`${v.experiment} (saved ${day(v.mtime)})`);
      same.chosen ||= !!v.chosen;
    } else groups.push({ v, experiments: [`${v.experiment} (saved ${day(v.mtime)})`], chosen: !!v.chosen });
  }

  // the series any version was built from, on one clock
  const used = new Map<string, VSeries>();
  for (const g of groups) for (const s of g.v.series) used.set(s.wave, s);
  const series = [...used.values()].sort((a, b) => a.start - b.start);
  const t0 = series[0].start;
  const tEnd = Math.max(...series.map((s) => s.start + s.duration)) - t0;

  // the traces: from the recording through the port's reader, or the sweep as the experiment holds it
  const rec = recordings[cell];
  let source: string;
  const waves = new Map<string, { y: Float32Array; x0: number; dx: number }>();
  if (rec && existsSync(rec.path)) {
    const src = await fileSource(rec.path);
    const units = unitsOf(await openHeka(src), cell);
    for (const s of series) {
      const u = units.find((x) => x.wave === s.wave);
      if (!u) throw new Error(`${cell}: ${s.wave} is not in ${rec.path}`);
      waves.set(s.wave, await readTraceAsIgorWave(await openHeka(src), u.trace));
    }
    await src.close();
    source = `${basename(rec.path)}, read by cerebro's PatchMaster reader`;
  } else if (rawDir) {
    for (const s of series) {
      const bytes = readFileSync(join(rawDir, `${s.wave}.f32`));
      const y = new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
      waves.set(s.wave, { y, x0: 0, dx: s.duration / (y.length - 1) });
    }
    source = "no .dat on this machine: sweeps as stored in the Igor experiment";
  } else throw new Error(`${cell}: no recording and no --raw folder`);

  // each version's events on the common clock, and the port's own
  const rows = groups.map((g, i) => ({
    label: g.experiments.join(" = "),
    detail: `${g.v.n} events, series ${g.v.series.map((s) => s.series).join(", ")}${g.chosen ? "  ◀ chosen" : ""}`,
    color: COLORS[i % COLORS.length],
    seriesWaves: new Set(g.v.series.map((s) => s.wave)),
    times: g.v.times.map((t) => t + g.v.series[0].start - t0),
  }));
  const portTimes: number[] = [];
  for (const s of series) for (const e of detectEvents(waves.get(s.wave)!, preset.params).events) portTimes.push(e.peakTime + s.start - t0);
  portTimes.sort((a, b) => a - b);
  rows.push({ label: `cerebro's detector, "${preset.name}" as it stands (not tuned for this cell)`, detail: `${portTimes.length} events, series ${series.map((s) => s.series).join(", ")}`, color: "#222222", seriesWaves: new Set(series.map((s) => s.wave)), times: portTimes });

  // an event is "shared" when every Igor version built from its series has it
  const igor = rows.slice(0, -1);
  const seriesAt = (t: number) => series.find((s) => t >= s.start - t0 - 1e-6 && t <= s.start - t0 + s.duration + 1e-6)?.wave;
  const has = (times: number[], t: number) => {
    let lo = 0, hi = times.length;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (times[m] < t - MATCH_S) lo = m + 1;
      else hi = m;
    }
    return lo < times.length && Math.abs(times[lo] - t) <= MATCH_S;
  };
  const shared = (t: number) => {
    const w = seriesAt(t);
    return igor.filter((r) => w && r.seriesWaves.has(w)).every((r) => has(r.times, t));
  };

  // drawing: the trace takes whatever height the rows and the legend leave
  const TRACE_H = H - TOP - 8 - rows.length * ROW_H - 62 - rows.length * 29 - 6;
  const plotW = W - LEFT - RIGHT;
  const X = (t: number) => LEFT + (t / tEnd) * plotW;
  let lo = Infinity, hi = -Infinity;
  const env: { x: number; min: number; max: number }[] = [];
  for (const s of series) {
    const w = waves.get(s.wave)!;
    const c0 = Math.floor(((s.start - t0) / tEnd) * COLS), c1 = Math.ceil(((s.start - t0 + s.duration) / tEnd) * COLS);
    for (let c = c0; c < c1; c++) {
      const a = Math.max(0, Math.floor(((c / COLS) * tEnd - (s.start - t0)) / w.dx)), b = Math.min(w.y.length, Math.ceil((((c + 1) / COLS) * tEnd - (s.start - t0)) / w.dx));
      if (b <= a) continue;
      let mn = Infinity, mx = -Infinity;
      for (let i = a; i < b; i++) {
        const v = w.y[i];
        if (v < mn) mn = v;
        if (v > mx) mx = v;
      }
      env.push({ x: LEFT + ((c + 0.5) / COLS) * plotW, min: mn, max: mx });
      if (mn < lo) lo = mn;
      if (mx > hi) hi = mx;
    }
  }
  // the y range is set by the bulk of the trace and by the events, not by the few largest artifacts,
  // which run off the frame
  const pct = (a: number[], q: number) => a.sort((x, y) => x - y)[Math.min(a.length - 1, Math.max(0, Math.round(q * (a.length - 1))))];
  lo = pct(env.map((e) => e.min), 0.02);
  hi = pct(env.map((e) => e.max), 0.98);
  const peaks = igor.flatMap((r) => r.times.map((t) => peakY(t)).filter((v): v is number => v !== null));
  if (peaks.length) {
    lo = Math.min(lo, pct([...peaks], 0.01));
    hi = Math.max(hi, pct([...peaks], 0.99));
  }
  const pad = 0.08 * (hi - lo);
  lo -= pad; hi += pad;
  const Y = (v: number) => TOP + TRACE_H - ((v - lo) / (hi - lo)) * TRACE_H;
  const tracePath = env.map((e) => `M${e.x.toFixed(2)} ${Y(e.max).toFixed(1)}V${Y(e.min).toFixed(1)}`).join("");
  /** The trace at an event: the sample within 1.5 ms farthest from the local middle. */
  function peakY(t: number): number | null {
    const s = series.find((x) => x.wave === seriesAt(t));
    if (!s) return null;
    const w = waves.get(s.wave)!;
    const i = Math.round((t - (s.start - t0)) / w.dx), r = Math.round(0.0015 / w.dx), far = Math.round(0.01 / w.dx);
    const base = (w.y[Math.max(0, i - far)] + w.y[Math.min(w.y.length - 1, i + far)]) / 2;
    let best = w.y[Math.min(Math.max(i, 0), w.y.length - 1)];
    for (let k = Math.max(0, i - r); k <= Math.min(w.y.length - 1, i + r); k++) if (Math.abs(w.y[k] - base) > Math.abs(best - base)) best = w.y[k];
    return best;
  }

  const parts: string[] = [];
  parts.push(`<rect x="0" y="0" width="${W}" height="${H}" fill="#fff"/>`);
  parts.push(`<text x="${LEFT}" y="30" font-size="19" font-weight="600">${cell}: ${groups.length} different stored results</text>`);
  parts.push(`<text x="${LEFT}" y="50" font-size="11.5" fill="#444">Trace: ${esc(source)}. Series ${series.map((s) => `${s.series} (${s.duration.toFixed(0)} s)`).join(", ")}. Time from the start of series ${series[0].series}.</text>`);
  parts.push(`<text x="${LEFT}" y="66" font-size="11.5" fill="#444">Rings on the trace: each Igor version's events (largest ring = oldest experiment). Rows below: one tick per event,</text>`);
  parts.push(`<text x="${LEFT}" y="82" font-size="11.5" fill="#444">tall and solid where the Igor versions of that series disagree, short and pale where they agree. The largest artifacts run off the frame.</text>`);
  parts.push(`<clipPath id="c${cell}"><rect x="${LEFT}" y="${TOP}" width="${W - LEFT - RIGHT}" height="${TRACE_H}"/></clipPath>`);
  // unrecorded time and series frames
  for (let i = 0; i < series.length; i++) {
    const a = X(series[i].start - t0), b = X(series[i].start - t0 + series[i].duration);
    parts.push(`<rect x="${a.toFixed(1)}" y="${TOP}" width="${(b - a).toFixed(1)}" height="${TRACE_H}" fill="none" stroke="#bbb" stroke-width="0.6"/>`);
    parts.push(`<text x="${(a + 4).toFixed(1)}" y="${TOP + 12}" font-size="10.5" fill="#444">series ${series[i].series}</text>`);
    if (i + 1 < series.length) {
      const n = X(series[i + 1].start - t0);
      if (n - b > 1) parts.push(`<rect x="${b.toFixed(1)}" y="${TOP}" width="${(n - b).toFixed(1)}" height="${TRACE_H + rows.length * ROW_H + 8}" fill="#f0e9e0"/><text x="${((b + n) / 2).toFixed(1)}" y="${TOP + TRACE_H / 2}" font-size="10" fill="#8a6d4a" text-anchor="middle">not recorded</text>`);
    }
  }
  parts.push(`<path d="${tracePath}" stroke="#555" stroke-width="${(plotW / COLS).toFixed(3)}" fill="none" clip-path="url(#c${cell})"/>`);
  parts.push(`<text x="${LEFT - 6}" y="${TOP + 10}" font-size="10" text-anchor="end" fill="#444">${(hi * 1e12).toFixed(0)} pA</text><text x="${LEFT - 6}" y="${TOP + TRACE_H}" font-size="10" text-anchor="end" fill="#444">${(lo * 1e12).toFixed(0)}</text>`);
  // rings: oldest largest, so agreeing versions nest
  igor.forEach((r, i) => {
    const radius = 1.2 + 1.1 * (igor.length - 1 - i);
    const dots = r.times.map((t) => {
      const y = peakY(t);
      return y === null ? "" : `<circle cx="${X(t).toFixed(2)}" cy="${Y(y).toFixed(1)}" r="${radius}"/>`;
    }).join("");
    parts.push(`<g fill="none" stroke="${r.color}" stroke-width="0.55" clip-path="url(#c${cell})">${dots}</g>`);
  });
  // rows of ticks
  const rowsTop = TOP + TRACE_H + 8;
  rows.forEach((r, i) => {
    const y = rowsTop + i * ROW_H;
    const isPort = i === rows.length - 1;
    const pale: string[] = [], bold: string[] = [];
    for (const t of r.times) (isPort || shared(t) ? pale : bold).push(`M${X(t).toFixed(2)} ${isPort || !shared(t) ? y + 3 : y + 10}V${y + ROW_H - 3}`);
    parts.push(`<line x1="${LEFT}" x2="${W - RIGHT}" y1="${y + ROW_H}" y2="${y + ROW_H}" stroke="#ddd" stroke-width="0.5"/>`);
    parts.push(`<path d="${pale.join("")}" stroke="${r.color}" stroke-width="0.35" opacity="${isPort ? 0.9 : 0.45}" fill="none"/>`);
    parts.push(`<path d="${bold.join("")}" stroke="${r.color}" stroke-width="0.7" fill="none"/>`);
    parts.push(`<text x="${LEFT - 6}" y="${y + ROW_H - 8}" font-size="10" text-anchor="end" fill="${r.color}" font-weight="600">${isPort ? "port" : String.fromCharCode(65 + i)}</text>`);
  });
  // time axis
  const axisY = rowsTop + rows.length * ROW_H + 14;
  const step = [10, 20, 50, 100, 200, 500].find((s) => tEnd / s <= 14) ?? 500;
  for (let t = 0; t <= tEnd; t += step) parts.push(`<line x1="${X(t).toFixed(1)}" x2="${X(t).toFixed(1)}" y1="${axisY - 12}" y2="${axisY - 8}" stroke="#444" stroke-width="0.6"/><text x="${X(t).toFixed(1)}" y="${axisY + 2}" font-size="10" text-anchor="middle" fill="#444">${t}</text>`);
  parts.push(`<text x="${LEFT + plotW / 2}" y="${axisY + 16}" font-size="10.5" text-anchor="middle" fill="#444">seconds</text>`);
  // legend
  let ly = axisY + 40;
  rows.forEach((r, i) => {
    const isPort = i === rows.length - 1;
    const differ = isPort ? "" : `; ${r.times.filter((t) => !shared(t)).length} not in every version`;
    parts.push(`<line x1="${LEFT}" x2="${LEFT + 22}" y1="${ly - 4}" y2="${ly - 4}" stroke="${r.color}" stroke-width="3"/>`);
    parts.push(`<text x="${LEFT + 30}" y="${ly}" font-size="11.5"><tspan font-weight="600" fill="${r.color}">${isPort ? "port" : String.fromCharCode(65 + i)}</tspan>  <tspan font-weight="600">${esc(r.detail)}</tspan>${differ}</text>`);
    parts.push(`<text x="${LEFT + 30}" y="${ly + 12}" font-size="9.5" fill="#444">${esc(r.label)}</text>`);
    ly += 29;
  });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="Helvetica, Arial, sans-serif">${parts.join("")}</svg>`;
  pages.push({ cell, svg });
  console.error(`${cell}: ${rows.map((r) => r.detail).join(" | ")}`);
}

const html = (svgs: string[]) => `<!doctype html><html><head><meta charset="utf-8"><style>@page{size:11in 8.5in;margin:0}html,body{margin:0}svg{display:block;width:11in;height:8.5in;page-break-after:always}</style></head><body>${svgs.join("")}</body></html>`;
const browser = await launchBrowser();
const page = await browser.newPage({ viewport: { width: W, height: H } });
for (const p of pages) {
  await page.setContent(html([p.svg]));
  await page.pdf({ path: join(outDir, `${p.cell}.pdf`), width: "11in", height: "8.5in", printBackground: true });
  await page.screenshot({ path: join(outDir, `${p.cell}.png`) });
}
await page.setContent(html(pages.map((p) => p.svg)));
await page.pdf({ path: join(outDir, "conflicts.pdf"), width: "11in", height: "8.5in", printBackground: true });
await browser.close();
writeFileSync(join(outDir, "README.txt"), `Made by scripts/conflict-pages.ts from the lab's recordings and Igor experiments. Not committed.\n`);
console.error(`wrote ${pages.length} pages to ${outDir}`);

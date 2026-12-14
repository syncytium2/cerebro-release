// Read only. Every event of a saved spike list measured on the unfiltered recording: size against the noise of the
// 22 ms before it, how many samples it spends past half its size, the width there, how many samples its downstroke
// takes, and how far the trace swung in the 3 ms before it. Nothing is excluded or changed. Written for the
// 2026-11-23 survey of Igor-detected events (docs/handoffs/2026-11-25-event-width-and-frames.md).
//
//   node scripts/event-width-survey.ts DATA_FOLDER OUT.json                  each cell's first list, if Igor's (no settings)
//   node scripts/event-width-survey.ts DATA_FOLDER OUT.json A.r4.spikes.json ...   the files named, from DATA_FOLDER/spikes
//
// OUT.json holds per-event rows [size pA, size/noise, samples past half, width ms, downstroke samples, prior swing/size,
// after a gap over 100 ms, saved time to trough ms, sample interval us] and up to eight sample waveforms per width class.
// It holds no event times, but the waveforms are the lab's recordings: keep it out of the repository.
import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs"; import { join } from "node:path";
const { igorWaveName, openHeka, readTraceAsIgorWave } = await import("../src/core/heka.ts");
const { savedSeriesTimes } = await import("../src/core/reload.ts");
const { fileSource } = await import("../src/node/fileSource.ts");
const { toolVersion, versionLine } = await import("./toolVersion.ts");
if (process.argv.includes("--version")) { console.log(versionLine(toolVersion())); process.exit(0); }
const [DATA, OUT, ...NAMED] = process.argv.slice(2);
if (!DATA || !OUT) { console.error("usage: node scripts/event-width-survey.ts DATA_FOLDER OUT.json [FILE.spikes.json ...]"); process.exit(2); }
const dats = new Map<string, string>(); (function w(d: string) { for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) w(p); else if (n.endsWith(".dat")) dats.set(n.slice(0, -4), p); } })(join(DATA, "lp"));
const first = new Map<string, [number, string]>(); for (const n of readdirSync(join(DATA, "spikes"))) { const m = n.match(/^(.+)\.r(\d+)\.spikes\.json$/); if (m && (!first.has(m[1]) || +m[2] < first.get(m[1])![0])) first.set(m[1], [+m[2], n]); }
const med = (a: Float64Array) => { const s = Float64Array.from(a).sort(); return s[s.length >> 1]; };
const mad = (a: Float64Array, m: number) => 1.4826 * med(a.map((x) => Math.abs(x - m)));
const cls = (n: number) => (n <= 1 ? 0 : n === 2 ? 1 : n <= 4 ? 2 : 3);
const out: any = { tool: versionLine(toolVersion()), version: toolVersion(), made: new Date().toISOString(), cells: [], problems: [] };
const revs = (cell: string) => readdirSync(join(DATA, "spikes")).map((n) => n.match(/^(.+)\.r(\d+)\.spikes\.json$/)).filter((m) => m && m[1] === cell).map((m) => [+m![2], m![0]] as [number, string]).sort((a, b) => a[0] - b[0]);
const pick = NAMED.length === 0 ? [...first].sort() : NAMED.map((n) => { const m = n.match(/^(.+)\.r(\d+)\.spikes\.json$/)!; return [m[1], [+m[2], n]] as [string, [number, string]]; });
for (const [cell, [rev0, name0]] of pick) {
  let j = JSON.parse(readFileSync(join(DATA, "spikes", name0), "utf8")), rev = rev0;
  if (j.detection?.settings === null && j.n && !j.series?.length) { const n0 = j.n; let found = false; for (const [r, n] of revs(cell)) { const c = JSON.parse(readFileSync(join(DATA, "spikes", n), "utf8")); if (c.detection?.settings === null && c.series?.length && c.n === n0) { j = c; rev = r; found = true; break; } } if (!found) { out.problems.push(`${cell}: r${rev0} names no series and no later Igor revision with the same ${n0} events does (${n0} events not measured)`); out.cells.push({ cell, rev, saved: n0, unmeasured: n0, rows: [], examples: [[], [], [], []] }); continue; } }
  if ((NAMED.length === 0 && j.detection?.settings !== null) || !j.n) { if (j.detection?.settings === null) out.cells.push({ cell, rev, saved: 0, rows: [], examples: [[], [], [], []] }); continue; }
  let T: number[][]; if (j.series.reduce((n: number, s: any) => n + s.events, 0) === j.times.length) T = savedSeriesTimes(j); else { T = j.series.map(() => []); let lost = 0; for (const t of j.times) { let i = -1; j.series.forEach((s: any, k: number) => { if (s.offset_s <= t && t < s.offset_s + s.duration_s) i = k; }); if (i < 0) lost++; else T[i].push(t - j.series[i].offset_s); } out.problems.push(`${cell} r${rev}: per-series counts absent or wrong, ${j.times.length} times assigned by series start and length, ${lost} fall in no series`); }
  const rows: number[][] = [], ex: any[][] = [[], [], [], []], seen = [0, 0, 0, 0]; let seed = 12345, unmeasured = 0;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let k = 0; k < j.series.length; k++) { const se = j.series[k]; if (!T[k].length) continue; const stem = String(se.wave).match(/^(.+?)g\d+s\d+sw\d+t\d+$/)?.[1]; const dat = stem && dats.get(stem);
    if (!dat) { out.problems.push(`${cell} series ${se.series}: no recording ${stem ?? se.wave} (${T[k].length} events not measured)`); unmeasured += T[k].length; continue; }
    let src: any; try { src = await fileSource(dat); const f = await openHeka(src); let tr: any; for (const g of f.groups) for (const x of g.series) for (const sw of x.sweeps) for (const t of sw.traces) if (igorWaveName(stem, g, x, sw, t) === se.wave) tr = t;
      if (!tr) { out.problems.push(`${cell} series ${se.series}: ${se.wave} not in ${stem}.dat (${T[k].length} events not measured)`); unmeasured += T[k].length; continue; }
      const w = await readTraceAsIgorWave(f, tr), y = w.y, dx = w.dx, ms = (v: number) => Math.max(1, Math.round(v * 1e-3 / dx)); let last = -Infinity;
      for (const time of T[k]) { const c = Math.round(time / dx), gap = time - last; last = time; if (c < ms(26) || c > y.length - ms(5)) { unmeasured++; continue; }
        let t = c; for (let i = c - ms(.5); i <= c + ms(.5); i++) if (y[i] < y[t]) t = i;
        const bg = Float64Array.from(y.subarray(t - ms(25), t - ms(3))), base = med(bg), noise = mad(bg, base), amp = base - y[t]; if (!(amp > 0) || !(noise > 0)) { unmeasured++; continue; }
        const half = base - amp / 2; let a = t, b = t; while (a > t - ms(5) && y[a - 1] <= half) a--; while (b < t + ms(4) && y[b + 1] <= half) b++;
        const left = a - (half - y[a]) / (y[a - 1] - y[a]), right = b + (half - y[b]) / (y[b + 1] - y[b]), fwhm = (right - left) * dx * 1e3, nHalf = b - a + 1;
        let on = t; while (on > t - ms(2) && y[on - 1] <= base - .2 * amp) on--; let prior = 0; for (let i = t - ms(3); i < t - ms(.3); i++) prior = Math.max(prior, Math.abs(y[i] - base));
        rows.push([+(amp * 1e12).toFixed(2), +(amp / noise).toFixed(2), nHalf, +fwhm.toFixed(3), t - on + 1, +(prior / amp).toFixed(3), gap > .1 ? 1 : 0, +((t - c) * dx * 1e3).toFixed(3), +(dx * 1e6).toFixed(1)]);
        const q = cls(nHalf); seen[q]++; const slot = ex[q].length < 8 ? ex[q].length : Math.floor(rnd() * seen[q]); if (slot < 8) { const h = ms(4), s: number[] = []; for (let i = t - h; i <= t + h; i++) s.push(+((y[i] - base) * 1e12).toFixed(1)); ex[q][slot] = { series: se.series, dx_us: +(dx * 1e6).toFixed(1), amp: +(amp * 1e12).toFixed(1), z: +(amp / noise).toFixed(1), s }; } }
    } catch (e: any) { out.problems.push(`${cell} series ${se.series}: ${e.message}`); } finally { await src?.close?.(); } }
  out.cells.push({ cell, rev, saved: j.n, unmeasured, rows, examples: ex }); console.log(cell, `r${rev}`, j.n, "measured", rows.length); writeFileSync(OUT, JSON.stringify(out));
}
writeFileSync(OUT, JSON.stringify(out)); console.log("DONE", out.cells.length, "cells;", out.problems.length, "problems");

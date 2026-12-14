// Detect many series with several sets of settings, for tools/igor_settings_survey.py.
//
//   node scripts/survey-detect.ts JOBS.json OUT.json
//
// JOBS.json: [{ id, dat, wave, sets: { name: { the 13 detector settings } } }]. `wave` is Igor's name for
// the sweep (20260303ag1s1sw1t1). OUT.json: { id: { name: { levels, peakTimes, amplitudes, derivs } } }, or
// { id: { error } }. The recording is read as Igor holds it (float32), once per series.
// Results are written after every job, so a run that is stopped keeps what it had; jobs already in
// OUT.json are not run again.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { detectEvents, type DetectParams } from "../src/core/detect.ts";
import { igorWaveName, openHeka, readTraceAsIgorWave } from "../src/core/heka.ts";
import { wave, type Wave } from "../src/core/igorOps.ts";
import { fileSource } from "../src/node/fileSource.ts";

// A job with `raw` instead of `dat` names a file of float32 samples copied out of an Igor experiment
// (the sweep as Igor holds it), with its sample interval `dx` and start `x0`.
interface Job { id: string; dat?: string; raw?: string; dx?: number; x0?: number; wave: string; sets: Record<string, DetectParams> }

function run(j: Job, w: Wave): Record<string, unknown> {
  const res: Record<string, unknown> = {};
  for (const [name, params] of Object.entries(j.sets)) {
    const r = detectEvents(w, params);
    res[name] = {
      levels: r.levels.length, points: w.y.length, dx: w.dx,
      peakTimes: r.events.map((e) => e.peakTime), amplitudes: r.events.map((e) => e.relPeak),
      derivs: r.events.map((e) => e.deriv),
    };
    console.error(`${j.wave} ${name}: ${r.levels.length} crossings, ${r.events.length} events`);
  }
  return res;
}

const [jobsPath, outPath] = process.argv.slice(2);
if (!jobsPath || !outPath) {
  console.error("usage: node scripts/survey-detect.ts JOBS.json OUT.json");
  process.exit(2);
}
const jobs: Job[] = JSON.parse(readFileSync(jobsPath, "utf8"));
const out: Record<string, unknown> = existsSync(outPath) ? JSON.parse(readFileSync(outPath, "utf8")) : {};

const byDat = new Map<string, Job[]>();
for (const j of jobs) {
  if (j.id in out) continue;
  if (j.dat) { byDat.set(j.dat, [...(byDat.get(j.dat) ?? []), j]); continue; }
  try {
    const b = readFileSync(j.raw!);
    const y = new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4).slice();
    out[j.id] = run(j, wave(y, j.dx!, j.x0 ?? 0));
  } catch (e) {
    out[j.id] = { error: String(e) };
  }
  writeFileSync(outPath, JSON.stringify(out));
}

for (const [dat, list] of byDat) {
  let src;
  try {
    src = await fileSource(dat);
    const file = await openHeka(src);
    const stem = list[0].wave.replace(/g\d+s\d+sw\d+t\d+$/, "");
    const traces = new Map<string, unknown>();
    for (const g of file.groups) for (const s of g.series) for (const sw of s.sweeps) for (const t of sw.traces)
      traces.set(igorWaveName(stem, g, s, sw, t), t);
    for (const j of list) {
      const t = traces.get(j.wave);
      if (!t) { out[j.id] = { error: `no sweep named ${j.wave} in the recording` }; continue; }
      out[j.id] = run(j, await readTraceAsIgorWave(file, t as never));
      writeFileSync(outPath, JSON.stringify(out));
    }
  } catch (e) {
    for (const j of list) if (!(j.id in out)) out[j.id] = { error: String(e) };
    writeFileSync(outPath, JSON.stringify(out));
  } finally {
    await src?.close();
  }
}
writeFileSync(outPath, JSON.stringify(out));

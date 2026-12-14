// Model current-clamp cells in cerebro's sweep format, whose answers are known, for checking the current-clamp page
// without measuring anyone's recordings.
//
//   node scripts/synthetic-cc.ts OUTDIR
//
// Each cell has steps from −100 to +200 pA in 20 pA. It is an RC membrane (R, tau) with an unbalanced electrode
// resistance Rs that adds I·Rs at once. Gaussian APs come every 40 ms during any step at or above the rheobase.
// "model-mislabelled" stores its voltage with a picoampere conversion, as seven DANDI 000292 files do.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CC_FORMAT, flagsFor, type CcManifest, type CcSeries } from "../src/core/ccSweeps.ts";
import { toolVersion } from "./toolVersion.ts";

const out = process.argv[2];
if (!out) {
  console.error("usage: node scripts/synthetic-cc.ts OUTDIR");
  process.exit(2);
}
mkdirSync(out, { recursive: true });
const v = toolVersion();
const line = `cerebro ${v.version}, ${v.versionDate} (born ${v.born})`;

interface Model { name: string; R: number; tau: number; Rs: number; rheo: number; rate: number; mislabel?: boolean; gain?: number; rmpComment?: number }
const models: Model[] = [
  { name: "model-balanced", R: 300e6, tau: 0.025, Rs: 0, rheo: 60e-12, rate: 20000 },
  { name: "model-bridge-10MOhm", R: 150e6, tau: 0.015, Rs: 10e6, rheo: 100e-12, rate: 10000 },
  { name: "model-mislabelled", R: 500e6, tau: 0.03, Rs: 2e6, rheo: 40e-12, rate: 20000, mislabel: true },
  // stored with every excursion from rest doubled, as if an output gain of 2 never reached the digitiser's scaling;
  // its comment gives an RMP 15 mV from its recorded rest, as some 000292 experimenters' comments do
  { name: "model-gain-x2", R: 200e6, tau: 0.02, Rs: 0, rheo: 80e-12, rate: 20000, gain: 2, rmpComment: -55 },
];

let seed = 1;
const noise = () => {
  seed = (seed * 16807) % 2147483647;
  return (seed / 2147483647 - 0.5) * 2;
};

for (const m of models) {
  const dur = 1.0, on = 0.1, off = 0.6, rest = -0.07;
  const n = Math.round(dur * m.rate);
  const chunks: Float32Array[] = [];
  const sweeps: CcManifest["sweeps"] = [];
  let at = 0;
  const amps: number[] = [];
  for (let a = -100; a <= 200; a += 20) amps.push(a * 1e-12);
  amps.forEach((I, k) => {
    const vm = new Float32Array(n);
    const st = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const t = i / m.rate;
      let x = rest;
      if (t >= on && t < off) x += I * m.R * (1 - Math.exp(-(t - on) / m.tau)) + I * m.Rs;
      else if (t >= off) x += I * m.R * (1 - Math.exp(-(off - on) / m.tau)) * Math.exp(-(t - off) / m.tau);
      if (I >= m.rheo && t >= on) {
        for (let tp = on + 0.03; tp < off; tp += 0.04) x += 0.1 * Math.exp(-(((t - tp) / 0.0004) ** 2));
      }
      x += 0.00005 * noise();
      const k = m.gain ?? 1;
      vm[i] = (rest + k * (x - rest)) * 1e3; // stored in mV; only the stated conversion differs for the mislabelled one
      st[i] = t >= on && t < off ? I * 1e12 : 0; // stored in pA
    }
    const series = (name: string, type: string, unit: string, conversion: number, y: Float32Array): CcSeries => {
      const s: CcSeries = { name, type, unit, conversion, offset: 0, rate: m.rate, startingTime: 0, n, dtype: "float32", sweepNumber: k, stimulusDescription: "steps", description: { protocol: "model steps −100 to +200 pA", comments: [`model R ${m.R / 1e6} MΩ, tau ${m.tau * 1e3} ms, Rs ${m.Rs / 1e6} MΩ, rheobase ${m.rheo * 1e12} pA${m.gain ? `, voltage gain ×${m.gain}` : ""}`, ...(m.rmpComment !== undefined ? [`RMP: ${m.rmpComment} mv`] : [])] }, at };
      at += y.length;
      chunks.push(y);
      return s;
    };
    const response = series(`r${k}`, "CurrentClampSeries", "volts", m.mislabel ? 1e-12 : 1e-3, vm);
    const stimulus = series(`s${k}`, m.mislabel ? "VoltageClampStimulusSeries" : "CurrentClampStimulusSeries", m.mislabel ? "volts" : "amperes", m.mislabel ? 1e-3 : 1e-12, st);
    sweeps.push({ response, stimulus, flags: flagsFor(response, stimulus) });
  });
  const samples = new Float32Array(at);
  let o = 0;
  for (const c of chunks) (samples.set(c, o), (o += c.length));
  const manifest: CcManifest = {
    format: CC_FORMAT,
    tool: { name: "scripts/synthetic-cc.ts", ...v, line },
    source: { file: `${m.name} (synthetic)`, sha256: "" },
    name: m.name,
    subject: { description: "synthetic model cell" },
    sessionDescription: "synthetic",
    experimentDescription: "",
    samples: { file: `${m.name}.cc.f32`, dtype: "float32", endian: "little", count: at },
    sweeps,
  };
  writeFileSync(join(out, `${m.name}.cc.f32`), Buffer.from(samples.buffer));
  writeFileSync(join(out, `${m.name}.cc.json`), JSON.stringify(manifest, null, 1));
  console.log(`${m.name}: R ${m.R / 1e6} MΩ, tau ${m.tau * 1e3} ms, C ${((m.tau / m.R) * 1e12).toFixed(0)} pF, Rs ${m.Rs / 1e6} MΩ, rheobase ${m.rheo * 1e12} pA, ${m.rate / 1000} kHz`);
}

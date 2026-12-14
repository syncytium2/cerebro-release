// Simulated current-clamp recordings from conductance-based cell models, for showing and checking the current-clamp
// page without anyone's recordings: real spike shapes, a real threshold, adaptation.
//
// The two cells are those of Pospischil et al. (2008) Biol Cybern 99:427-441 (doi 10.1007/s00422-008-0263-8; ModelDB
// 123623): a regular-spiking cortical pyramidal cell (Traub INa and IKd, a slow M current) and a fast-spiking
// interneuron (twice the K+, no M current). The equations and the integration are ported from the lab's own teaching
// simulator, gaba_excites (src/core/channels.ts, models.ts, simulate.ts at fb534d0), which holds them to NEURON
// running the ModelDB mechanisms. This port is held to gaba_excites' numbers in simulatedCc.test.ts; it is not
// itself compared with NEURON.
//
// Units inside: mV, ms, nS, pA, pF. One compartment, a perfect electrode (no series resistance).

import { CC_FORMAT, flagsFor, type CcManifest, type CcSeries } from "./ccSweeps.ts";

export interface SimulatedCell {
  name: string;
  label: string;
  /** membrane area as capacitance at 1 uF/cm2, pF */
  cm: number;
  /** densities, mS/cm2 (times cm/1 pF gives nS) */
  gLeak: number;
  gNa: number;
  gKd: number;
  gM: number;
  /** steps, pA */
  amps: number[];
}

const range = (from: number, to: number, by: number) => Array.from({ length: Math.round((to - from) / by) + 1 }, (_, i) => from + i * by);

export const PYRAMIDAL: SimulatedCell = {
  name: "simulated-pyramidal", label: "regular-spiking cortical pyramidal cell",
  cm: (Math.PI * 96 * 96) / 100, gLeak: 0.1, gNa: 50, gKd: 5, gM: 0.07, amps: range(-100, 900, 50),
};
export const FAST_SPIKING: SimulatedCell = {
  name: "simulated-fast-spiking", label: "fast-spiking cortical interneuron",
  cm: (Math.PI * 67 * 67) / 100, gLeak: 0.15, gNa: 50, gKd: 10, gM: 0, amps: range(-100, 700, 50),
};
export const SIMULATED_CELLS = [PYRAMIDAL, FAST_SPIKING];
export const SIMULATED_CC_SOURCE = "Pospischil et al. 2008, Biol Cybern 99:427-441";

const E_LEAK = -70, E_NA = 50, E_K = -100, VT = -55, TAU_M_MAX = 1000;
const vtrap = (x: number, y: number) => (Math.abs(x / y) < 1e-6 ? y * (1 - x / y / 2) : x / (Math.exp(x / y) - 1));
const exp = (x: number) => (x < -100 ? 0 : Math.exp(x));

/** Steady state and time constant (ms) of the four gates at v (mV): m, h (INa), n (IKd), p (IM). */
function gates(v: number, out: Float64Array): void {
  const u = v - VT;
  let a = 0.32 * vtrap(13 - u, 4), b = 0.28 * vtrap(u - 40, 5);
  out[0] = a / (a + b); out[1] = 1 / (a + b);
  a = 0.128 * exp((17 - u) / 18); b = 4 / (1 + exp((40 - u) / 5));
  out[2] = a / (a + b); out[3] = 1 / (a + b);
  a = 0.032 * vtrap(15 - u, 5); b = 0.5 * exp((10 - u) / 40);
  out[4] = a / (a + b); out[5] = 1 / (a + b);
  out[6] = 1 / (1 + Math.exp(-(v + 35) / 10));
  out[7] = TAU_M_MAX / (3.3 * Math.exp((v + 35) / 20) + Math.exp(-(v + 35) / 20));
}

const settled = new Map<string, number[]>();

export interface SimulatedSweepOptions {
  /** sweep length, step start and step length, ms */
  sweepMs?: number;
  stepStart?: number;
  stepMs?: number;
  /** integration step, ms, and how many of them per stored sample (0.01 and 5: 20 kHz) */
  dt?: number;
  every?: number;
  /** time run at rest before the sweep, ms */
  settleMs?: number;
}

/** The membrane potential (mV) of one cell under one current step (pA), sampled every `every` steps. */
export function simulateStep(cell: SimulatedCell, amp: number, options: SimulatedSweepOptions = {}): Float64Array {
  const { sweepMs = 1000, stepStart = 100, stepMs = 500, dt = 0.01, every = 5, settleMs = 3000 } = options;
  const gL = cell.gLeak * cell.cm, gNa = cell.gNa * cell.cm, gKd = cell.gKd * cell.cm, gM = cell.gM * cell.cm;
  const cdt = cell.cm / dt;
  const r = new Float64Array(8);
  let v = E_LEAK;
  gates(v, r);
  let m = r[0], h = r[2], n = r[4], p = r[6];
  // the cell at rest is the same for every step of a family, so it is settled once and kept
  const key = `${cell.name} ${cell.cm} ${cell.gLeak} ${cell.gNa} ${cell.gKd} ${cell.gM} ${dt} ${settleMs}`;
  const kept = settled.get(key);
  // Voltage by backward Euler with the conductances of the step's start, then each gate relaxed exactly at the
  // new voltage: the staggered scheme NEURON's cnexp uses, and gaba_excites' with a perfect electrode.
  const advance = (i: number) => {
    const na = gNa * m * m * m * h, k = gKd * n * n * n * n + gM * p;
    v = (cdt * v + gL * E_LEAK + na * E_NA + k * E_K + i) / (cdt + gL + na + k);
    gates(v, r);
    m = r[0] + (m - r[0]) * Math.exp(-dt / r[1]);
    h = r[2] + (h - r[2]) * Math.exp(-dt / r[3]);
    n = r[4] + (n - r[4]) * Math.exp(-dt / r[5]);
    p = r[6] + (p - r[6]) * Math.exp(-dt / r[7]);
  };
  if (kept) [v, m, h, n, p] = kept;
  else {
    for (let i = Math.round(settleMs / dt); i > 0; i--) advance(0);
    settled.set(key, [v, m, h, n, p]);
  }
  const steps = Math.round(sweepMs / dt);
  const out = new Float64Array(Math.floor(steps / every));
  for (let i = 0; i < steps; i++) {
    if (i % every === 0) out[i / every] = v;
    const t = (i + 1) * dt;
    advance(t >= stepStart && t < stepStart + stepMs ? amp : 0);
  }
  return out;
}

/** Times (ms) at which v crosses 0 mV upward. */
export function spikeTimes(v: Float64Array, sampleMs: number): number[] {
  const t: number[] = [];
  for (let i = 1; i < v.length; i++) if (v[i - 1] < 0 && v[i] >= 0) t.push(i * sampleMs);
  return t;
}

export interface SimulatedCc { manifest: CcManifest; samples: Float32Array }

/**
 * One cell's family of steps in cerebro's sweep format (docs/cc-sweeps.md): membrane potential in mV with the
 * recording noise of a quiet amplifier (Gaussian, `noiseMv` SD, the same for the same seed), and the current in pA.
 */
export function simulatedCc(cell: SimulatedCell, tool: CcManifest["tool"], options: SimulatedSweepOptions & { noiseMv?: number; seed?: number } = {}): SimulatedCc {
  const { sweepMs = 1000, stepStart = 100, stepMs = 500, dt = 0.01, every = 5, noiseMv = 0.02 } = options;
  const rate = Math.round(1000 / (dt * every));
  let state = options.seed ?? 20261213;
  const uniform = () => (state = (state * 16807) % 2147483647) / 2147483647;
  const gauss = () => Math.sqrt(-2 * Math.log(uniform())) * Math.cos(2 * Math.PI * uniform());
  const chunks: Float32Array[] = [];
  const sweeps: CcManifest["sweeps"] = [];
  let at = 0;
  const comment = `${cell.label}, ${SIMULATED_CC_SOURCE}: Cm ${cell.cm.toFixed(1)} pF, leak ${(cell.gLeak * cell.cm).toFixed(2)} nS, no series resistance`;
  cell.amps.forEach((amp, k) => {
    const v = simulateStep(cell, amp, options);
    const vm = Float32Array.from(v, (x) => x + noiseMv * gauss());
    const st = Float32Array.from(v, (_, i) => { const t = i * dt * every; return t >= stepStart && t < stepStart + stepMs ? amp : 0; });
    const series = (name: string, type: string, unit: string, conversion: number, y: Float32Array): CcSeries => {
      const s: CcSeries = { name, type, unit, conversion, offset: 0, rate, startingTime: 0, n: y.length, dtype: "float32", sweepNumber: k, stimulusDescription: "steps", description: { protocol: `simulated steps ${cell.amps[0]} to +${cell.amps[cell.amps.length - 1]} pA, ${stepMs} ms in ${sweepMs} ms`, comments: [comment] }, at };
      at += y.length;
      chunks.push(y);
      return s;
    };
    const response = series(`r${k}`, "CurrentClampSeries", "volts", 1e-3, vm);
    const stimulus = series(`s${k}`, "CurrentClampStimulusSeries", "amperes", 1e-12, st);
    sweeps.push({ response, stimulus, flags: flagsFor(response, stimulus) });
  });
  const samples = new Float32Array(at);
  let o = 0;
  for (const c of chunks) { samples.set(c, o); o += c.length; }
  const manifest: CcManifest = {
    format: CC_FORMAT, tool,
    source: { file: `${cell.name} (simulated)`, sha256: "" },
    name: cell.name,
    subject: { description: `simulated: ${cell.label}` },
    sessionDescription: "simulated", experimentDescription: SIMULATED_CC_SOURCE,
    samples: { file: `${cell.name}.cc.f32`, dtype: "float32", endian: "little", count: at },
    sweeps,
  };
  return { manifest, samples };
}

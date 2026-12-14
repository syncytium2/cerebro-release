// Kv kinetics: the analyses of Igor's masterKinetics panel (MKP), without the panel.
//
// Ported from coding-project as it stood at e58cd6f (2020-04-15), the code that made the lab's 2020 Kv results (the
// experiment "fast mkp gnrh pna kv.pxp": its activation axes start at sweep 2's voltage, which only the code from
// e58cd6f to b677bdd, 2020-09-22, did; between the two nothing else the analysis uses changed but the inactivation
// fit's starting V1/2, -50 mV at e58cd6f and -40 mV from 2020-08-01, which a converged fit does not depend on).
// Files and functions, all at e58cd6f:
//   masterKinetics_v3-19.ipf   mkp_puActSubPROC, mkp_puINActSubPROC, mkp_puSIRISubPROC (the panel's three analyses),
//                              subwavelist, returntiminglist
//   actinactPanel_v4_1.ipf     updateAct, updateInact, stepStartInt
//   actinact_v4_3.ipf          measurePeak, cleanPeaks, normalizeWave, gGHK_K, GHKdrivingForce, sactfitBoltz3,
//                              sInactfitBoltz2, boltz3, subTracesPanel
//   permeability v0.ipf        permeability
//   spikeremover v0-2.ipf      spikeremover
//   fwhmRoutines_v2_6.ipf      returnFWHM3 (the version before 2023-12-23, searching from the start of the wave)
//   alignWaves v2-0.ipf        alignSteps (before 2023-10-06: the aligned sweep keeps x from -0.099 s)
// Left out: the panel, its graphs and tables, QuB export, offline leak subtraction and baseline correction (off in
// every experiment on hand), the lag analysis (switched off in the code, laggo = 0), and measurePeak's decay tau
// (`_tau`), whose CurveFit starts from NaN coefficients with the first held: not ported until an oracle says what
// Igor made of that.
//
// The voltage axis. Igor read each family's first step and increment from V-mon (stepStartInt), rounded to 10 mV,
// and from e58cd6f to b677bdd from sweeps 2 and 3 instead of 1 and 2, so the lab's 2020 curves start one step too
// late (-100 mV for a family that starts at -110 mV) and every V1/2 is 10 mV too positive. `stepAxisAsIgor` gives
// Igor's axis, to reproduce Igor; the stimulus tree gives the protocol's own (hekaStim.ts), which is the one to use.
//
// The 2018 code. The lab's 2018 Kv experiments ("20180123 PNA.pxp", "20180124 CON.pxp", analysed in January 2018)
// were made by the code of coding-project's first commit, 8a65e8b (2018-03-18): the same files, byte for byte, as the
// "td analysis Igor7 20180226.zip" backup (lab server, tdAnalysisVersions/old), whose masterKinetics is dated
// 2017-05-11. `code: "8a65e8b"` takes that path. What differs from e58cd6f: spikeremover's 3e-6 threshold and 2 ms
// window; K+ concentrations in the GHK conductance and permeability, not the activities used from 2018-12-05;
// measurePeak's noise factor 25, minimum half-width 5 ms, and the window's mean when the peak fails; activation
// without the zeroing of negative currents, -70 mV the top of the zeroed range, the conductance from +10 mV set to its
// maximum, normalised around the largest of the last three points, fitted over the whole curve with all three free;
// the sustained current over the last region-1 duration on the default axis (-110 mV, 10 mV: autoV off);
// inactivation of the sweeps up to the subtracted one only, without the 1 pA zeroing, normalised to the mean of the
// first three, fitted from -110 to -40 mV from V1/2 -60 mV, all free; SIRI kept to 0.4 s after the test pulse, the
// last sweep measured first, normalised to the largest. The axis is stepStartInt's from sweeps 1 and 2.
//
// Precision follows Igor: the sweeps are float32 (as loaded), and so is every wave MKP makes with Duplicate or Make
// (measurements, conductance, normalised curves, inactivation coefficients); arithmetic between is double.

import { differentiate, findLevel, findLevels, smoothBox, waveStats, x2pnt, type Wave } from "./igorOps.ts";
import type { SweepStimulus } from "./hekaStim.ts";
import { levmar, type FitModel } from "./levmar.ts";

/** Which coding-project version to follow: e58cd6f (2020, the default) or 8a65e8b (2018). */
export type KineticsCode = "e58cd6f" | "8a65e8b";

export interface StepAxis {
  /** Voltage of the first sweep's step, volts. */
  start: number;
  /** Increment from sweep to sweep, volts. */
  step: number;
}

const f32 = Math.fround;

// ---------------------------------------------------------------------------
// Wave helpers in Igor's terms

/** Duplicate/R=(x1, x2): the points nearest x1 to x2, keeping the source's type; x0 the first point's x. */
export function duplicateRange(w: Wave, x1: number, x2: number): Wave {
  let p0 = x2pnt(w, x1);
  let p1 = x2pnt(w, x2);
  if (p0 > p1) [p0, p1] = [p1, p0];
  return { y: w.y.slice(p0, p1 + 1), x0: w.x0 + p0 * w.dx, dx: w.dx };
}

/** WaveStats V_sdev over /R=(x1, x2) (n - 1 in the denominator). */
export function sdev(w: Wave, x1: number, x2: number): number {
  let p0 = x2pnt(w, x1);
  let p1 = x2pnt(w, x2);
  if (p0 > p1) [p0, p1] = [p1, p0];
  let n = 0, s = 0, s2 = 0;
  for (let i = p0; i <= p1; i++) {
    const v = w.y[i];
    if (!Number.isFinite(v)) continue;
    n++; s += v; s2 += v * v;
  }
  if (n < 2) return NaN;
  const m = s / n;
  return Math.sqrt(Math.max(0, (s2 - n * m * m) / (n - 1)));
}

/** Igor's pnt2x: the point number is truncated before use. */
function pnt2xTrunc(w: Wave, p: number): number {
  return w.x0 + Math.trunc(p) * w.dx;
}

/** WaveStats over point indices [p0, p1] (clipped): avg and the first max/min row. */
function statsPoints(y: ArrayLike<number>, p0: number, p1: number) {
  if (p0 > p1) [p0, p1] = [p1, p0];
  p0 = Math.max(0, p0);
  p1 = Math.min(y.length - 1, p1);
  let n = 0, s = 0, max = -Infinity, min = Infinity, maxRow = -1, minRow = -1;
  for (let i = p0; i <= p1; i++) {
    const v = y[i];
    if (!Number.isFinite(v)) continue;
    n++; s += v;
    if (v > max) { max = v; maxRow = i; }
    if (v < min) { min = v; minRow = i; }
  }
  return { n, avg: n ? s / n : NaN, max, min, maxRow, minRow };
}

// ---------------------------------------------------------------------------
// spikeremover (spikeremover v0-2.ipf): a pair of derivative crossings, one past +dthresh and one past -dthresh within
// 0.25 ms of each other, is a noise spike; its points are set to the mean of the 0.25 ms before it. Spikes within
// 0.25 ms of `ignore` (the start of the measuring window) are kept. Igor changes the wave in place; this returns a copy.

export function spikeRemover(w: Wave, dthresh: number, ignore = 0, win = 0.00025): Wave {
  const out: Wave = { y: w.y.slice(), x0: w.x0, dx: w.dx };
  const dw = differentiate(out);
  const asPoints: Wave = { y: dw.y, x0: 0, dx: 1 };
  const neg = findLevels(asPoints, -dthresh);
  const pos = findLevels(asPoints, dthresh);
  for (const pn of neg) {
    const tn = pnt2xTrunc(dw, pn);
    for (const pp of pos) {
      const tp = pnt2xTrunc(dw, pp);
      if (Math.abs(tn - tp) >= win) continue;
      const first = Math.min(tp, tn);
      const last = Math.max(tp, tn);
      if (last < ignore - win || first > ignore + win) {
        const fi = x2pnt(dw, first);
        const li = x2pnt(dw, last);
        const avg = waveStats(out, first - win, first).avg;
        for (let i = fi; i <= li; i++) out.y[i] = avg;
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// returnFWHM3 (fwhmRoutines_v2_6.ipf before 2023-12-23): width at half the wave's maximum, the rising crossing searched
// from the START of the wave (the later version searches back from the peak). NaN when a crossing is not found or is
// at an end of the wave.

export function fwhmAsIgor2020(w: Wave): number {
  if (w.y.length <= 10) return NaN;
  const s = waveStats(w);
  const peak = s.max;
  const peakTime = s.maxLoc;
  const start = w.x0;
  const end = w.x0 + (w.y.length - 1) * w.dx;
  const half = 0.5 * peak;
  const rise = findLevel(w, half, { startX: start, endX: peakTime });
  const fall = findLevel(w, half, { startX: peakTime, endX: end });
  const rise50 = rise.found ? rise.x : NaN;
  const fall50 = fall.found ? fall.x : NaN;
  let width = fall50 - rise50;
  if (fall50 === end) width = NaN;
  if (rise50 === start) width = NaN;
  return width;
}

// ---------------------------------------------------------------------------
// measurePeak (actinact_v4_3.ipf at e58cd6f)

export interface PeakOptions {
  /** Box smoothing points. */
  nsmth: number;
  /** Take the window's mean instead of a peak (MKP's sustained current). */
  average?: boolean;
  /** 1: first sweep first; -1 (default): last sweep first. The first one measured sets where the next look. */
  order?: 1 | -1;
  /** 8a65e8b: noise factor 25 (not 2.5), half-width over 5 ms (not 1), and the window's mean when the peak fails. */
  code?: KineticsCode;
}

export interface Peaks {
  /** One value per sweep, float32, amperes. */
  value: Float32Array;
  /** Where each was found, seconds (the window's x). */
  timing: Float32Array;
}

/**
 * Each sweep's peak between tstart and tend: the window is box-smoothed (nsmth); its maximum counts when it is above
 * 2.5 x the noise (SD of the window's last 2 ms), above 0.5 nA, and the whole sweep's half-width (returnFWHM3) is over
 * 1 ms; otherwise the mean within 2 ms of the previous sweep's peak time, or 0 if that is not positive. With `average`,
 * the window's mean, timed at the first sweep measured's maximum.
 */
export function measurePeak(waves: readonly Wave[], tstart: number, tend: number, opts: PeakOptions): Peaks {
  const n = waves.length;
  const direction = opts.order ?? -1;
  const value = new Float32Array(n).fill(NaN);
  const timing = new Float32Array(n).fill(NaN);
  const dt = 0.002;
  const old = opts.code === "8a65e8b";
  const noiseFactor = old ? 25 : 2.5, minFwhm = old ? 0.005 : 0.001;
  let prevLoc = 0;
  let i = direction === 1 ? 0 : n - 1;
  const first = i;
  for (; direction === 1 ? i < n : i >= 0; i += direction) {
    const temp = waves[i];
    const w = smoothBox(duplicateRange(temp, tstart, tend), opts.nsmth);
    const s = waveStats(w);
    const peak = s.max;
    let loc = s.maxLoc;
    const ravg = s.avg;
    if (i === first) prevLoc = loc;
    let it: number;
    if (!opts.average) {
      const avg = waveStats(w, prevLoc - dt, prevLoc + dt).avg;
      const noise = sdev(w, tend - dt, tend);
      const fwhm = fwhmAsIgor2020(temp);
      if (peak > noiseFactor * noise && peak > 0.5e-9 && fwhm > minFwhm) it = peak;
      else it = avg > 0 ? (old ? ravg : avg) : 0;
    } else {
      it = ravg;
      loc = prevLoc;
    }
    prevLoc = loc;
    value[i] = it;
    timing[i] = loc;
  }
  return { value, timing };
}

// ---------------------------------------------------------------------------
// Conductance and permeability (Kiellandd-corrected K+ activities, 31 C; lab notebook 2018-12-05 p. 105)

/**
 * GHKdrivingForce for K+ (actinact_v4_3.ipf, Clay 2000), at Vm volts. With `activities` false (8a65e8b, before the
 * corrections of 2018-12-05), concentrations: 145 mM in, 3.5 mM out.
 */
export function ghkDrivingForceK(vm: number, activities = true): number {
  const v = vm + 0.00001;
  const T = 31 + 273.15;
  const F = 96485, R = 8.314;
  const sIn = activities ? 0.145 * 0.805 : 0.145, sOut = activities ? 0.0035 * 0.964 : 0.0035;
  const vrev = (R * T * Math.log(sOut / sIn)) / F;
  const q = 1.6021892e-19, k = 1.38e-23;
  const num = v * (q / (k * T)) * (Math.exp((q * (v - vrev)) / (k * T)) - 1);
  const den = Math.exp((q * v) / (k * T)) - 1;
  return num / den;
}

const axisX = (axis: StepAxis, i: number) => axis.start + i * axis.step;

/** gGHK_K: current / GHK driving force at each step's voltage. */
export function conductanceGHK(current: Float32Array, axis: StepAxis, activities = true): Float32Array {
  return current.map((c, i) => f32(c / ghkDrivingForceK(axisX(axis, i), activities)));
}

/** permeability (permeability v0.ipf): the Hille form with K+ activities in mM. */
export function permeability(current: Float32Array, axis: StepAxis, activities = true): Float32Array {
  const T = 31 + 273.15, F = 96485, R = 8.314, z = 1;
  const FoverRT = F / (R * T);
  const ai = activities ? 145 * 0.805 : 145, ao = activities ? 3.5 * 0.964 : 3.5;
  return current.map((c, i) => {
    const x = axisX(axis, i) + 0.00001;
    const e = Math.exp(z * FoverRT * x);
    return f32(c * (z * z * F * FoverRT) ** -1 * (1 - e) / (x * (ao - ai * e)));
  });
}

/** normalizeWave(wn, -inf, inf, auto=1, npnts, rev=0): divide by the mean of the maximum and npnts either side. */
export function normalizeToMax(y: Float32Array, npnts: number): Float32Array {
  const all = statsPoints(y, 0, y.length - 1);
  const around = statsPoints(y, all.maxRow - npnts, all.maxRow + npnts);
  return y.map((v) => f32(v / around.avg));
}

// ---------------------------------------------------------------------------
// The Boltzmann of boltz3 (actinact_v4_3.ipf): A / (1 + exp(-(V - V1/2) z F / (R T))), R 8.315, T 30 C (303.2 K).

const BOLTZ = 96485 / (8.315 * (30 + 273.2));
export const boltzmann: FitModel = {
  f: (p, v) => p[0] / (1 + Math.exp(-(v - p[1]) * p[2] * BOLTZ)),
  df: (p, v, out) => {
    const e = Math.exp(-(v - p[1]) * p[2] * BOLTZ);
    const d = 1 + e;
    out[0] = 1 / d;
    out[1] = (-p[0] * e * p[2] * BOLTZ) / (d * d);
    out[2] = (p[0] * e * (v - p[1]) * BOLTZ) / (d * d);
  },
};

export interface BoltzmannFit {
  /** [A, V1/2 (V), z]: z > 0 activates, z < 0 inactivates. */
  coef: number[];
  /** The x range fitted, volts. */
  from: number;
  to: number;
  converged: boolean;
}

function fitRange(y: Float32Array, axis: StepAxis, from: number, to: number, start: number[], hold: boolean[]): BoltzmannFit {
  const lo = Math.min(from, to), hi = Math.max(from, to);
  const xs: number[] = [], ys: number[] = [];
  for (let i = 0; i < y.length; i++) {
    const x = axisX(axis, i);
    // FuncFit wave(x1, x2): the points from x1 to x2, by Igor's rounding to the nearest point
    const p0 = Math.round((lo - axis.start) / axis.step), p1 = Math.round((hi - axis.start) / axis.step);
    if (i >= Math.min(p0, p1) && i <= Math.max(p0, p1) && Number.isFinite(y[i])) { xs.push(x); ys.push(y[i]); }
  }
  const r = levmar(boltzmann, xs, ys, start, { hold });
  return { coef: r.p, from: lo, to: hi, converged: r.converged };
}

// ---------------------------------------------------------------------------
// updateAct (actinactPanel_v4_1.ipf)

export interface ActivationCurve {
  /** Measured current per sweep (after cleanPeaks), float32, A. */
  current: Float32Array;
  timing: Float32Array;
  /** GHK conductance, normalised conductance (the fitted curve), permeability. */
  gGHK: Float32Array;
  gNorm: Float32Array;
  perm: Float32Array;
  fit: BoltzmannFit;
  axis: StepAxis;
}

function updateAct(waves: readonly Wave[], tstart: number, tend: number, vzero: number, average: boolean, axis: StepAxis): ActivationCurve {
  const { value, timing } = measurePeak(waves, tstart, tend, { nsmth: 5, average, order: -1 });
  const current = value.slice();
  // cleanPeaks: 0 from the first step to vzero, then every negative value 0
  for (let i = 0; i < current.length; i++) {
    const x = axisX(axis, i);
    if (x >= axis.start && x <= vzero) current[i] = 0;
  }
  for (let i = 0; i < current.length; i++) if (current[i] < 0) current[i] = 0;
  const gGHK = conductanceGHK(current, axis);
  const perm = permeability(current, axis);
  const gNorm = normalizeToMax(gGHK, 1);
  const s = statsPoints(gNorm, 0, gNorm.length - 1);
  const fit = fitRange(gNorm, axis, axisX(axis, s.minRow), axisX(axis, s.maxRow), [1, -0.03, 3.5], [true, false, false]);
  return { current, timing, gGHK, gNorm, perm, fit, axis };
}

/** updateAct at 8a65e8b (see the header). */
function updateAct2018(waves: readonly Wave[], tstart: number, tend: number, average: boolean, axis: StepAxis): ActivationCurve {
  const { value, timing } = measurePeak(waves, tstart, tend, { nsmth: 5, average, order: -1, code: "8a65e8b" });
  const current = value.slice();
  for (let i = 0; i < current.length; i++) {
    const x = axisX(axis, i);
    if (x >= axis.start && x <= -0.07) current[i] = 0;
  }
  const gGHK = conductanceGHK(current, axis, false);
  const maxcond = statsPoints(gGHK, 0, gGHK.length - 1).max;
  for (let i = 0; i < gGHK.length; i++) if (axisX(axis, i) >= 0.01) gGHK[i] = maxcond;
  const perm = permeability(current, axis, false);
  // normalizeWave(wn, 0, inf, auto=1, npnts=1, rev=2): the largest of the last three points, and one either side
  const n = gGHK.length;
  const last = statsPoints(gGHK, n - 3, n - 1);
  const around = statsPoints(gGHK, last.maxRow - 1, last.maxRow + 1);
  const gNorm = gGHK.map((v) => f32(v / around.avg));
  const top = statsPoints(gNorm, 0, n - 1).max;
  const fit = fitRange(gNorm, axis, axis.start, axisX(axis, n - 1), [top, -0.03, 3.5], [false, false, false]);
  return { current, timing, gGHK, gNorm, perm, fit, axis };
}

/** subwavelist: raw minus subtraction, point by point, in float32. */
function subtract(a: Wave, b: Wave): Wave {
  const y = a.y.slice();
  for (let i = 0; i < y.length; i++) y[i] = y[i] - b.y[Math.min(i, b.y.length - 1)];
  return { y, x0: a.x0, dx: a.dx };
}

export interface ActivationInput {
  /** The activation series' current sweeps (trace 1), as Igor loaded them. */
  raw: readonly Wave[];
  /** The subtraction series (the same steps after a depolarised prepulse): the sustained current. Null: none. */
  sub: readonly Wave[] | null;
  /** Region 1: the step. Peak in [start + offset, start + offset + dur], sustained in [end - 10 ms, end]. */
  region: { start: number; dur: number; end: number };
  offset?: number;
  axis: StepAxis;
  /** The sustained current's axis: Igor read it from the subtraction series (the same steps). Default `axis`. */
  subAxis?: StepAxis;
  code?: KineticsCode;
}

export interface Activation {
  /** Peak of the transient (raw - sub), `_aPk`. */
  peak: ActivationCurve;
  /** Sustained current (the subtraction series, end of the step), `_aSS`; null without a subtraction series. */
  sustained: ActivationCurve | null;
}

/** mkp_puActSubPROC: activation of the transient (peak of raw - sub) and of the sustained current (sub, at the end). */
export function activation(input: ActivationInput): Activation {
  const tstart = input.region.start + (input.offset ?? 0);
  const twin = input.region.dur;
  const tend = input.region.end;
  if (input.code === "8a65e8b") {
    const delta = input.sub ? input.raw.map((w, i) => subtract(w, input.sub![i])) : input.raw.slice();
    const peak = updateAct2018(delta.map((w) => spikeRemover(w, 3e-6, tstart, 0.002)), tstart, tstart + twin, false, input.axis);
    const sustained = input.sub
      ? updateAct2018(input.sub.map((w) => spikeRemover(w, 3e-6, tstart, 0.002)), tend - twin, tend, true, input.subAxis ?? { start: -0.11, step: 0.01 })
      : null;
    return { peak, sustained };
  }
  const dthresh = 2e-6;
  const delta = input.sub ? input.raw.map((w, i) => subtract(w, input.sub![i])) : input.raw.slice();
  const deltaClean = delta.map((w) => spikeRemover(w, dthresh, tstart));
  const peak = updateAct(deltaClean, tstart, tstart + twin, -0.069, false, input.axis);
  let sustained: ActivationCurve | null = null;
  if (input.sub) {
    const subClean = input.sub.map((w) => spikeRemover(w, dthresh, tstart));
    sustained = updateAct(subClean, tend - 0.01, tend, -0.039, true, input.subAxis ?? input.axis);
  }
  return { peak, sustained };
}

// ---------------------------------------------------------------------------
// updateInact

/**
 * subTracesPanel: every sweep minus sweep k (1-based), the chosen sweep included (it becomes 0). With `all` false
 * (the 2018 inactivation), only the sweeps up to k.
 */
export function subtractSweep(waves: readonly Wave[], k: number, all = true): Wave[] {
  const s = waves[k - 1];
  return (all ? waves : waves.slice(0, k)).map((w) => {
    const n = Math.min(w.y.length, s.y.length);
    const y = w.y.slice(0, n);
    for (let i = 0; i < n; i++) y[i] = y[i] - s.y[i];
    return { y, x0: w.x0, dx: w.dx };
  });
}

export interface InactivationInput {
  /** The inactivation family's current sweeps (trace 1): conditioning steps, then the test pulse. */
  raw: readonly Wave[];
  /** Sweep subtracted from all (1-based): one where the test pulse finds the current fully inactivated. */
  subtractSweep: number;
  /** Region 2: the test pulse. Peak in [start + offset, start + offset + dur]. */
  region: { start: number; dur: number; end: number };
  offset?: number;
  /** The conditioning steps' axis. */
  axis: StepAxis;
  /** sInactfitBoltz2's starting V1/2: -0.05 V at e58cd6f, -0.04 V from 2020-08-01. */
  startHalf?: number;
  code?: KineticsCode;
}

export interface Inactivation {
  /** Peak current at the test pulse per conditioning step, zeroed from the first fall below 1 pA, `_iPk`. */
  current: Float32Array;
  timing: Float32Array;
  /** Normalised to the largest, `_iPk_n`. */
  norm: Float32Array;
  /** Boltzmann, all three free, `_iPk_nC` (float32 in Igor). */
  fit: BoltzmannFit;
  axis: StepAxis;
}

/** mkp_puINActSubPROC + updateInact. */
export function inactivation(input: InactivationInput): Inactivation {
  const tstart = input.region.start + (input.offset ?? 0);
  const twin = input.region.dur;
  if (input.code === "8a65e8b") {
    const subbed = subtractSweep(input.raw, input.subtractSweep, false).map((w) => spikeRemover(w, 3e-6, tstart, 0.002));
    const { value: current, timing } = measurePeak(subbed, tstart, tstart + twin, { nsmth: 5, order: 1, code: "8a65e8b" });
    const first3 = statsPoints(current, 0, 2).avg; // normalizeWave(ipwn, 0, 2)
    const norm = current.map((v) => f32(v / first3));
    const top = statsPoints(norm, 0, norm.length - 1).max;
    const fit = fitRange(norm, input.axis, -0.11, -0.04, [top, -0.06, -5], [false, false, false]);
    fit.coef = fit.coef.map(f32);
    return { current, timing, norm, fit, axis: input.axis };
  }
  const subbed = subtractSweep(input.raw, input.subtractSweep).map((w) => spikeRemover(w, 2e-6, tstart));
  const direction = input.axis.step < 0 ? -1 : 1;
  const { value, timing } = measurePeak(subbed, tstart, tstart + twin, { nsmth: 5, order: direction });
  const current = value.slice();
  // findlevel/P at 1 pA: from the crossing on (or up to it, for a decreasing series), 0
  const lv = findLevel({ y: current, x0: 0, dx: 1 }, 1e-12);
  if (lv.found) {
    const p = Math.round(lv.x);
    if (input.axis.step < 0) for (let i = 0; i <= p && i < current.length; i++) current[i] = 0;
    else for (let i = Math.max(0, p); i < current.length; i++) current[i] = 0;
  }
  const norm = normalizeToMax(current, 0);
  const s = statsPoints(norm, 0, norm.length - 1);
  let xstart = input.axis.start; // leftx
  let xend = axisX(input.axis, s.minRow);
  if (xstart > xend) { xend = xstart; xstart = axisX(input.axis, norm.length); } // rightx
  const fit = fitRange(norm, input.axis, xstart, xend, [s.max, input.startHalf ?? -0.05, -5], [false, false, false]);
  fit.coef = fit.coef.map(f32);
  return { current, timing, norm, fit, axis: input.axis };
}

// ---------------------------------------------------------------------------
// SIRI: onset of inactivation (SI) and recovery from it (RI), mkp_puSIRISubPROC + alignSteps

export interface SiriInput {
  /** The series' current sweeps (trace 1); their lengths differ with the variable interval. */
  raw: readonly Wave[];
  /** Per sweep, the time the test pulse starts (Igor's absolute VTS timing list), seconds. */
  testStart: readonly number[];
  /** Per sweep, the variable interval (Igor's relative VTS list), seconds. */
  interval: readonly number[];
  subtractSweep: number;
  /** "SI": onset (first sweep measured first); "RI": recovery (last first). */
  kind: "SI" | "RI";
  /** Region 3 (SI) or 4 (RI), from the test pulse's start: peak in [start + offset, start + offset + dur]. */
  region: { start: number; dur: number; end: number };
  offset?: number;
  code?: KineticsCode;
}

export interface Siri {
  current: Float32Array;
  timing: Float32Array;
  /** Divided by the largest (or, for a negative mean, the most negative), `_SIRI_n`. */
  norm: Float32Array;
  /** The variable interval per sweep, the first 1e-6 s if 0 (`_SIRItiming`, for a log axis). */
  interval: Float32Array;
}

/** alignSteps at e58cd6f with a timing list: x = 0 at the test pulse, kept from -0.099 s to `post`. */
export function alignOnTestPulse(w: Wave, testStart: number, post: number): Wave {
  const shifted: Wave = { y: w.y, x0: -testStart, dx: w.dx };
  return duplicateRange(shifted, -0.099, post);
}

export function siri(input: SiriInput): Siri {
  const old = input.code === "8a65e8b";
  const tstart0 = input.region.start;
  const post = old ? 0.4 : input.region.end - tstart0;
  const aligned = input.raw.map((w, i) => alignOnTestPulse(w, input.testStart[i], post));
  const subbed = subtractSweep(aligned, input.subtractSweep)
    .map((w) => (old ? spikeRemover(w, 3e-6, tstart0, 0.002) : spikeRemover(w, 2e-6, tstart0)));
  const tstart = tstart0 + (input.offset ?? 0);
  const twin = input.region.dur;
  const order = old ? -1 : input.kind === "SI" ? 1 : -1;
  const { value, timing } = measurePeak(subbed, tstart, tstart + twin, { nsmth: 11, order, code: input.code });
  const s = statsPoints(value, 0, value.length - 1);
  const normValue = old || s.avg >= 0 ? s.max : s.min;
  const norm = value.map((v) => f32(v / normValue));
  const interval = Float32Array.from(input.interval);
  if (interval[0] === 0) interval[0] = 1e-6;
  return { current: value, timing, norm, interval };
}

// ---------------------------------------------------------------------------
// The voltage axis as Igor read it

/**
 * stepStartInt as it ran from e58cd6f to b677bdd (2020-04-15 to 2020-09-22): the mean V-mon over the 5 ms before
 * `t` in sweeps 2 and 3 (not 1 and 2), each rounded to 1 mV; the first and the difference rounded to 10 mV. Gives
 * the axis Igor's 2020 results carry, one step later than the protocol's. `vmon` is trace 2 of every sweep.
 */
export function stepAxisAsIgor(vmon: readonly Wave[], t: number, sweeps: [number, number] = [2, 3]): StepAxis {
  const at = (w: Wave) => Math.round(1000 * waveStats(w, t - 0.005, t).avg) / 1000;
  const v1 = at(vmon[sweeps[0] - 1]);
  const v2 = at(vmon[sweeps[1] - 1]);
  let delta = v2 - v1;
  if (delta === 0) delta = 0.01;
  return { start: Math.round(100 * v1) / 100, step: Math.round(100 * delta) / 100 };
}

/**
 * The protocol's own axis, from the stimulus tree (hekaStim.ts): the commanded level at trace time `t` in sweeps 1
 * and 2. Use this rather than V-mon: at the far ends of a family V-mon stops short of the command (at -110 mV,
 * -102.57 mV in every 2020 cell), which moves Igor's axis whichever sweeps it reads. Null when the template does not
 * give a step at `t` in both sweeps, or the two sweeps are at the same level.
 */
export function stepAxisFromStimulus(stims: readonly SweepStimulus[], t: number): StepAxis | null {
  const level = (s: SweepStimulus | undefined) => {
    const g = s?.segments.find((g) => g.traceStart !== null && t >= g.traceStart && t < g.traceStart + g.duration);
    return g && g.from === g.to && Number.isFinite(g.from) ? g.from : null;
  };
  const v1 = level(stims[0]), v2 = level(stims[1]);
  if (v1 === null || v2 === null || v1 === v2) return null;
  return { start: v1, step: Math.round((v2 - v1) * 1e6) / 1e6 }; // to the microvolt: the levels are float64 sums
}

// The bridge, as the recording shows it: the instantaneous voltage jump at each edge of a hyperpolarising step,
// divided by the step current. A balanced bridge leaves no jump; an unbalanced one leaves I·Rs at once, before the
// membrane charges. Nothing here decides whether a bridge is balanced: it measures, and the person judges by eye from
// the overlaid edges (ApInspector's bridge view, key B). Also here: the current at a time in a sweep, and the
// threshold or peak with I·Rs taken away.
//
// The jump at an edge, for a step of I (A, relative to the current before it):
//   onset:  (mean Vm 0.08–0.2 ms after the edge − mean Vm over the 0.2 ms before it) / I
//   offset: (mean Vm 0.08–0.2 ms after the edge − mean Vm over the 0.2 ms before it) / −I
// so both are positive, in MΩ, for an unbalanced bridge. The edge is the first sample at the new level of the
// stimulus (stepOf); "after" takes the samples at 0.08 ms or later and before 0.2 ms after it (at least the next
// sample; at 20 kHz the samples 0.10 and 0.15 ms after the edge), "before" the samples in the 0.2 ms before it (at
// least one; at 20 kHz, four). A response that lags its stimulus by a sample, or a filtered jump, reads lower; a
// membrane that charges fast reads higher (20 MΩ with a 150 MΩ, 20 ms membrane reads about 21).
// Sweeps measured: a step below zero (hyperpolarising) with no AP from 5 ms before its onset to 20 ms after its end
// (the stretch the bridge view draws). An AP later than that (a rebound AP 60–120 ms after the end) does not touch
// the edges and does not exclude the sweep.

import { stepOf, sweepWaves, type ApQcSettings, type Reading, type Step } from "./apQc.ts";
import type { CcCell } from "./ccSweeps.ts";
import type { Wave } from "./igorOps.ts";
import { isSquare, sweepSpikes, type SweepSpikes } from "./spikeClass.ts";

export const JUMP_AFTER_MS: [number, number] = [0.08, 0.2];
export const JUMP_BEFORE_MS = 0.2;
/** The stretch about each edge the bridge view draws, and that must be free of APs, ms. */
export const VIEW_MS: [number, number] = [-5, 20];

function meanIdx(y: ArrayLike<number>, i1: number, i2: number): number {
  const a = Math.max(0, i1), b = Math.min(y.length - 1, i2);
  let s = 0, n = 0;
  for (let i = a; i <= b; i++) if (Number.isFinite(y[i])) (s += y[i]), n++;
  return n ? s / n : NaN;
}

/** The jump at the edge whose first sample at the new level is `edge` (an index), V: after − before. */
export function edgeJump(v: Wave, edge: number): { before: number; after: number; jump: number } {
  const rate = 1 / v.dx;
  const nb = Math.max(1, Math.round(JUMP_BEFORE_MS * 1e-3 * rate));
  let a1 = edge + Math.ceil(JUMP_AFTER_MS[0] * 1e-3 * rate - 1e-9);
  let a2 = edge + Math.ceil(JUMP_AFTER_MS[1] * 1e-3 * rate - 1e-9) - 1;
  if (a1 < edge + 1) a1 = edge + 1;
  if (a2 < a1) a2 = a1;
  const before = meanIdx(v.y, edge - nb, edge - 1);
  const after = meanIdx(v.y, a1, a2);
  return { before, after, jump: after - before };
}

export interface BridgeSweep {
  sweep: number;
  sweepNumber: number | null;
  step_pA: number;
  onset_MOhm: number;
  offset_MOhm: number;
  on: number;
  off: number;
}

/** The onset and offset jumps of one hyperpolarising step, MΩ (null when the step is not below zero). */
export function bridgeJumps(v: Wave, step: Step): { onset_MOhm: number; offset_MOhm: number } | null {
  if (!(step.amp < 0)) return null;
  const rate = 1 / v.dx;
  const iOn = Math.round((step.on - v.x0) * rate);
  const iOff = Math.round((step.off - v.x0) * rate);
  if (iOn < 1 || iOff + 2 >= v.y.length) return null;
  const on = edgeJump(v, iOn).jump / step.amp;
  const off = edgeJump(v, iOff).jump / -step.amp;
  return { onset_MOhm: on / 1e6, offset_MOhm: off / 1e6 };
}

export const median = (xs: number[]): number | null => {
  const s = xs.filter(Number.isFinite).sort((a, b) => a - b);
  if (!s.length) return null;
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** Vm about an edge, for drawing: VIEW_MS about it, with the time of its first sample relative to the edge. */
export interface EdgeTrace { y: Float32Array; t0: number; base: number; rate: number }

function edgeTrace(v: Wave, edge: number): EdgeTrace {
  const rate = 1 / v.dx;
  const i1 = Math.max(0, edge + Math.floor((VIEW_MS[0] * 1e-3) * rate));
  const i2 = Math.min(v.y.length, edge + Math.ceil((VIEW_MS[1] * 1e-3) * rate) + 1);
  const y = new Float32Array(Math.max(0, i2 - i1));
  for (let i = i1; i < i2; i++) y[i - i1] = v.y[i];
  return { y, t0: (i1 - edge) / rate, base: edgeJump(v, edge).before, rate };
}

/** One sweep of a cell, as the inspector needs it before any AP is measured. */
export interface SweepSummary {
  index: number;
  sweepNumber: number | null;
  /** null: no step in the stimulus (or no stimulus). */
  step: Step | null;
  step_pA: number | null;
  /** Whether the step is square (spikeClass.ts isSquare); null with no step. */
  square: boolean | null;
  spikes: SweepSpikes;
  /** For a hyperpolarising step with no AP near its edges. */
  bridge: (BridgeSweep & { onTrace: EdgeTrace; offTrace: EdgeTrace }) | null;
  /** Why a hyperpolarising sweep was not measured. */
  bridgeSkip: string;
}

export function sweepSummary(cell: CcCell, i: number, reading: Reading, s: ApQcSettings): SweepSummary | null {
  const w = sweepWaves(cell, i, reading);
  if (!w) return null;
  const step = w.stim ? stepOf(w.stim, w.rate, s.minStep_pA * 1e-12) : null;
  const spikes = sweepSpikes(w.v, step, s.apLevel_mV * 1e-3, s.back_ms);
  const sweepNumber = cell.sweeps[i].meta.response?.sweepNumber ?? null;
  let bridge: SweepSummary["bridge"] = null;
  let bridgeSkip = "";
  if (step && step.amp < 0) {
    const lo = step.on + VIEW_MS[0] * 1e-3, hi = step.off + VIEW_MS[1] * 1e-3;
    const near = Array.from(spikes.crossings).some((c) => c >= lo && c <= hi);
    const j = near ? null : bridgeJumps(w.v, step);
    if (near) bridgeSkip = "an AP within 5 ms before the onset to 20 ms after the end";
    else if (!j) bridgeSkip = "the step's edges are too near the sweep's ends";
    else {
      const rate = w.rate;
      bridge = {
        sweep: i, sweepNumber, step_pA: step.amp * 1e12, ...j, on: step.on, off: step.off,
        onTrace: edgeTrace(w.v, Math.round((step.on - w.v.x0) * rate)),
        offTrace: edgeTrace(w.v, Math.round((step.off - w.v.x0) * rate)),
      };
    }
  }
  const square = step && w.stim ? isSquare(w.stim, w.rate, step) : null;
  return { index: i, sweepNumber, step, step_pA: step ? step.amp * 1e12 : null, square, spikes, bridge, bridgeSkip };
}

export function cellSummary(cell: CcCell, reading: Reading, s: ApQcSettings): (SweepSummary | null)[] {
  return cell.sweeps.map((_, i) => sweepSummary(cell, i, reading, s));
}

export interface BridgeCell {
  sweeps: BridgeSweep[];
  medianOnset_MOhm: number | null;
  medianOffset_MOhm: number | null;
}

export function bridgeOfCell(sum: (SweepSummary | null)[]): BridgeCell {
  const sweeps = sum.flatMap((x) => (x?.bridge ? [x.bridge] : []));
  return { sweeps, medianOnset_MOhm: median(sweeps.map((b) => b.onset_MOhm)), medianOffset_MOhm: median(sweeps.map((b) => b.offset_MOhm)) };
}

/** The stimulus current at time t, A, relative to the current before the step: the step size during the step, and
 *  zero outside it or with no step. A spike outside the step therefore gets no correction. */
export function currentAt(step: Step | null, t: number | null): number {
  if (!step || t === null || !Number.isFinite(t)) return 0;
  return t >= step.on && t < step.off ? step.amp : 0;
}

/** V − I·Rs, mV, for V in mV, I in A and Rs in MΩ; null when either is missing. */
export function corrected(v_mV: number | null, i_A: number, rs_MOhm: number | null): number | null {
  if (v_mV === null || rs_MOhm === null || !Number.isFinite(v_mV) || !Number.isFinite(rs_MOhm)) return null;
  return v_mV - i_A * rs_MOhm * 1e6 * 1e3;
}

/** Least squares y = a + b·x; null with fewer than two distinct x. */
export function fitLine(x: number[], y: number[]): { a: number; b: number; n: number } | null {
  const n = Math.min(x.length, y.length);
  if (n < 2) return null;
  let sx = 0, sy = 0;
  for (let i = 0; i < n; i++) (sx += x[i]), (sy += y[i]);
  const mx = sx / n, my = sy / n;
  let sxx = 0, sxy = 0;
  for (let i = 0; i < n; i++) (sxx += (x[i] - mx) ** 2), (sxy += (x[i] - mx) * (y[i] - my));
  if (!(sxx > 0)) return null;
  const b = sxy / sxx;
  return { a: my - b * mx, b, n };
}

/** The first evoked AP's peak in each positive-step sweep, against the step current. */
export interface PeakPoint { sweep: number; sweepNumber: number | null; step_pA: number; k: number; peak_mV: number; peakTime: number }

export function peaksVsCurrent(sum: (SweepSummary | null)[]): PeakPoint[] {
  const out: PeakPoint[] = [];
  for (const x of sum) {
    if (!x || x.step_pA === null || !(x.step_pA > 0)) continue;
    const k = x.spikes.classes.indexOf("evoked");
    if (k < 0) continue;
    out.push({ sweep: x.index, sweepNumber: x.sweepNumber, step_pA: x.step_pA, k, peak_mV: x.spikes.peaks_mV[k], peakTime: x.spikes.peakTimes[k] });
  }
  return out;
}

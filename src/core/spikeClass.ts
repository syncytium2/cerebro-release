// Each AP of a sweep, classed by where its peak lies relative to the current step (the stimulus edges stepOf finds):
// - "evoked": during a positive step;
// - "after step": after the step's end (rebound APs, often 60–120 ms after a hyperpolarising step ends);
// - "before step": before the step's onset (spontaneous);
// - "during negative step": during a hyperpolarising step (rare; not evoked by the step);
// - "no step": the stimulus has no step (a 0 pA sweep, or a response with no stimulus): spontaneous.
// Only "evoked" APs count for rheobase. Nothing here measures a threshold: the peak is the maximum of Vm from the AP's
// rising crossing of the AP level to the next AP's crossing, or back_ms after it, whichever is first; that is where
// apAt's peak lies when the window is clipped at neighbouring APs (apInspect.ts).
// docs/adr/2026-11-14-e12c-the-ap-inspector-keeps-its-list-by-file-sha-256-in-the-brows.md (readiness additions).

import { findLevels, waveStats, type Wave } from "./igorOps.ts";
import type { Step } from "./apQc.ts";

export type SpikeClass = "evoked" | "after step" | "before step" | "during negative step" | "no step";
export const SPIKE_CLASSES: SpikeClass[] = ["evoked", "after step", "before step", "during negative step", "no step"];
/** One letter, for marks and the sweep menu. */
export const CLASS_LETTER: Record<SpikeClass, string> = { evoked: "E", "after step": "A", "before step": "B", "during negative step": "N", "no step": "S" };
/** Short words, for the sweep menu ("3 evoked, 1 after"). */
export const CLASS_SHORT: Record<SpikeClass, string> = { evoked: "evoked", "after step": "after", "before step": "before", "during negative step": "during −step", "no step": "spontaneous" };

/** The class of an AP whose peak is at `peakTime` s; `step` null when the stimulus has no step. */
export function classOf(peakTime: number, step: Step | null): SpikeClass {
  if (!step) return "no step";
  if (peakTime < step.on) return "before step";
  if (peakTime > step.off) return "after step";
  return step.amp > 0 ? "evoked" : "during negative step";
}

export interface SweepSpikes {
  /** Rising crossings of the AP level anywhere in the sweep, s. */
  crossings: Float64Array;
  peakTimes: Float64Array;
  peaks_mV: Float64Array;
  classes: SpikeClass[];
}

/** Every AP of a sweep (rising crossings of `level`, V), with its peak and class. */
export function sweepSpikes(v: Wave, step: Step | null, level: number, back_ms: number): SweepSpikes {
  const crossings = findLevels(v, level, { edge: 1 });
  const n = crossings.length;
  const peakTimes = new Float64Array(n);
  const peaks_mV = new Float64Array(n);
  const classes: SpikeClass[] = [];
  for (let k = 0; k < n; k++) {
    const end = Math.min(crossings[k] + back_ms * 1e-3, k + 1 < n ? crossings[k + 1] : Infinity, v.x0 + (v.y.length - 1) * v.dx);
    const st = waveStats(v, crossings[k], end);
    peakTimes[k] = st.maxLoc;
    peaks_mV[k] = st.max * 1e3;
    classes.push(classOf(st.maxLoc, step));
  }
  return { crossings, peakTimes, peaks_mV, classes };
}

export function classCounts(classes: SpikeClass[]): Record<SpikeClass, number> {
  const c = { evoked: 0, "after step": 0, "before step": 0, "during negative step": 0, "no step": 0 } as Record<SpikeClass, number>;
  for (const x of classes) c[x]++;
  return c;
}

/** "3 evoked, 1 after", or "no AP". */
export function classSummary(classes: SpikeClass[]): string {
  if (!classes.length) return "no AP";
  const c = classCounts(classes);
  return SPIKE_CLASSES.filter((x) => c[x]).map((x) => `${c[x]} ${CLASS_SHORT[x]}`).join(", ");
}

/** Whether a step is square: the mean current over its last quarter is within `tol` (a fraction of the step size) of
 *  the mean over its first quarter. A ramp is not (DANDI 001893's X7RAMP sweeps: stepOf takes a ramp's mean current as
 *  its size, about half the current at which the cell fired, and Allen ends each ramp soon after the first AP). */
export function isSquare(stim: Float32Array, rate: number, step: Step, tol = 0.2): boolean {
  const a = Math.max(0, Math.round(step.on * rate));
  const b = Math.min(stim.length, Math.round(step.off * rate));
  const q = Math.floor((b - a) / 4);
  if (q < 1) return true;
  const m = (x: number, y: number) => {
    let s = 0, n = 0;
    for (let i = x; i < y; i++) if (Number.isFinite(stim[i])) (s += stim[i]), n++;
    return n ? s / n : NaN;
  };
  const d = Math.abs(m(b - q, b) - m(a, a + q));
  return !(d > tol * Math.abs(step.amp));
}

/** Which sweeps may set rheobase, for a fair comparison across steps (Tony, 2026-11-15):
 *  - `squareOnly`: ramps and other non-square stimuli never count;
 *  - `window_ms`: only steps at least this long count, and only an AP whose rising crossing of the AP level falls
 *    within this long after the step onset; so a 1 s step does not win over a 500 ms one by having more time to fire.
 *    null: steps of any length, an AP anywhere in the step. */
export interface RheobaseRule {
  squareOnly: boolean;
  window_ms: number | null;
}

/** The rule in words, for the page and the copied row. */
export function ruleText(r: RheobaseRule | undefined): string {
  if (!r) return "smallest positive step with an evoked AP";
  const shape = r.squareOnly ? "square steps" : "steps of any shape";
  return r.window_ms === null
    ? `smallest of the ${shape} (any length) with an evoked AP`
    : `smallest of the ${shape} at least ${r.window_ms} ms long with an evoked AP within ${r.window_ms} ms of the onset`;
}

/** What rheobaseAp needs of a sweep. `step`, `square` and `crossings` are needed only with a rule. */
export interface RheobaseSweep {
  step_pA: number | null;
  classes: SpikeClass[];
  step?: Step | null;
  square?: boolean | null;
  crossings?: Float64Array;
}

/** Why a positive-step sweep with an evoked AP did not count under the rule; "" when it counts. */
export function rheobaseExcluded(s: RheobaseSweep, rule: RheobaseRule | undefined): "" | "not square" | "shorter than the window" | "AP after the window" {
  if (!rule) return "";
  if (rule.squareOnly && s.square === false) return "not square";
  if (rule.window_ms !== null && s.step) {
    const w = rule.window_ms * 1e-3;
    // a sample's slack: stepOf's edges are whole samples
    if (s.step.off - s.step.on < w - 1e-4) return "shorter than the window";
    const k = s.classes.indexOf("evoked");
    const c = s.crossings?.[k];
    if (c !== undefined && c - s.step.on > w) return "AP after the window";
  }
  return "";
}

/** The rheobase AP: the first evoked AP of the smallest positive step that has one (the earliest such sweep when two
 *  have the same step), among the sweeps the rule lets count. Rebound and spontaneous APs never count. Null when no
 *  sweep has an evoked AP that counts. With no rule, every positive step counts (the readiness rule of 2026-11-14). */
export function rheobaseAp(sweeps: RheobaseSweep[], rule?: RheobaseRule): { sweep: number; k: number } | null {
  let best: { sweep: number; k: number } | null = null;
  sweeps.forEach((s, i) => {
    if (s.step_pA === null || !(s.step_pA > 0)) return;
    const k = s.classes.indexOf("evoked");
    if (k < 0) return;
    if (rheobaseExcluded(s, rule)) return;
    if (!best || s.step_pA < sweeps[best.sweep].step_pA!) best = { sweep: i, k };
  });
  return best;
}

/** How many positive-step sweeps with an evoked AP the rule left out, by reason: for the page to say. */
export function rheobaseLeftOut(sweeps: RheobaseSweep[], rule: RheobaseRule | undefined): Record<string, number> {
  const out: Record<string, number> = {};
  for (const s of sweeps) {
    if (s.step_pA === null || !(s.step_pA > 0) || s.classes.indexOf("evoked") < 0) continue;
    const why = rheobaseExcluded(s, rule);
    if (why) out[why] = (out[why] ?? 0) + 1;
  }
  return out;
}

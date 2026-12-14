// What the detection page needs besides the detector: a quick detection on the
// stretch of trace being looked at, and a way to draw millions of points.
//
// The preview is for tuning by eye. It runs the same detectEvents on a slice of
// the trace, so near the slice's ends it can differ from a run on the whole
// series (smoothing has less to work with, and the spacing rule has no memory
// of events before the slice). The slice is taken wider than the view by a
// margin to keep that out of sight. The result of record is always a run on
// the whole series.

import { detectEvents, featuresAt, toSI, type DetectParams, type DetectedEvent, type Decision } from "./detect.ts";
import { waveStats, x2pnt, type Wave } from "./igorOps.ts";

export interface PreviewResult {
  /** The view asked for, s. */
  t1: number;
  t2: number;
  /** Accepted events whose peak lies in the view, with times on the series' own axis. */
  events: DetectedEvent[];
  /** Every derivative threshold crossing in the view and what became of it. */
  /**
   * For a crossing turned away at the peak or the area test, what was measured: the peak from baseline (A) on
   * the smoothed trace and the area (A s), by the detector's own measurement (featuresAt) on the slice.
   */
  candidates: { time: number; decision: Decision | null; relPeak?: number; area?: number }[];
  /** The smoothed derivative over the slice, x0 on the series' axis. */
  derivative: Wave;
  /** Mean of the raw trace over the first baseDuration of the view: Igor's blue line. */
  baseline: number;
}

const TIME_FIELDS = ["derivTime", "peakTime", "baseStart", "baseEnd", "t50riseTime", "rise50Time", "fall50Time", "fall90Time", "fall10Time"] as const;

export function previewDetect(raw: Wave, t1: number, t2: number, params: DetectParams, margin_s = 0.1): PreviewResult {
  const n = raw.y.length;
  const p0 = Math.max(0, x2pnt(raw, t1 - margin_s));
  const p1 = Math.min(n - 1, x2pnt(raw, t2 + margin_s));
  const offset = raw.x0 + p0 * raw.dx;
  // detectEvents measures time from the start of what it is given
  const slice: Wave = { y: raw.y.subarray(p0, p1 + 1), x0: 0, dx: raw.dx };
  const r = detectEvents(slice, params);
  const events = r.events
    .map((e) => {
      const shifted = { ...e };
      for (const k of TIME_FIELDS) shifted[k] = e[k] + offset;
      return shifted;
    })
    .filter((e) => e.peakTime >= t1 && e.peakTime <= t2);
  const candidates: PreviewResult["candidates"] = [];
  for (let i = 0; i < r.levels.length; i++) {
    const time = r.levels[i] + offset;
    if (!(time >= t1 && time <= t2)) continue;
    const decision = r.decisions[i];
    if (decision === 2 || decision === 3) {
      const m = featuresAt(slice, r.smoothed, r.derivative, r.levels[i], toSI(params), slice.dx * slice.y.length).ev;
      candidates.push({ time, decision, relPeak: m.relPeak, area: m.area });
    } else candidates.push({ time, decision });
  }
  const baseline = waveStats(raw, t1, t1 + params.baseDuration_ms * 1e-3).avg;
  return { t1, t2, events, candidates, derivative: { ...r.derivative, x0: offset }, baseline };
}

/**
 * The lowest and highest sample in each of `columns` equal stretches of time
 * between t1 and t2: what to draw when there are more points than pixels.
 * A column with no sample in it holds NaN.
 */
export function minMaxColumns(w: Wave, t1: number, t2: number, columns: number): { min: Float64Array; max: Float64Array } {
  const min = new Float64Array(columns).fill(NaN);
  const max = new Float64Array(columns).fill(NaN);
  const n = w.y.length;
  const span = t2 - t1;
  if (!(span > 0) || columns <= 0 || n === 0) return { min, max };
  const first = Math.max(0, Math.ceil((t1 - w.x0) / w.dx));
  const last = Math.min(n - 1, Math.floor((t2 - w.x0) / w.dx));
  for (let p = first; p <= last; p++) {
    const c = Math.min(columns - 1, Math.floor(((w.x0 + p * w.dx - t1) / span) * columns));
    const v = w.y[p];
    if (v !== v) continue; // a NaN sample must not wipe what the column already holds
    if (!(v >= min[c])) min[c] = v;
    if (!(v <= max[c])) max[c] = v;
  }
  return { min, max };
}

/** Events lost and gained between two runs on the same series, matched on peak time. */
export function compareRuns(before: readonly DetectedEvent[], after: readonly DetectedEvent[]): { lost: DetectedEvent[]; gained: DetectedEvent[] } {
  const was = new Set(before.map((e) => e.peakTime));
  const now = new Set(after.map((e) => e.peakTime));
  return { lost: before.filter((e) => !now.has(e.peakTime)), gained: after.filter((e) => !was.has(e.peakTime)) };
}

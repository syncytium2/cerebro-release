// What the viewer beside the review grid shows of a series' standing events:
// the average event, and each measure as a cumulative distribution.
//
// Two averages. `averageEvent`, which the viewer shows, is the mean of the
// recorded trace about one time per event, each with a baseline taken off. That
// time is chosen (Tony, 2026-12-10: "toggleable for peak or t50rise aligned"):
//   - "peak": the peak (smoothed trace's extreme); each event's own baseline. It
//     is NOT Igor's: it reproduced the `_ave` Igor stored for 20260303a series 1
//     only to within about 9 % of its peak (2026-11-13).
//   - "rise50": the 50% rise crossing on the raw trace (`t50riseTime`), to the
//     nearest sample; each event's own baseline. Events with none are left out.
//   - "maxRise": Igor's alignment, the steepest point of the rise as
//     recalculateAverages5 finds it again on each event's own cut (`igorRealign`),
//     with Igor's baseline window before it. With the grid's window equal to the
//     trace offset and duration, this is Igor's average up to float32 rounding.
//
// `igorAverageEvent` is Igor's own (recalculateAverages5), read from the Igor
// code on 2026-12-09: it re-aligns each event on the derivative of its own cut
// of the raw trace. It agrees with the `_ave` and `_nave` Igor stored for five
// PSC series to within 2.4e-7 of the average's peak (float32 rounding;
// detect.psc.oracle.test.ts, docs/parity.md).

import type { DetectParams } from "./detect.ts";
import { differentiate, smoothBox, waveStats, x2pnt, type Wave } from "./igorOps.ts";

/** Duplicate/R=(x1, x2): the points nearest x1 to x2, a copy in the source's type; x0 the first point's x. */
function duplicateRange(w: Wave, x1: number, x2: number): Wave {
  let p0 = x2pnt(w, x1);
  let p1 = x2pnt(w, x2);
  if (p0 > p1) [p0, p1] = [p1, p0];
  return { y: w.y.slice(p0, p1 + 1), x0: w.x0 + p0 * w.dx, dx: w.dx };
}

/** What each event of an average is lined up on. */
export type AverageAlign = "peak" | "rise50" | "maxRise";
export const ALIGN_LABEL: Record<AverageAlign, string> = { peak: "peak", rise50: "50% rise", maxRise: "max rise (Igor)" };

/** The settings Igor's re-alignment and baseline need ("maxRise"), s. */
export interface MaxRiseSettings {
  windowSearch_s: number;
  baseOffset_s: number;
  baseDuration_s: number;
  traceOffset_s: number;
  traceDuration_s: number;
  sign: -1 | 1;
}

export interface AverageEvent {
  /** The mean trace, baseline taken off, A; x0 is minus the time before the alignment time. */
  wave: Wave;
  /** Events averaged. */
  n: number;
  /** Events left out because their window runs past an end of the series. */
  cut: number;
  /** Events left out because they have no time to align on (no 50% rise crossing, say). */
  unaligned?: number;
}

/** An event as the average needs it; the times not given are NaN. */
export interface AverageInput {
  peakTime: number;
  baseline: number;
  t50riseTime?: number;
  derivTime?: number;
}

/**
 * Igor's alignment of one event (addEventToAvg, steps 1 and 2 of igorAverageEvent): the raw trace from
 * derivTime - traceOffset to derivTime + traceDuration cut out, differentiated, box-smoothed over 3 points; the
 * derivative extreme within one window search either side of derivTime. Also Igor's baseline there: the mean of the
 * raw trace from (time - baseOffset - baseDuration) to (time - baseOffset).
 */
export function igorRealign(raw: Wave, derivTime: number, p: MaxRiseSettings): { time: number; baseline: number } {
  const first = duplicateRange(raw, derivTime - p.traceOffset_s, derivTime + p.traceDuration_s);
  const s = waveStats(smoothBox(differentiate(first), 3), derivTime - p.windowSearch_s, derivTime + p.windowSearch_s);
  const time = p.sign < 0 ? s.minLoc : s.maxLoc;
  const baseline = waveStats(raw, time - p.baseDuration_s - p.baseOffset_s, time - p.baseOffset_s).avg;
  return { time, baseline };
}

/**
 * The mean of the trace from `before_s` before each event's alignment time to `after_s` after it, a baseline
 * subtracted from each first (see the header for the three alignments). Null when no event could be averaged.
 * "maxRise" needs `maxRise`; an event with no derivative peak time is searched for about its peak.
 */
export function averageEvent(
  raw: Wave,
  events: readonly AverageInput[],
  before_s: number,
  after_s: number,
  align: AverageAlign = "peak",
  maxRise?: MaxRiseSettings,
): AverageEvent | null {
  const nb = Math.round(before_s / raw.dx);
  const na = Math.round(after_s / raw.dx);
  const len = nb + na + 1;
  const sum = new Float64Array(len);
  let n = 0;
  let cut = 0;
  let unaligned = 0;
  for (const e of events) {
    let time = e.peakTime;
    let base = e.baseline;
    if (align === "rise50") {
      time = e.t50riseTime ?? NaN;
    } else if (align === "maxRise") {
      if (!maxRise) throw new Error("averageEvent: the max-rise alignment needs Igor's settings");
      const centre = Number.isFinite(e.derivTime) ? e.derivTime! : e.peakTime;
      if (Number.isFinite(centre)) ({ time, baseline: base } = igorRealign(raw, centre, maxRise));
      else time = NaN;
    }
    if (!Number.isFinite(time)) {
      unaligned++;
      continue;
    }
    const at = Math.round((time - raw.x0) / raw.dx);
    const p0 = at - nb;
    if (!(p0 >= 0) || p0 + len > raw.y.length) {
      cut++;
      continue;
    }
    if (base !== base) base = 0;
    for (let i = 0; i < len; i++) sum[i] += raw.y[p0 + i] - base;
    n++;
  }
  if (n === 0) return null;
  for (let i = 0; i < len; i++) sum[i] /= n;
  return { wave: { y: sum, x0: -nb * raw.dx, dx: raw.dx }, n, cut, unaligned };
}

/** The three alignments' averages of the same events; "maxRise" is null without Igor's settings. */
export type AverageSet = Record<AverageAlign, AverageEvent | null>;

export function averageAllWays(raw: Wave, events: readonly AverageInput[], before_s: number, after_s: number, maxRise?: MaxRiseSettings): AverageSet {
  return {
    peak: averageEvent(raw, events, before_s, after_s, "peak"),
    rise50: averageEvent(raw, events, before_s, after_s, "rise50"),
    maxRise: maxRise ? averageEvent(raw, events, before_s, after_s, "maxRise", maxRise) : null,
  };
}

/** Igor's re-alignment settings from detection's. */
export function maxRiseOf(p: DetectParams): MaxRiseSettings {
  return {
    windowSearch_s: p.windowSearch_ms * 1e-3, baseOffset_s: p.baseOffset_ms * 1e-3, baseDuration_s: p.baseDuration_ms * 1e-3,
    traceOffset_s: p.traceOffset_ms * 1e-3, traceDuration_s: p.traceDuration_ms * 1e-3, sign: p.sign,
  };
}

/** What the average needs of an event, as a plain object for the worker. */
export const averageInput = (e: AverageInput): AverageInput => ({ peakTime: e.peakTime, baseline: e.baseline, t50riseTime: e.t50riseTime, derivTime: e.derivTime });

export interface IgorAverage {
  /** The average event (Igor's `_ave`), baseline taken off; x0 is minus the trace offset. */
  ave: Wave;
  /** The average divided by its own extreme (`_nave`): -ave/min for inward events, ave/max for outward. */
  nave: Wave;
  /** Events added. */
  n: number;
}

/**
 * Igor's average event: recalculateAverages5 -> addEventsToAvg -> addEventToAvg and storeAvgEvent
 * (psnsnav3_2maxrise.ipf, coding-project 65e61e9; addEventToAvg as Amanda Gibson revised it on 2024-05-18,
 * with includeOffsetInTraceDur off, its default).
 *
 * For each event whose average-list code is above 0 (1 automatic, 2 or 3 by hand), in list order:
 *   1. Skipped unless derivTime + traceDuration is before the end of the series.
 *   2. The raw trace from derivTime - traceOffset to derivTime + traceDuration is cut out (Duplicate/R), differentiated,
 *      box-smoothed over 3 points, and the derivative extreme within one window search either side of derivTime is
 *      the event's new time. A second alignment: detection's derivative is pre-smoothed, this one is not.
 *   3. The raw trace from the new time - traceOffset to the new time + traceDuration is cut out again, and the mean of
 *      the raw trace from (new time - baseOffset - baseDuration) to (new time - baseOffset) is subtracted.
 *   4. The first cut becomes the sum, each later one is added point by point (Igor's wave arithmetic: point i of the
 *      sum takes point i of the cut, a shorter cut repeating its last point), and the sum is divided by the count.
 * Igor's waves here are float32, so each stored step is rounded to float32 when the raw trace is float32.
 *
 * `derivTimes` and `codes` are Igor's `_dtb` and `_avel`, one per event in the list. Times in s. `duration` is
 * the series' length as Igor's getRawWaveDuration reads it: the raw wave's DURATION note, else points times dx.
 */
export function igorAverageEvent(
  raw: Wave,
  derivTimes: ArrayLike<number>,
  codes: ArrayLike<number>,
  p: MaxRiseSettings,
  duration = raw.y.length * raw.dx,
): IgorAverage | null {
  const r = raw.y instanceof Float32Array ? Math.fround : (x: number) => x;
  let sum: Float32Array | Float64Array | null = null;
  let n = 0;
  for (let k = 0; k < codes.length; k++) {
    if (!(codes[k] > 0)) continue;
    const dtb = derivTimes[k];
    if (!(dtb + p.traceDuration_s < duration)) continue;
    const { time: at, baseline: base } = igorRealign(raw, dtb, p);
    const y = duplicateRange(raw, at - p.traceOffset_s, at + p.traceDuration_s).y;
    for (let i = 0; i < y.length; i++) y[i] = r(y[i] - base);
    if (sum === null) {
      sum = y;
    } else {
      const last = y.length - 1;
      for (let i = 0; i < sum.length; i++) sum[i] = r(sum[i] + y[Math.min(i, last)]);
    }
    n++;
  }
  if (sum === null) return null;
  for (let i = 0; i < sum.length; i++) sum[i] = r(sum[i] / n);
  const ave: Wave = { y: sum, x0: -p.traceOffset_s, dx: raw.dx };
  const st = waveStats(ave);
  const nave = sum.slice();
  for (let i = 0; i < nave.length; i++) nave[i] = r(p.sign === -1 ? -sum[i] / st.min : sum[i] / st.max);
  return { ave, nave: { y: nave, x0: ave.x0, dx: ave.dx }, n };
}

export interface Cumulative {
  /** The values in ascending order; value i is reached by (i + 1) / n of the events. */
  sorted: number[];
  median: number;
}

/** A cumulative distribution of the values that are numbers; null when there are none. */
export function cumulative(values: readonly number[]): Cumulative | null {
  const sorted = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  const mid = sorted.length >> 1;
  return { sorted, median: sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2 };
}

/** Intervals between successive events, from their peak times in ascending order, s. */
export function intervals(peakTimes: readonly number[]): number[] {
  const out: number[] = [];
  for (let i = 1; i < peakTimes.length; i++) out.push(peakTimes[i] - peakTimes[i - 1]);
  return out;
}

// What the smart-concatenate display needs beyond the event times: each event
// cut out of its series, and the events counted in bins with the bins that
// touch a gap marked.
//
// Igor: smartConc (JP_smart_conc_vAGG.ipf:28) builds the cut-outs (_scx, _scy),
// and the panel (JP_smartConcInt_vAGG.ipf:1090) makes the histogram and
// highlights the bins that intersect a gap. There is no stored Igor output for
// either here, so nothing below is claimed to match Igor to the digit; the
// tests are by hand.
//
// A cut-out is kept wider than it is shown, so the width can be changed
// without reading the recording again.

import type { Wave } from "./igorOps.ts";

/** Igor's `basedur`: the stretch at the start of a cut-out whose mean is taken as its baseline, s. */
export const CUT_BASELINE_S = 0.0005;

export interface EventCut {
  /** Peak time within the series, s. */
  peakTime: number;
  /** Point number, in the series, of the first sample kept. */
  p0: number;
  /** The samples as recorded. */
  y: Float32Array;
}

/** Igor's x2pnt: the nearest point, halves away from zero. */
const pointOf = (w: { x0: number; dx: number }, x: number) => Math.round((x - w.x0) / w.dx);

/** Each event with `reach_s` of trace on either side, clipped to the series. */
export function cutEvents(w: Wave, peakTimes: ArrayLike<number>, reach_s: number): EventCut[] {
  const out: EventCut[] = [];
  const last = w.y.length - 1;
  for (let i = 0; i < peakTimes.length; i++) {
    const t = peakTimes[i];
    const a = Math.max(0, pointOf(w, t - reach_s));
    const b = Math.min(last, pointOf(w, t + reach_s));
    out.push({ peakTime: t, p0: a, y: b >= a ? Float32Array.from(w.y.subarray(a, b + 1)) : new Float32Array(0) });
  }
  return out;
}

export interface CutWindow {
  /** Time of the first sample, in the series, s. */
  t0: number;
  /** The samples from `pre_s` before the peak to `post_s` after it, baseline subtracted. */
  y: Float32Array;
  min: number;
  max: number;
}

/**
 * The part of a cut-out that is shown: from `pre_s` before the peak to
 * `post_s` after, minus the mean of its first half millisecond (Igor's
 * `wavestats/R=(peak-pre, peak-pre+basedur)`, then `event_yw -= V_avg`).
 * Igor also blanks the first point so its graph does not join one event to the
 * next; here the events are drawn separately and every point is kept.
 */
export function cutWindow(c: EventCut, w: { x0: number; dx: number }, pre_s: number, post_s: number): CutWindow | null {
  const end = c.p0 + c.y.length - 1;
  const a = Math.max(c.p0, pointOf(w, c.peakTime - pre_s));
  const b = Math.min(end, pointOf(w, c.peakTime + post_s));
  if (b < a) return null;
  const baseEnd = Math.min(b, Math.max(a, pointOf(w, c.peakTime - pre_s + CUT_BASELINE_S)));
  let sum = 0;
  for (let p = a; p <= baseEnd; p++) sum += c.y[p - c.p0];
  const baseline = sum / (baseEnd - a + 1);
  const y = new Float32Array(b - a + 1);
  let min = Infinity;
  let max = -Infinity;
  for (let p = a; p <= b; p++) {
    const v = c.y[p - c.p0] - baseline;
    y[p - a] = v;
    if (y[p - a] < min) min = y[p - a];
    if (y[p - a] > max) max = y[p - a];
  }
  return { t0: w.x0 + a * w.dx, y, min, max };
}

export type GapTouch = "none" | "part" | "all";

export interface BinnedEvents {
  binSize_s: number;
  /** Events in each bin. Bin i covers [i x binSize, (i + 1) x binSize). */
  counts: number[];
  /** Whether a gap overlaps the bin: its count is low for the time not recorded. */
  gap: GapTouch[];
  /** Time actually recorded within each bin, s. The last bin may run past the end. */
  recorded_s: number[];
}

/**
 * Events counted in bins from t = 0: Igor's `Histogram /B={0, binsize, ceil(duration/binsize)}`.
 * `gapStarts` and `gapEnds` are smart conc's. Gaps shorter than `minGap_s` are
 * ignored, as the panel's "Gap size" does for its display.
 */
export function binEvents(
  times: ArrayLike<number>,
  duration: number,
  binSize_s: number,
  gapStarts: readonly number[],
  gapEnds: readonly number[],
  minGap_s = 0,
): BinnedEvents {
  if (!(binSize_s > 0)) throw new Error("binEvents: the bin size must be a positive number of seconds");
  const n = Math.max(0, Math.ceil(duration / binSize_s));
  const counts = new Array<number>(n).fill(0);
  for (let i = 0; i < times.length; i++) {
    const b = Math.floor(times[i] / binSize_s);
    if (b >= 0 && b < n) counts[b]++;
  }
  const gap = new Array<GapTouch>(n).fill("none");
  const recorded_s = counts.map((_, i) => Math.max(0, Math.min(duration, (i + 1) * binSize_s) - i * binSize_s));
  gapStarts.forEach((gs, k) => {
    const ge = gapEnds[k];
    if (!(ge - gs > 0) || ge - gs < minGap_s) return;
    for (let i = Math.max(0, Math.floor(gs / binSize_s)); i < n && i * binSize_s < ge; i++) {
      const lo = Math.max(gs, i * binSize_s);
      const hi = Math.min(ge, (i + 1) * binSize_s, duration);
      if (hi > lo) recorded_s[i] -= hi - lo;
    }
  });
  for (let i = 0; i < n; i++) {
    const whole = Math.min(duration, (i + 1) * binSize_s) - i * binSize_s;
    // a sliver left by rounding is not recording
    if (recorded_s[i] <= 1e-9 * binSize_s) {
      recorded_s[i] = 0;
      gap[i] = "all";
    } else if (recorded_s[i] < whole - 1e-9 * binSize_s) gap[i] = "part";
  }
  return { binSize_s, counts, gap, recorded_s };
}

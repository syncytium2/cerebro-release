// A saved review, rebuilt. The spike file holds the events that stood after
// review, not the ones turned down, so the review is recovered by detecting
// the series again with the settings the file names and comparing the two
// lists: a detected event the file does not hold was turned down, and an event
// the file holds that detection does not give was added by hand.
//
// This rests on the detector giving the same events for the same settings
// (ADR f90a). The file's own counts of rejected and added events are the
// check: where the rebuilt review does not give them, the caller is told and
// nothing is guessed.
//
// Not Igor's code: Igor deleted a rejected event and kept no record of it.

import type { DetectedEvent, DetectParams } from "./detect.ts";
import type { Wave } from "./igorOps.ts";
import { addEventInSeries, averageTags, reviewedEvents, withAdded, type SeriesReview } from "./review.ts";
import { eventAtTime, mergeRuns, SAME_EVENT_S } from "./runs.ts";
import type { SpikeFile } from "./spikeFile.ts";

/** Each joined series' saved event times, on the series' own clock (from the start of the series), s. */
export function savedSeriesTimes(file: Pick<SpikeFile, "times" | "series" | "n">): number[][] {
  const total = file.series.reduce((n, s) => n + s.events, 0);
  if (total !== file.times.length) {
    throw new Error(`spike file: its series hold ${total} events but it lists ${file.times.length} times`);
  }
  let at = 0;
  return file.series.map((s) => {
    const times = file.times.slice(at, at + s.events).map((t) => t - s.offset_s);
    at += s.events;
    return times;
  });
}

/** The file's average list split by series, on each series' clock; null when the file has no average list. */
export function savedSeriesAverage(file: Pick<SpikeFile, "series" | "average">): number[][] | null {
  if (!file.average) return null;
  const out: number[][] = file.series.map(() => []);
  for (const t of file.average.times) {
    // the last series that starts at or before the time
    let i = -1;
    file.series.forEach((s, k) => { if (s.offset_s <= t) i = k; });
    if (i < 0) throw new Error(`spike file: the average holds a time (${t} s) before its first series`);
    out[i].push(t - file.series[i].offset_s);
  }
  return out;
}

export interface RebuiltSeries {
  /** Peak times, as the detector gives them, of detected events the file does not hold: turned down. */
  rejected: number[];
  /** Saved times, on the series' clock, that no detected event matches: added by hand. */
  added: number[];
  /** Detected events the file holds. */
  kept: number;
}

/**
 * One series' review from its detected peak times and its saved times, both
 * ascending and on the series' clock. Times within `tolerance_s` are one event.
 */
export function rebuildSeries(detected: readonly number[], saved: readonly number[], tolerance_s = SAME_EVENT_S): RebuiltSeries {
  const out: RebuiltSeries = { rejected: [], added: [], kept: 0 };
  for (const e of mergeRuns([detected, saved], tolerance_s)) {
    if (e.inRun[0] && e.inRun[1]) out.kept++;
    else if (e.inRun[0]) out.rejected.push(e.time);
    else out.added.push(e.time);
  }
  return out;
}

export interface RebuiltCheck {
  rejected: number;
  added: number;
  /** null when the file does not record its counts (times taken from Igor). */
  agrees: boolean | null;
  /** What differs, in words; empty when it agrees or the file does not say. */
  differences: string[];
}

/** The rebuilt series' totals against the counts the file recorded when it was saved. */
export function checkRebuilt(series: readonly RebuiltSeries[], review: SpikeFile["review"]): RebuiltCheck {
  const rejected = series.reduce((n, s) => n + s.rejected.length, 0);
  const added = series.reduce((n, s) => n + s.added.length, 0);
  if (review.reviewed === null) return { rejected, added, agrees: null, differences: [] };
  const differences: string[] = [];
  if (rejected !== review.rejected) differences.push(`${rejected} events come out as turned down, and the file says ${review.rejected}`);
  if (added !== review.added) differences.push(`${added} events come out as added by hand, and the file says ${review.added}`);
  return { rejected, added, agrees: differences.length === 0, differences };
}

/** The settings a series of the file was detected with, and what they were called; null when the file does not say. */
export function seriesSettings(file: Pick<SpikeFile, "series" | "detection">, i: number): { params: DetectParams; preset: string; overrides: Partial<Record<keyof DetectParams, number>> } | null {
  const s = file.series[i];
  // from 2026-11-16 each series says for itself
  if (s.record) return s.record.settings ? { params: s.record.settings, preset: s.record.preset, overrides: s.record.overrides } : null;
  if (s.settings) return { params: s.settings, preset: s.preset ?? "saved settings", overrides: {} };
  if (s.runs || !file.detection?.settings) return null;
  return { params: file.detection.settings, preset: file.detection.preset ?? "saved settings", overrides: file.detection.overrides ?? {} };
}

/**
 * The rebuilt review against the times the file recorded, series by series, for files that record them
 * (`series[i].record`, from 2026-11-16): the same events turned down and the same added, each within `tolerance_s`.
 * null when the file does not record the times; then only the counts can be checked (checkRebuilt).
 */
export function checkRecordedTimes(series: readonly RebuiltSeries[], file: Pick<SpikeFile, "series">, tolerance_s = SAME_EVENT_S): string[] | null {
  if (file.series.length === 0 || file.series.some((s) => !s.record)) return null;
  const out: string[] = [];
  const unmatched = (a: readonly number[], b: readonly number[]) => a.filter((t) => !b.some((u) => Math.abs(u - t) <= tolerance_s));
  file.series.forEach((s, i) => {
    const r = s.record!;
    const got = series[i] ?? { rejected: [], added: [], kept: 0 };
    for (const [what, now, then] of [["turned down", got.rejected, r.rejected_s], ["added by hand", got.added, r.added_s]] as const) {
      const extra = unmatched(now, then);
      const missing = unmatched(then, now);
      if (extra.length || missing.length) {
        out.push(`series ${s.series}: ${extra.length ? `${extra.length} come out as ${what} that the file does not list (first at ${extra[0].toFixed(4)} s)` : ""}` +
          `${extra.length && missing.length ? "; " : ""}${missing.length ? `${missing.length} the file lists as ${what} do not (first at ${missing[0].toFixed(4)} s)` : ""}`);
      }
    }
  });
  return out;
}

export interface RestoredSeries {
  review: SeriesReview;
  rebuilt: RebuiltSeries;
  /** Added events measured again at their saved time, and those that could only be placed at it. */
  measured: number;
  placed: number;
}

/**
 * One series' review as it was saved: the detector's events the file lacks are
 * turned down, and each saved time detection does not give is measured again
 * as an added event. Where measuring does not land on the saved time (or the
 * rule that places an added event refuses it), the event is put at the saved
 * time with only what is needed to draw it (runs.ts eventAtTime).
 *
 * `average` is the file's average list for this series, on the series' clock;
 * null when the file has none. The rule's choice is compared with it, and the
 * differences come back as the person's overrides.
 */
export function restoreSeries(
  raw: Wave,
  detected: readonly DetectedEvent[],
  saved: readonly number[],
  params: DetectParams,
  opts: { confirmed: boolean; duration_s: number; average: readonly number[] | null; tolerance_s?: number },
): RestoredSeries {
  const tol = opts.tolerance_s ?? SAME_EVENT_S;
  const rebuilt = rebuildSeries(detected.map((e) => e.peakTime), saved, tol);
  let review: SeriesReview = { rejected: rebuilt.rejected, added: [], confirmed: false };
  let measured = 0;
  let placed = 0;
  for (const t of rebuilt.added) {
    const r = addEventInSeries(raw, t, params, reviewedEvents(detected, review));
    if (r.added && Math.abs(r.event.peakTime - t) <= tol) {
      review = withAdded(review, r.event);
      measured++;
    } else {
      review = withAdded(review, eventAtTime(raw, t));
      placed++;
    }
  }
  if (opts.average) {
    const tags = averageTags(detected, review, params.traceDuration_ms * 1e-3, opts.duration_s);
    const standing = [...tags.keys()].sort((a, b) => a - b);
    const inFile = new Set<number>();
    for (const e of mergeRuns([standing, opts.average], tol)) if (e.inRun[0] && e.inRun[1]) inFile.add(e.time);
    const averageIn: number[] = [];
    const averageOut: number[] = [];
    for (const t of standing) {
      const rule = tags.get(t)!.inAverage;
      if (rule && !inFile.has(t)) averageOut.push(t);
      if (!rule && inFile.has(t)) averageIn.push(t);
    }
    if (averageIn.length || averageOut.length) review = { ...review, averageIn, averageOut };
  }
  return { review: { ...review, confirmed: opts.confirmed }, rebuilt, measured, placed };
}

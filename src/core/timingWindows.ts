// The analysis windows of the calcium-imaging analysis, so the loose-patch firing analysis scores the same stretch
// of each recording as interface2 does (Tony, 2026-12-03).
//
// Port of interface2's if2_region_windows.m and if2_pair_windows.m (both unchanged since b3b60dc7, 2026-11-05);
// the spec is interface2's docs/timing_convention.md. Ported from the rules as interface2 stated them on
// 2026-12-03, not from the MATLAB source; the test is interface2's shipped output (timingWindows.oracle.test.ts).
//
// A period is what happened, from db4's exp_timing (minutes there, seconds here). A window is the part of a period
// that is scored. They are kept apart, as the convention requires: a window never replaces its period.
//
// Times are on the imaging clock: 0 is the first imaging frame, and a spike file's t = 0 is the same moment.
//
// The rules.
// - Periods are chronological and contiguous, and the first (baseline) starts at 0. A violation is an error.
// - A period whose end is open (db4 "inf") ends at the imaging recording's end, which the caller must give.
// - "20 min" (long_window_20):
//   - baseline: the last min(length, 1200 s), counted back from its end;
//   - a treatment: from its own start + 120 s (the wash-in), forward, at most 1200 s, and never past its end;
//   - high K+ (the period's name contains "hi", any case): the period as it is, no delay, no cap;
//   - flags, nothing dropped: meetsFloor = window >= 900 s (high K+ exempt: null); tooShort = window < 240 s.
// - "pairs5": W = 300 s, delay 120 s.
//   - base_last5, t1_first5, t2_first5: the 20-min rule on periods 1, 2 and 3 with both caps at 300 s;
//   - t1_last5: [treat1 end - 300, treat1 end], never starting before treat1 start + 120;
//   - pair 1 = base_last5 -> t1_first5; pair 2 = t1_last5 -> t2_first5, only when a third period exists and is
//     not high K+;
//   - overlap when t1_first5 and t1_last5 share time; tooShort when a window is < 240 s.

export interface PeriodInput {
  label: string;
  /** s from the imaging start. */
  start: number;
  /** s from the imaging start; Infinity for an open end. */
  end: number;
}

export interface Period {
  label: string;
  start: number;
  end: number;
}

export interface RegionWindowSettings {
  /** Longest baseline window, s. */
  baselineCap: number;
  /** Longest treatment window, s. */
  treatmentCap: number;
  /** Wash-in left out at the start of each treatment, s. */
  solutionDelay: number;
  /** A window at least this long meets the floor, s. */
  floor: number;
  /** A window shorter than this is too short, s. */
  tooShort: number;
}

/** if2_region_windows' defaults, "aCa5z long_window_20". */
export const LONG_WINDOW_20: RegionWindowSettings = { baselineCap: 1200, treatmentCap: 1200, solutionDelay: 120, floor: 900, tooShort: 240 };

export interface Window {
  /** The period's name, as db4 gives it. */
  label: string;
  /** 0 for baseline, then 1, 2 ... in order. */
  periodIndex: number;
  periodStart: number;
  periodEnd: number;
  start: number;
  end: number;
  isHighK: boolean;
  /** null for high K+, which is exempt. */
  meetsFloor: boolean | null;
  tooShort: boolean;
}

const TOLERANCE = 1e-9;

export const isHighK = (label: string): boolean => /hi/i.test(label);

/** Close open ends at the imaging recording's end, and check the periods are as the convention requires. */
export function closePeriods(input: readonly PeriodInput[], imagingEnd?: number): Period[] {
  if (input.length === 0) throw new Error("timing windows: no periods");
  const periods = input.map((p) => {
    let end = p.end;
    if (!Number.isFinite(end)) {
      if (imagingEnd === undefined || !Number.isFinite(imagingEnd)) {
        throw new Error(`timing windows: period "${p.label}" has an open end and no imaging end was given`);
      }
      end = imagingEnd;
    }
    return { label: p.label, start: p.start, end };
  });
  if (Math.abs(periods[0].start) > TOLERANCE) throw new Error(`timing windows: the first period starts at ${periods[0].start} s, not 0`);
  for (let i = 0; i < periods.length; i++) {
    const p = periods[i];
    if (!(p.end > p.start)) throw new Error(`timing windows: period ${i + 1} "${p.label}" ends at ${p.end} s, not after its start ${p.start} s`);
    if (i > 0 && Math.abs(p.start - periods[i - 1].end) > TOLERANCE) {
      throw new Error(`timing windows: period ${i + 1} "${p.label}" starts at ${p.start} s, not where period ${i} ends (${periods[i - 1].end} s)`);
    }
  }
  return periods;
}

/** if2_region_windows: one window per period. */
export function regionWindows(periods: readonly Period[], s: RegionWindowSettings = LONG_WINDOW_20): Window[] {
  return periods.map((p, i) => {
    const highK = i > 0 && isHighK(p.label);
    let start: number;
    let end: number;
    if (i === 0) {
      end = p.end;
      start = p.end - Math.min(p.end - p.start, s.baselineCap);
    } else if (highK) {
      start = p.start;
      end = p.end;
    } else {
      start = p.start + s.solutionDelay;
      end = Math.min(start + s.treatmentCap, p.end);
      if (end < start) end = start;
    }
    const length = end - start;
    return {
      label: p.label, periodIndex: i, periodStart: p.start, periodEnd: p.end, start, end, isHighK: highK,
      meetsFloor: highK ? null : length >= s.floor,
      tooShort: length < s.tooShort,
    };
  });
}

export type PairWindowName = "base_last5" | "t1_first5" | "t1_last5" | "t2_first5";

export interface PairWindow extends Window {
  name: PairWindowName;
  pair: 1 | 2;
  role: "before" | "after";
}

export interface PairWindowSettings {
  /** Each window's length, s. */
  window: number;
  solutionDelay: number;
  tooShort: number;
}

/** if2_pair_windows' settings. */
export const PAIRS5: PairWindowSettings = { window: 300, solutionDelay: 120, tooShort: 240 };

export interface PairWindows {
  windows: PairWindow[];
  /** t1_first5 and t1_last5 share time (treat1 shorter than 12 min). Tony: "flag and warn if it occurs. it should not". */
  overlap: boolean;
  /** Pair 2 exists: a third period that is not high K+. */
  hasPair2: boolean;
}

// ---------------------------------------------------------------------------
// Loose patch: a window counts only between the cell's first and last action potential.
//
// Tony, 2026-12-03: "the recording could be lost or the cell is silent. the only way to know is if there is an
// action potential after it. so the general rule is the first ap to the last ap." The span is taken over the whole
// recording, so the last AP may be in high K+ or any later period. A window inside the span with no AP in it is 0 Hz;
// a window wholly outside it, or a cell with no AP, is not measurable: no rate, not 0. Not interface2's rule (imaging
// sees the cell either way); this is cerebro's, applied after interface2's windows.

export interface ApSpan {
  first: number;
  last: number;
}

/** First and last event of a cell, s; null with no events. `times` in ascending order. */
export function apSpan(times: ArrayLike<number>): ApSpan | null {
  return times.length === 0 ? null : { first: times[0], last: times[times.length - 1] };
}

export type SpanStatus = "measurable" | "no APs" | "before first AP" | "after last AP" | "single AP";

export interface SpanWindow {
  status: SpanStatus;
  /** The window cut to the span, s; NaN when not measurable. */
  start: number;
  end: number;
  /**
   * The bound to count events with (start <= t < countEnd). The span ends AT the last AP, which belongs to it, so
   * when the window is cut there this lies just past it; otherwise it is `end`.
   */
  countEnd: number;
}

/** A window [start, end) cut to the cell's first-AP-to-last-AP span. */
export function cutToApSpan(start: number, end: number, span: ApSpan | null): SpanWindow {
  const none = (status: SpanStatus): SpanWindow => ({ status, start: NaN, end: NaN, countEnd: NaN });
  if (!span) return none("no APs");
  if (span.first === span.last) return none("single AP");
  if (span.first >= end) return none("before first AP");
  if (span.last < start) return none("after last AP");
  const s = Math.max(start, span.first);
  const cutAtLast = span.last < end;
  const e = cutAtLast ? span.last : end;
  if (!(e > s)) return none(cutAtLast ? "after last AP" : "before first AP");
  return { status: "measurable", start: s, end: e, countEnd: cutAtLast ? nextUp(span.last) : end };
}

/** The next double above x (x finite and >= 0 here). */
function nextUp(x: number): number {
  const b = new Float64Array([x]);
  const u = new BigUint64Array(b.buffer);
  u[0] += 1n;
  return b[0];
}

/** if2_pair_windows: base_last5 -> t1_first5, and t1_last5 -> t2_first5 when there is a second treatment. */
export function pairWindows(periods: readonly Period[], s: PairWindowSettings = PAIRS5): PairWindows {
  if (periods.length < 2) throw new Error("pairs5: needs a baseline and a first treatment");
  if (isHighK(periods[1].label)) throw new Error(`pairs5: the first treatment is high K+ ("${periods[1].label}")`);
  const region = regionWindows(periods, { baselineCap: s.window, treatmentCap: s.window, solutionDelay: s.solutionDelay, floor: 0, tooShort: s.tooShort });
  const as = (w: Window, name: PairWindowName, pair: 1 | 2, role: "before" | "after"): PairWindow => ({ ...w, meetsFloor: null, name, pair, role });
  const t1 = periods[1];
  const t1First = region[1];
  const lastStart = Math.max(t1.end - s.window, t1.start + s.solutionDelay);
  const t1Last: Window = {
    label: t1.label, periodIndex: 1, periodStart: t1.start, periodEnd: t1.end, start: Math.min(lastStart, t1.end), end: t1.end,
    isHighK: false, meetsFloor: null, tooShort: t1.end - Math.min(lastStart, t1.end) < s.tooShort,
  };
  const windows: PairWindow[] = [as(region[0], "base_last5", 1, "before"), as(t1First, "t1_first5", 1, "after")];
  const hasPair2 = periods.length >= 3 && !isHighK(periods[2].label);
  if (hasPair2) windows.push(as(t1Last, "t1_last5", 2, "before"), as(region[2], "t2_first5", 2, "after"));
  return { windows, overlap: t1First.end > t1Last.start, hasPair2 };
}

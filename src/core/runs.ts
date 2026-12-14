// Several detection runs of one series, looked at together: Igor's stored
// versions of a cell, runs of the port with different settings, or both. The
// runs are merged into one list of events, each knowing which runs hold it, so
// a person can review the list once and see where the runs disagree.
//
// Not Igor's code: Igor keeps one result per series and overwrites it.

import type { DetectedEvent } from "./detect.ts";
import type { Wave } from "./igorOps.ts";

export const RUNS_FORMAT = "cerebro-runs";
export const RUNS_VERSION = 1;

/** Two runs' events closer than this are the same event, s. Igor's single-precision times are within 0.1 ms. */
export const SAME_EVENT_S = 0.0005;

/** One stored result: event times from the start of its first series, as smart concatenate gives them. */
export interface StoredRun {
  cell: string;
  /** What to call it, e.g. the experiment file it came from. */
  name: string;
  /** The series it was built from, in time order: Igor's wave name, PatchMaster start stamp, length in s. */
  series: { wave: string; start: number; duration: number }[];
  times: number[];
}

export interface RunsFile {
  format: typeof RUNS_FORMAT;
  version: typeof RUNS_VERSION;
  runs: StoredRun[];
}

export function parseRunsFile(text: string): RunsFile {
  const f = JSON.parse(text) as RunsFile;
  if (f.format !== RUNS_FORMAT) throw new Error(`not a runs file: format is ${JSON.stringify(f.format)}`);
  if (f.version !== RUNS_VERSION) throw new Error(`runs file version ${f.version} is not understood (this reader knows ${RUNS_VERSION})`);
  if (!Array.isArray(f.runs)) throw new Error("runs file has no runs");
  for (const r of f.runs) {
    if (typeof r.name !== "string" || !Array.isArray(r.series) || !Array.isArray(r.times)) throw new Error("runs file: a run needs a name, its series and its times");
    if (r.times.some((t) => typeof t !== "number" || !Number.isFinite(t))) throw new Error(`runs file: "${r.name}" holds a time that is not a number`);
  }
  return f;
}

/**
 * A stored run's events in one of its series, as times from that series' own
 * start. null when the run was not built from the series.
 */
export function runTimesInSeries(run: StoredRun, wave: string): number[] | null {
  const s = run.series.find((x) => x.wave === wave);
  if (!s || run.series.length === 0) return null;
  const offset = s.start - run.series[0].start;
  return run.times.filter((t) => t >= offset - 1e-6 && t <= offset + s.duration + 1e-6).map((t) => t - offset);
}

export interface MergedEvent {
  /** The time in the first run that holds it. */
  time: number;
  /** Per run, in the order given: whether it holds this event. */
  inRun: boolean[];
}

/**
 * One list out of several runs' event times. Times within `tolerance_s` of
 * the event's first time are one event. Each run's times must be in ascending order.
 */
export function mergeRuns(runs: readonly (readonly number[])[], tolerance_s = SAME_EVENT_S): MergedEvent[] {
  const all: { t: number; run: number }[] = [];
  runs.forEach((times, run) => times.forEach((t) => all.push({ t, run })));
  all.sort((a, b) => a.t - b.t || a.run - b.run);
  const out: MergedEvent[] = [];
  let first = -Infinity;
  for (const { t, run } of all) {
    const last = out[out.length - 1];
    // a run cannot hold one event twice: its second time starts a new event
    if (last && t - first <= tolerance_s && !last.inRun[run]) {
      last.inRun[run] = true;
      // the time shown is the earliest-listed run's
      const lowest = last.inRun.findIndex(Boolean);
      if (run === lowest) last.time = t;
    } else {
      const inRun = runs.map(() => false);
      inRun[run] = true;
      out.push({ time: t, inRun });
      first = t;
    }
  }
  return out;
}

/** How many events every run holds, and how many each run holds that not every run does. */
export function mergeSummary(merged: readonly MergedEvent[], nRuns: number): { shared: number; disputed: number[] } {
  let shared = 0;
  const disputed = new Array<number>(nRuns).fill(0);
  for (const e of merged) {
    if (e.inRun.every(Boolean)) shared++;
    else e.inRun.forEach((b, i) => b && disputed[i]++);
  }
  return { shared, disputed };
}

/** Where the baseline of a time-only event is taken, before its time, s. For drawing only. */
export const SHOWN_BASE_END_S = 0.002;
export const SHOWN_BASE_LENGTH_S = 0.005;

/**
 * An event known only by its time (a stored run says nothing else), made
 * drawable: the peak is the sample within 1 ms of the time that lies farthest
 * from a baseline taken over 5 ms ending 2 ms before it. These numbers place
 * the event on the review grid; they are not the detector's measurements, and
 * every other field is NaN.
 */
export function eventAtTime(raw: Wave, t: number): DetectedEvent {
  const n = raw.y.length;
  const at = (x: number) => Math.min(n - 1, Math.max(0, Math.round((x - raw.x0) / raw.dx)));
  const b0 = at(t - SHOWN_BASE_END_S - SHOWN_BASE_LENGTH_S);
  const b1 = at(t - SHOWN_BASE_END_S);
  let sum = 0;
  for (let i = b0; i <= b1; i++) sum += raw.y[i];
  const baseline = sum / (b1 - b0 + 1);
  let peakAt = at(t);
  for (let i = at(t - 0.001); i <= at(t + 0.001); i++) if (Math.abs(raw.y[i] - baseline) > Math.abs(raw.y[peakAt] - baseline)) peakAt = i;
  const peak = raw.y[peakAt];
  const nan = NaN;
  return {
    derivTime: nan, deriv: nan, peakTime: t, peak, relPeak: peak - baseline, baseline,
    baseStart: raw.x0 + b0 * raw.dx, baseEnd: raw.x0 + b1 * raw.dx,
    p50: nan, p10: nan, p90: nan, t50riseTime: nan, t50rise: nan, rise50Time: nan, fall50Time: nan, fwhm: nan,
    fall90Time: nan, fall10Time: nan, decay1090: nan, diffRiseSmooth: nan, area: nan,
  };
}

/** One run of one series, ready to merge: either the port's own events or times from a stored run. */
export interface SeriesRun {
  name: string;
  /** The port's events, measured; absent for a stored run. */
  events?: readonly DetectedEvent[];
  /** Times from the series' start, ascending. */
  times: readonly number[];
}

/**
 * The merged list as events for review, each with the runs that hold it.
 * An event one of the port's runs found keeps that run's measurements; one
 * known only from stored runs is placed by eventAtTime.
 */
export function mergedEvents(raw: Wave, runs: readonly SeriesRun[], tolerance_s = SAME_EVENT_S): { events: DetectedEvent[]; inRun: Map<number, boolean[]> } {
  const merged = mergeRuns(runs.map((r) => r.times), tolerance_s);
  const events: DetectedEvent[] = [];
  const inRun = new Map<number, boolean[]>();
  for (const m of merged) {
    let event: DetectedEvent | undefined;
    for (let i = 0; i < runs.length && !event; i++) {
      if (m.inRun[i]) event = runs[i].events?.find((e) => Math.abs(e.peakTime - m.time) <= tolerance_s);
    }
    event ??= eventAtTime(raw, m.time);
    events.push(event);
    inRun.set(event.peakTime, m.inRun);
  }
  return { events, inRun };
}

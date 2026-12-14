// Burst analysis on one cell's event times: which spikes fire in bursts, at one
// burst window or across a range of them ("variable burst window", VBW).
//
// Port of the AGG VBW panel's detection and analysis (coding-project 97e5561):
//   AGG_VBWPanel/2_burstDetection/AGG_burstDetections.ipf
//     AGG_getIntervalsInRelationToGaps, AGG_burstDetection, AGG_vbwDetection
//   AGG_VBWPanel/3_burstAnalysis/AGG_burstAnalysis.ipf
//     AGG_burstAnalysisForBW, analyzeBurstsForCellRegion
//   AGG_VBWPanel/2_burstDetection/AGG_tabProcs_burstDetectionParams.ipf
//     makeBurstWindowsWave
//
// The rule. Events are taken in time order. An event whose interval from the
// previous event is shorter than the burst window joins that previous event in a
// burst; a run of such intervals is one burst. An event in no burst is a single
// spike. Because the recording has a start, an end and unrecorded gaps, a burst
// or single spike that sits within one burst window of any of those is flagged:
// it may have had neighbours nobody recorded.
//
// The smart-concatenate panel's older routine (backwardsBanalysis in
// "banalysis vAGG.ipf") runs the same detection loop; AGG_burstDetection is its
// 2024 rewrite. The two differ in the summary: the older one divides by the
// recorded duration, passes every number through num2str (5 significant
// digits), keeps single-precision waves and has no regions. This port follows
// the AGG code; `summarizeBursts` takes the duration to divide by, so either
// convention can be asked for, but the rounding of the older routine is not
// reproduced.
//
// The two also differ in one thing that changes which spikes are in bursts: the
// precision of the intervals. That is a setting here, `IntervalPrecision`, and
// its default is the AGG panel's (ADR 2026-11-12, "burst intervals").
//
// Kept, because results depend on them:
// - "Shorter than the burst window" is strict (<), everywhere.
// - The three gap-relation waves are single precision in Igor (make without /D),
//   so they are Float32Array here, and the flag tests compare a float32 with the
//   burst window.
// - If the last event is at or after the stated end of the recording, the end is
//   moved to 1 ms after that event (Igor's guard against a rounded duration).
// - An interval that spans a gap is counted in neither the within-burst nor the
//   between-event intervals; if it is shorter than the burst window the burst
//   still forms across the gap, and is flagged.
// - A region takes a burst by its start time, burst spikes and single spikes by
//   their own times, a within-burst interval by its burst's start time and a
//   between-event interval by the time of the event that ends it. start <= t < end.
// - With no bursts in a region: mean duration and spikes per burst are NaN, the
//   burst frequency is 0 and the count of flagged bursts is NaN.
// - eventMinBurstWin is never set for the last spike of a burst. Igor does this
//   on purpose, to keep bursts apart in its plot.
//
// Departures from the Igor code, each deliberate:
// - Gap times come in as numbers. Igor read them from the smart-concatenate wave
//   note, where num2str had cut them to 5 significant digits, unless the cell
//   summary folder held waves. smartConc.ts already keeps them as numbers.
// - Nothing is stored in data folders; each call returns its results.
// - No silent choice of duration for the rates: the caller states it.

/** Where the recording has no data: what smart concatenate reports. */
export interface Recording {
  /** First start to last end, s. */
  duration: number;
  /** Start of each gap, s, in order. */
  gapStarts: readonly number[];
  /** End of each gap, s, in order. */
  gapEnds: readonly number[];
}

export interface GapRelations {
  /** Time from the end of the previous gap (or the start of the recording) to each event, s. */
  backToGap: Float32Array;
  /** Time from each event to the start of the next gap (or the end of the recording), s. */
  forwardToGap: Float32Array;
  /** Gap time lying between each event and the one before it, s; 0 when there is none. */
  gapInInterval: Float32Array;
}

/** AGG_getIntervalsInRelationToGaps. `times` in ascending order, s from the start of the recording. */
export function relationToGaps(times: ArrayLike<number>, rec: Recording): GapRelations {
  if (rec.gapStarts.length !== rec.gapEnds.length) throw new Error("burst: gap starts and gap ends differ in number");
  const n = times.length;
  const backToGap = new Float32Array(n);
  const forwardToGap = new Float32Array(n);
  const gapInInterval = new Float32Array(n);
  if (n === 0) return { backToGap, forwardToGap, gapInInterval };

  const starts = [...rec.gapStarts, rec.duration]; // gapStartsPlusEnd
  const ends = [0, ...rec.gapEnds]; // gapEndsPlusStart
  const last = starts.length - 1;
  if (times[n - 1] >= starts[last]) starts[last] = times[n - 1] + 0.001;

  let igap = 0;
  for (let i = 0; i < n; i++) {
    const t = times[i];
    if (!(t < starts[igap])) {
      do {
        if (i === 0 || times[i - 1] < starts[igap]) gapInInterval[i] += ends[igap + 1] - starts[igap];
        igap++;
      } while (t >= starts[igap]);
    }
    forwardToGap[i] = starts[igap] - t;
    backToGap[i] = t - ends[igap];
  }
  return { backToGap, forwardToGap, gapInInterval };
}

/**
 * How the interval between two events is held before it is compared with the
 * burst window. It decides the matter only when an interval equals the window
 * to within rounding: events at 2114.0246 and 2114.3346 s are 0.31 s apart, which
 * is a burst at a 0.31 s window in double precision (the subtraction lands
 * 5e-14 under) and is not in single (it rounds to 2e-9 over).
 *
 * - "double": the AGG VBW panel (calculateIntervals). The lab's current code.
 * - "single": the smart-concatenate panel's older routine
 *   (ts_JPintervalsFromTime, a single-precision wave). Reproduces burst results
 *   already stored in the lab's experiments.
 */
export type IntervalPrecision = "double" | "single";

/** The lab's current rule, the AGG VBW panel's. Tony's ruling, 2026-11-12. */
export const DEFAULT_INTERVAL_PRECISION: IntervalPrecision = "double";

/**
 * Igor's backwards-interval wave: element i is the time from event i - 1 to
 * event i. Element 0 is the first event's time, as in Igor; detection does not
 * use it.
 */
export function backwardsIntervals(times: ArrayLike<number>, precision: IntervalPrecision): Float64Array | Float32Array {
  if (precision !== "double" && precision !== "single") throw new Error(`burst: unknown interval precision "${precision}"`);
  const out = precision === "single" ? new Float32Array(times.length) : new Float64Array(times.length);
  if (times.length > 0) out[0] = times[0];
  for (let i = 1; i < times.length; i++) out[i] = times[i] - times[i - 1];
  return out;
}

export interface Burst {
  /** Index into the event times of the burst's first spike. */
  startIndex: number;
  /** Time of that spike, s. */
  startTime: number;
  /** Spikes in the burst (at least 2). */
  spikes: number;
  /** First spike to last spike, s. */
  duration: number;
  /** Within one burst window of the start, the end or a gap, or spanning a gap: spikes may be missing. */
  flagged: boolean;
}

export interface SingleSpike {
  index: number;
  time: number;
  /** Within one burst window of the start, the end or a gap: it may have been part of a burst. */
  flagged: boolean;
}

export interface BurstDetection {
  burstWindow: number;
  /** Per event: 1 if in a burst, 0 if a single spike [spikeInfo]. */
  inBurst: Uint8Array;
  bursts: Burst[];
  /** Indices of every spike that is in a burst, in order [burstPoints]. */
  burstSpikeIndices: number[];
  /** Their times [burstSpikeTimes]. */
  burstSpikeTimes: number[];
  singles: SingleSpike[];
  /** Intervals inside bursts that span no gap, each with its burst's start time [intra_Intervals, intraInt_burstStart]. */
  intraIntervals: { interval: number; burstStart: number }[];
  /** Intervals at least one burst window long that span no gap, each with the time of the event ending it [inter_Intervals, interTimes]. */
  interIntervals: { interval: number; time: number }[];
}

/**
 * AGG_burstDetection: bursts and single spikes at one burst window.
 * `times` in ascending order; `gaps` from relationToGaps on the same times.
 *
 * `intervals` is Igor's backwards-interval wave: element i is the time from
 * event i - 1 to event i (element 0 is not used). Left out, it is computed here
 * in double precision, as the AGG panel does. Pass
 * `backwardsIntervals(times, "single")` for the smart-concatenate panel's rule
 * (see IntervalPrecision); `variableBurstWindow` does this from its setting.
 */
export function detectBursts(
  times: ArrayLike<number>,
  burstWindow: number,
  gaps: GapRelations,
  intervals?: ArrayLike<number>,
): BurstDetection {
  const n = times.length;
  if (gaps.backToGap.length !== n) throw new Error("burst: the gap relations were made for a different list of events");
  if (intervals && intervals.length !== n) throw new Error("burst: the intervals were made for a different list of events");
  const inBurst = new Uint8Array(n);
  const bursts: Burst[] = [];
  const burstSpikeIndices: number[] = [];
  const singles: SingleSpike[] = [];
  const intraIntervals: BurstDetection["intraIntervals"] = [];
  const interIntervals: BurstDetection["interIntervals"] = [];

  const nearGap = (i: number) => gaps.backToGap[i] < burstWindow || gaps.forwardToGap[i] < burstWindow;
  const addSingle = (i: number) => singles.push({ index: i, time: times[i], flagged: nearGap(i) });
  const addBurstSpike = (i: number) => {
    inBurst[i] = 1;
    burstSpikeIndices.push(i);
  };

  if (n === 1) addSingle(0);

  let open: Burst | null = null;
  const lastPoint = n - 1;
  for (let i = 1; i < n; i++) {
    const interval = intervals ? intervals[i] : times[i] - times[i - 1]; // backwards interval
    if (interval < burstWindow) {
      if (!open) {
        open = { startIndex: i - 1, startTime: times[i - 1], spikes: 1, duration: 0, flagged: gaps.backToGap[i - 1] < burstWindow };
      }
      addBurstSpike(i - 1);
      open.spikes += 1;
      open.duration += interval;
      if (gaps.gapInInterval[i] === 0) intraIntervals.push({ interval, burstStart: open.startTime });
      else open.flagged = true;
      if (i === lastPoint) {
        addBurstSpike(i);
        if (gaps.forwardToGap[i] < burstWindow) open.flagged = true;
        bursts.push(open);
        open = null;
      }
    } else {
      if (!open) {
        addSingle(i - 1);
      } else {
        addBurstSpike(i - 1);
        if (gaps.forwardToGap[i - 1] < burstWindow) open.flagged = true;
        bursts.push(open);
        open = null;
      }
      if (gaps.gapInInterval[i] === 0) interIntervals.push({ interval, time: times[i] });
      if (i === lastPoint) addSingle(i);
    }
  }

  return {
    burstWindow, inBurst, bursts, burstSpikeIndices,
    burstSpikeTimes: burstSpikeIndices.map((i) => times[i]),
    singles, intraIntervals, interIntervals,
  };
}

export interface BurstSummary {
  burstWindow: number;
  /** Bursts [bn]. */
  bursts: number;
  /** Mean burst duration, s; NaN with no bursts [mbd]. */
  meanBurstDuration: number;
  /** Mean spikes per burst; NaN with no bursts [spb]. */
  spikesPerBurst: number;
  /** Bursts per second [bf]. */
  burstFrequency: number;
  /** Single spikes [ssn]. */
  singleSpikes: number;
  /** Single spikes per second [ssf]. */
  singleSpikeFrequency: number;
  /** All events per second [tf]. */
  totalFrequency: number;
  /** Mean interval between events not in the same burst, s; NaN with none [inter]. */
  meanInterEventInterval: number;
  /** Mean interval within bursts, s; NaN with none [intra]. */
  meanIntraBurstInterval: number;
  /** Flagged bursts; NaN with no bursts [bFlags]. */
  flaggedBursts: number;
  /** Flagged single spikes [ssFlags]. */
  flaggedSingleSpikes: number;
}

const mean = (a: number[]) => (a.length === 0 ? NaN : a.reduce((s, x) => s + x, 0) / a.length);

/**
 * AGG_burstAnalysisForBW: the summary of one detection over a region.
 *
 * `start` and `end` bound the region, s (start <= t < end); for the whole
 * recording give 0 and the recording's duration. `rateDuration` is what the
 * counts are divided by to make frequencies: Igor's default is the region's
 * length (end - start); with useRecDur it is the time actually recorded in the
 * region, which leaves the gaps out.
 */
export function summarizeBursts(d: BurstDetection, region: { start: number; end: number; rateDuration: number }): BurstSummary {
  const inside = (t: number) => t >= region.start && t < region.end;
  const bursts = d.bursts.filter((b) => inside(b.startTime));
  const burstSpikes = d.burstSpikeTimes.filter(inside).length;
  const singles = d.singles.filter((s) => inside(s.time));
  const intra = d.intraIntervals.filter((x) => inside(x.burstStart)).map((x) => x.interval);
  const inter = d.interIntervals.filter((x) => inside(x.time)).map((x) => x.interval);
  const some = bursts.length > 0;
  return {
    burstWindow: d.burstWindow,
    bursts: bursts.length,
    meanBurstDuration: some ? mean(bursts.map((b) => b.duration)) : NaN,
    spikesPerBurst: some ? mean(bursts.map((b) => b.spikes)) : NaN,
    burstFrequency: some ? bursts.length / region.rateDuration : 0,
    singleSpikes: singles.length,
    singleSpikeFrequency: singles.length / region.rateDuration,
    totalFrequency: (singles.length + burstSpikes) / region.rateDuration,
    meanInterEventInterval: mean(inter),
    meanIntraBurstInterval: mean(intra),
    flaggedBursts: some ? bursts.filter((b) => b.flagged).length : NaN,
    flaggedSingleSpikes: singles.filter((s) => s.flagged).length,
  };
}

/** makeBurstWindowsWave: `count` windows, min + step x index, s. Igor's panel default is 0.01, 0.01, 100. */
export function burstWindows(min: number, step: number, count: number): Float64Array {
  const n = Math.round(count);
  const w = new Float64Array(n);
  for (let i = 0; i < n; i++) w[i] = min + step * i;
  return w;
}

export interface VariableBurstWindowResult {
  windows: Float64Array;
  /** The setting these results were made with. */
  intervalPrecision: IntervalPrecision;
  /** One detection per window, in order. */
  detections: BurstDetection[];
  /**
   * Per event, the smallest window at which it is in a burst and is not that
   * burst's last spike; NaN if there is none [eventMinBurstWin].
   */
  eventMinBurstWindow: Float64Array;
}

/**
 * AGG_vbwDetection: detection at each of a list of burst windows.
 * `intervalPrecision` defaults to the lab's current rule, "double"; the result
 * records which was used.
 */
export function variableBurstWindow(
  times: ArrayLike<number>,
  windows: ArrayLike<number>,
  rec: Recording,
  intervalPrecision: IntervalPrecision = DEFAULT_INTERVAL_PRECISION,
): VariableBurstWindowResult {
  const gaps = relationToGaps(times, rec);
  const intervals = backwardsIntervals(times, intervalPrecision);
  const eventMinBurstWindow = new Float64Array(times.length).fill(NaN);
  const detections: BurstDetection[] = [];
  for (let k = 0; k < windows.length; k++) {
    const bw = windows[k];
    detections.push(detectBursts(times, bw, gaps, intervals));
    for (let i = 1; i < times.length; i++) {
      if (intervals[i] < bw && !(eventMinBurstWindow[i - 1] <= bw)) eventMinBurstWindow[i - 1] = bw;
    }
  }
  return { windows: Float64Array.from(windows), intervalPrecision, detections, eventMinBurstWindow };
}

export interface RegionBurstAnalysis {
  /** One summary per window. */
  summaries: BurstSummary[];
  /** The window with the most bursts, the smallest if several tie; NaN if no window has a burst [maxBW]. */
  maxBurstWindow: number;
}

/** analyzeBurstsForCellRegion: the summaries across windows for one region, and the window with the most bursts. */
export function analyzeRegion(v: VariableBurstWindowResult, region: { start: number; end: number; rateDuration: number }): RegionBurstAnalysis {
  const summaries = v.detections.map((d) => summarizeBursts(d, region));
  let best = -1;
  for (let k = 0; k < summaries.length; k++) if (summaries[k].bursts > (best < 0 ? 0 : summaries[best].bursts)) best = k;
  return { summaries, maxBurstWindow: best < 0 ? NaN : v.windows[best] };
}

// Derivative-threshold event detection for PSCs and loose-patch action currents.
//
// Port of derivDetectP2 as it stands on coding-project master. Written by Tony
// DeFazio; restructured and extended by Amanda Gibson, 2023-12 to 2024-06
// (AGG_vcEvents/3_detection/). One detector serves both recording types: loose patch differs only in its settings (see presets.ts).
//
//   1. Box-smooth the trace, differentiate, box-smooth the derivative.
//   2. Every crossing of the derivative threshold is a candidate.
//   3. A candidate survives if it is on the rising phase of a derivative peak,
//      is far enough from the end, has an amplitude past the peak threshold and
//      an area past the area threshold (0 turns the area test off).
//   4. An accepted event within one window-search of the previous one is dropped.
//
// Every candidate gets a decision code, with the same numbers Igor prints
// (textForAcceptDecision), so a run can be explained crossing by crossing.
//
// Departures from the Igor code, each deliberate:
// - Parameters are passed in, per run. Igor re-read them from the panel on every
//   call (readPanelParams2), so whatever the panel showed at the time was used.
// - No prompts. Manual confirmation happens in the review UI, not mid-loop.
// - When the last crossing is followed by a skipped-over index, Igor wrote
//   decision 7 past the end of its decisions wave, which Igor clamps onto the
//   last crossing. That overwrote a real decision; here it does not.

import { area, differentiate, findLevel, findLevels, smoothBox, waveStats, x2pnt, type Wave } from "./igorOps.ts";

// ---------------------------------------------------------------------------
// Parameters, in the panel's units (as typed by the user)

export interface DetectParams {
  /** Box-smoothing points before differentiating. */
  preDerivSmooth: number;
  /** Box-smoothing points applied to the derivative. */
  derivSmooth: number;
  /** Derivative threshold, pA/ms (magnitude; the sign comes from `sign`). */
  derivThreshold_pA_ms: number;
  /** Half-width of the rising-phase check, ms. */
  derivMinWidth_ms: number;
  /** Window searched after a crossing for the derivative and signal peaks, ms. */
  windowSearch_ms: number;
  /** -1 inward (downward) events, +1 outward. */
  sign: -1 | 1;
  /** Amplitude threshold relative to baseline, pA. */
  peakThreshold_pA: number;
  /** Box-smoothing points for the signal used to find peak and kinetics. */
  peakSmooth: number;
  /** Area threshold, pA*ms; 0 disables the area test. */
  areaThreshold_pA_ms: number;
  /** Baseline window ends this long before the derivative peak, ms. */
  baseOffset_ms: number;
  /** Baseline window length, ms. */
  baseDuration_ms: number;
  /** Event trace length; also the fall search window and the averaging interval, ms. */
  traceDuration_ms: number;
  /** Event trace starts this long before the event, ms. */
  traceOffset_ms: number;
  /**
   * Not Igor's (lp4, Tony 2026-12-04). A measurement, not a detection: the events are the ones Igor's search
   * accepts, then each whose smoothed trace is still going deeper at the end of its peak search window is measured
   * again at its lowest point, at most this much further, ms. The walk stops at the first sample that is not deeper,
   * and before the next event's derivative peak. 0 or absent: Igor's measurement, which stops at the window's end.
   */
  followTrough_ms?: number;
}

export interface SI {
  preDerivSmooth: number;
  derivSmooth: number;
  dThresh: number; // A/s
  minDur: number; // s
  chunk: number; // s
  sign: -1 | 1;
  thresh: number; // A
  peakSmooth: number;
  areaThresh: number; // A*s
  baseOffset: number;
  baseDur: number;
  traceDur: number;
  traceOffset: number;
  follow: number; // s
}

/** The unit conversion readPanelParams2 does (blastPanel_v10-3.ipf:2112). */
export function toSI(p: DetectParams): SI {
  return {
    preDerivSmooth: p.preDerivSmooth,
    derivSmooth: p.derivSmooth,
    dThresh: p.derivThreshold_pA_ms * 1e-9,
    minDur: p.derivMinWidth_ms * 1e-3,
    chunk: p.windowSearch_ms * 1e-3,
    sign: p.sign,
    thresh: p.peakThreshold_pA * 1e-12,
    peakSmooth: p.peakSmooth,
    areaThresh: p.areaThreshold_pA_ms * 1e-15,
    baseOffset: p.baseOffset_ms * 1e-3,
    baseDur: p.baseDuration_ms * 1e-3,
    traceDur: p.traceDuration_ms * 1e-3,
    traceOffset: p.traceOffset_ms * 1e-3,
    follow: (p.followTrough_ms ?? 0) * 1e-3,
  };
}

// ---------------------------------------------------------------------------
// Results

export const DECISIONS = {
  0: "not rising",
  1: "too close to end",
  2: "peak doesn't pass threshold",
  3: "area doesn't pass threshold",
  4: "manual rejection",
  5: "accept",
  6: "too close to previous event",
  7: "level crossing before previous event",
} as const;
export type Decision = keyof typeof DECISIONS;

/** Average-list codes (avgDecisionVal). */
export const AVG = {
  autoReject: 0,
  autoAccept: 1,
  manualAccept: 2,
  manualReject: -2,
  manualAcceptDontAsk: 3,
  manualRejectDontAsk: -3,
} as const;

/** One accepted event. Times in s, signals in A, area in A*s. Igor's wave suffix in brackets. */
export interface DetectedEvent {
  derivTime: number; // [_dtb]
  deriv: number; // [_der]
  peakTime: number; // [_ptb]
  peak: number; // [_pk2] absolute
  relPeak: number; // [_pks] peak - baseline
  baseline: number; // [_base]
  baseStart: number; // [_baseStart]
  baseEnd: number; // [_baseEnd]
  p50: number;
  p10: number;
  p90: number;
  /** 50% crossing on the RAW trace, searched back from the peak [_t50rAbsTime] */
  t50riseTime: number;
  /** peak time - t50riseTime [_t50r]. Not a 10-90 rise time. */
  t50rise: number;
  rise50Time: number; // smoothed trace
  fall50Time: number;
  fwhm: number; // [_fwhm] fall50 - rise50, smoothed trace
  fall90Time: number;
  fall10Time: number;
  decay1090: number; // [_1090d] fall10 - fall90
  diffRiseSmooth: number; // [_diffRiseSmth] t50riseTime - rise50Time
  area: number; // [_area] raw - baseline, from t50riseTime to fall50Time
}

export interface DetectResult {
  params: DetectParams;
  /** Every derivative threshold crossing, s [_lev]. */
  levels: Float64Array;
  /** Decision per crossing; null for a crossing the loop never reached. */
  decisions: (Decision | null)[];
  events: DetectedEvent[];
  /** Interval from the previous peak (the first counts from 0) [backInt]. */
  backInt: Float64Array;
  /** Interval to the next peak (the last counts to the end of the trace) [forInt]. */
  forInt: Float64Array;
  /** Average-list code per event [_avel]. */
  avgList: Int8Array;
  /** The smoothed derivative, for display and review. */
  derivative: Wave;
  /** The peak-smoothed trace, for display and review. */
  smoothed: Wave;
}

// ---------------------------------------------------------------------------

function nanEvent(): DetectedEvent {
  return {
    derivTime: NaN, deriv: NaN, peakTime: NaN, peak: NaN, relPeak: NaN, baseline: NaN,
    baseStart: NaN, baseEnd: NaN, p50: NaN, p10: NaN, p90: NaN, t50riseTime: NaN,
    t50rise: NaN, rise50Time: NaN, fall50Time: NaN, fwhm: NaN, fall90Time: NaN,
    fall10Time: NaN, decay1090: NaN, diffRiseSmooth: NaN, area: NaN,
  };
}

/** differentiateRawWave */
export function derivativeOf(raw: Wave, preSmooth: number, dSmooth: number): Wave {
  let w = preSmooth > 0 ? smoothBox(raw, preSmooth) : raw;
  w = differentiate(w);
  return dSmooth > 0 ? smoothBox(w, dSmooth) : w;
}

/** checkRisingPhaseDeriv: the local derivative extreme lies after the crossing. */
function isRising(deriv: Wave, t: number, minDur: number, sign: number): boolean {
  const s = waveStats(deriv, t - minDur, t + minDur);
  return (sign < 0 ? s.minLoc : s.maxLoc) > t;
}

function extreme(w: Wave, x1: number, x2: number, sign: number): [number, number] {
  const s = waveStats(w, x1, x2);
  return sign < 0 ? [s.min, s.minLoc] : [s.max, s.maxLoc];
}

/** calcDeflectionArea: area of (raw - baseline) between two times. */
function deflectionArea(raw: Wave, start: number, end: number, baseline: number): number {
  if (Number.isNaN(start) || Number.isNaN(end) || Number.isNaN(baseline)) return NaN;
  // Igor duplicates start-20ms..end+20ms into a wave of the raw's type, subtracts
  // the baseline IN that type, then integrates. The rounding is part of the answer.
  const buffer = 0.02;
  const p0 = x2pnt(raw, start - buffer);
  const p1 = x2pnt(raw, end + buffer);
  const piece = raw.y.slice(p0, p1 + 1);
  for (let i = 0; i < piece.length; i++) piece[i] -= baseline;
  return area({ y: piece, x0: raw.x0 + p0 * raw.dx, dx: raw.dx }, start, end);
}

/** updateDerivFeatures' optional flags. Detection uses the defaults; addEvent turns all three round. */
export interface FeatureFlags {
  /** Turn an event down when its amplitude does not pass the peak threshold. Default true. */
  checkThreshold?: boolean;
  /** Turn an event down when its area does not pass the area threshold. Default true. */
  checkArea?: boolean;
  /**
   * Take `derivTime` as the derivative peak, rounded to the nearest sample, and
   * do not search forward for a later one. Default false.
   */
  keepDerTime?: boolean;
  /** Measure at this derivative peak and this peak time, searching for neither (follow-the-trough). */
  at?: { derivTime: number; deriv: number; peakTime: number };
}

/** Igor's wave(x): the value at x, linearly interpolated between points. */
function valueAt(w: Wave, x: number): number {
  const p = (x - w.x0) / w.dx;
  const i = Math.min(Math.max(Math.floor(p), 0), w.y.length - 1);
  if (i >= w.y.length - 1) return w.y[w.y.length - 1];
  const f = p - i;
  return f <= 0 ? w.y[i] : w.y[i] + f * (w.y[i + 1] - w.y[i]);
}

/**
 * Follow-the-trough (not Igor's; see DetectParams.followTrough_ms). From the last point of the peak search window,
 * walk on while each next sample of `w` is deeper (in the sign's direction), no further than `limit` (s). If the
 * point reached is deeper than the window's extreme, it is the peak; otherwise the window's extreme stays. The walk
 * only goes down, so it cannot climb out of one event into another.
 */
export function followTrough(w: Wave, peak: number, peakTime: number, windowEnd: number, limit: number, sign: number): [number, number] {
  let i = x2pnt(w, windowEnd);
  const last = Math.min(w.y.length - 1, Math.floor((limit - w.x0) / w.dx + 1e-9));
  if (i < 0 || i >= last) return [peak, peakTime];
  while (i < last && sign * (w.y[i + 1] - w.y[i]) > 0) i++;
  return sign * (w.y[i] - peak) > 0 ? [w.y[i], w.x0 + i * w.dx] : [peak, peakTime];
}

/** updateDerivFeatures, without its prompts. With no flags: threshold and area checks on, as detection runs it. */
export function featuresAt(
  raw: Wave,
  smoothed: Wave,
  deriv: Wave,
  derivTime: number,
  p: SI,
  maxTime: number,
  flags: FeatureFlags = {},
): { decision: Decision; ev: DetectedEvent } {
  const { checkThreshold = true, checkArea = true, keepDerTime = false } = flags;
  const ev = nanEvent();
  // checkDerFarFromEnd
  if (!(derivTime < maxTime - p.chunk - raw.dx * p.peakSmooth)) return { decision: 1, ev };

  if (flags.at) {
    ev.derivTime = flags.at.derivTime;
    ev.deriv = flags.at.deriv;
    ev.peakTime = flags.at.peakTime;
    ev.peak = smoothed.y[Math.round((flags.at.peakTime - smoothed.x0) / smoothed.dx)];
  } else if (keepDerTime) {
    // 2_AGG_updateDerivFeatures.ipf:131: round(1/dx * derivTime) / (1/dx), then deriv(dPeak_time)
    const perSecond = 1 / raw.dx;
    ev.derivTime = Math.round(perSecond * derivTime) / perSecond;
    ev.deriv = valueAt(deriv, ev.derivTime);
  } else {
    [ev.deriv, ev.derivTime] = extreme(deriv, derivTime, derivTime + p.chunk, p.sign);
  }
  if (!flags.at) [ev.peak, ev.peakTime] = extreme(smoothed, ev.derivTime, ev.derivTime + p.chunk, p.sign);

  ev.baseStart = ev.derivTime - p.baseDur - p.baseOffset;
  ev.baseEnd = ev.derivTime - p.baseOffset;
  ev.baseline = waveStats(raw, ev.baseStart, ev.baseEnd).avg;

  ev.relPeak = ev.peak - ev.baseline;
  // The second test Igor once had, peak beyond baseline, was switched off on
  // 2024-08-16 (2_AGG_updateDerivFeatures.ipf:418).
  if (checkThreshold && !(ev.relPeak * p.sign > p.thresh)) return { decision: 2, ev };

  // returnPercPeakFeatures: rise searched back 2 x window search, fall forward one trace duration
  ev.p50 = ev.relPeak * 0.5 + ev.baseline;
  ev.p10 = ev.relPeak * 0.1 + ev.baseline;
  ev.p90 = ev.relPeak * 0.9 + ev.baseline;
  const riseWin = p.chunk * 2;
  const back = (w: Wave, level: number) =>
    findLevel(w, level, { startX: ev.peakTime, endX: ev.peakTime - riseWin });
  const fwd = (w: Wave, level: number) =>
    findLevel(w, level, { startX: ev.peakTime, endX: ev.peakTime + p.traceDur });

  const t50 = back(raw, ev.p50);
  ev.t50riseTime = t50.found ? t50.x : NaN;
  ev.t50rise = t50.found ? ev.peakTime - t50.x : NaN;
  const r50 = back(smoothed, ev.p50);
  ev.rise50Time = r50.found ? r50.x : NaN;
  const f50 = fwd(smoothed, ev.p50);
  ev.fall50Time = f50.found ? f50.x : NaN;
  ev.fwhm = ev.fall50Time - ev.rise50Time;
  ev.diffRiseSmooth = ev.t50riseTime - ev.rise50Time;
  const f90 = fwd(smoothed, ev.p90);
  const f10 = fwd(smoothed, ev.p10);
  ev.fall90Time = f90.found ? f90.x : NaN;
  ev.fall10Time = f10.found ? f10.x : NaN;
  ev.decay1090 = ev.fall10Time - ev.fall90Time;

  // An event with no 50% rise crossing has NaN area, so it fails any non-zero
  // area threshold. Igor's code flags this as undecided (TO-DO at :181); kept.
  ev.area = deflectionArea(raw, ev.t50riseTime, ev.fall50Time, ev.baseline);
  if (checkArea && p.areaThresh !== 0) {
    const passes = Math.sign(ev.area) === p.sign && p.sign * ev.area > p.areaThresh;
    if (!passes) return { decision: 3, ev };
  }
  return { decision: 5, ev };
}

/**
 * Where a run stands when each stage ends, as a fraction of the whole. On a long loose-patch series nearly all
 * the time goes to the derivative and the smoothing, not to measuring events, so those get most of the bar.
 */
export const PROGRESS = { derivative: 0.45, crossings: 0.6, smoothed: 0.85 } as const;

/** What a run is doing at a given fraction, in words. */
export function progressStage(fraction: number): string {
  return fraction < PROGRESS.derivative ? "computing the derivative"
    : fraction < PROGRESS.crossings ? "finding threshold crossings"
    : fraction < PROGRESS.smoothed ? "smoothing for peak search"
    : "measuring events";
}

/**
 * Run detection on one trace. `raw` should carry Igor's precision (Float32Array for PatchMaster data).
 * `onProgress`, when given, is told how far the run has got, from 0 to 1; it changes nothing in the result.
 */
export function detectEvents(raw: Wave, params: DetectParams, onProgress?: (fraction: number) => void): DetectResult {
  const p = toSI(params);
  onProgress?.(0);
  const derivative = derivativeOf(raw, p.preDerivSmooth, p.derivSmooth);
  onProgress?.(PROGRESS.derivative);
  const levels = findLevels(derivative, p.sign * p.dThresh);
  onProgress?.(PROGRESS.crossings);
  const smoothed = p.peakSmooth > 0 ? smoothBox(raw, p.peakSmooth) : raw;
  onProgress?.(PROGRESS.smoothed);
  const maxTime = raw.dx * raw.y.length;

  const nLevels = levels.length;
  const decisions: (Decision | null)[] = new Array(nLevels).fill(null);
  const events: DetectedEvent[] = [];

  let iLevel = 0;
  let prevDerivTime = 0;
  // Igor's loop is do-while: the first crossing is examined whatever its time
  while (iLevel < nLevels && (iLevel === 0 || levels[iLevel] + p.chunk < maxTime)) {
    const t = levels[iLevel];
    let decision: Decision = 0;
    if (isRising(derivative, t, p.minDur, p.sign)) {
      const r = featuresAt(raw, smoothed, derivative, t, p, maxTime);
      decision = r.decision;
      if (decision === 5) {
        if (events.length === 0 || r.ev.derivTime - prevDerivTime > p.chunk) events.push(r.ev);
        else decision = 6;
        // updated for every event that passed the feature tests, kept or not
        prevDerivTime = r.ev.derivTime;
      }
    }
    decisions[iLevel] = decision;
    if (onProgress && (iLevel & 1023) === 0) onProgress(PROGRESS.smoothed + (1 - PROGRESS.smoothed) * (iLevel / nLevels));
    // skip crossings that fall before the last accepted derivative peak
    iLevel++;
    while (iLevel < nLevels && levels[iLevel] < prevDerivTime) {
      decisions[iLevel] = 7;
      iLevel++;
    }
  }

  // Not Igor's: follow-the-trough (DetectParams.followTrough_ms). The events and every decision are Igor's; only
  // where an accepted event is measured moves, never past the next event's derivative peak.
  if (p.follow > 0) {
    for (let j = 0; j < events.length; j++) {
      const e = events[j];
      let limit = e.derivTime + p.chunk + p.follow;
      if (j + 1 < events.length) limit = Math.min(limit, events[j + 1].derivTime - smoothed.dx);
      const [, peakTime] = followTrough(smoothed, e.peak, e.peakTime, e.derivTime + p.chunk, limit, p.sign);
      if (peakTime === e.peakTime) continue;
      const at = { derivTime: e.derivTime, deriv: e.deriv, peakTime };
      events[j] = featuresAt(raw, smoothed, derivative, e.derivTime, p, maxTime, { checkThreshold: false, checkArea: false, at }).ev;
    }
  }

  // calculateIntervals(peak times, estUnknowns=1, waveDur=maxTime)
  const n = events.length;
  const backInt = new Float64Array(n);
  const forInt = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const t = events[i].peakTime;
    backInt[i] = t - (i === 0 ? 0 : events[i - 1].peakTime);
    forInt[i] = (i === n - 1 ? maxTime : events[i + 1].peakTime) - t;
  }
  // calculateAverageList on a fresh list: both intervals must exceed the trace duration
  const avgList = new Int8Array(n);
  for (let i = 0; i < n; i++) {
    avgList[i] = backInt[i] > p.traceDur && forInt[i] > p.traceDur ? AVG.autoAccept : AVG.autoReject;
  }

  onProgress?.(1);
  return { params, levels, decisions, events, backInt, forInt, avgList, derivative, smoothed };
}

/** Counts per decision, like summarizeAcceptDecisions prints. */
export function summarizeDecisions(decisions: (Decision | null)[]): Map<Decision, number> {
  const m = new Map<Decision, number>();
  for (const d of decisions) if (d !== null) m.set(d, (m.get(d) ?? 0) + 1);
  return m;
}

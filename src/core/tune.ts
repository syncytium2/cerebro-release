// What the detection page needs for tuning settings by eye, beyond the detector
// itself: the settings as a file to keep, where the bursts start (to step
// through the accommodated spikes), and each event's place against the two
// thresholds.

import { detectBursts, relationToGaps } from "./burst.ts";
import type { DetectParams, DetectedEvent } from "./detect.ts";
import { pickParams, type DetectionSettings } from "./settings.ts";

/**
 * Settings tuned on the page, as a settings file: the values as typed, under a
 * new name, saying what they were based on and the sampling rate of the series
 * they were tuned on.
 */
export function tunedSettings(base: DetectionSettings, params: DetectParams, name: string, sampleInterval_s: number, note: string): DetectionSettings {
  const trimmed = name.trim();
  if (trimmed === "") throw new Error("settings need a name");
  if (!(sampleInterval_s > 0)) throw new Error("settings need the sampling interval they were tuned at");
  return {
    format: base.format,
    version: base.version,
    name: trimmed,
    note,
    signal: base.signal,
    tunedSampleInterval_s: sampleInterval_s,
    params: pickParams(params),
    origin: { kind: "cerebro", basedOn: base.name },
  };
}

/** A file name for settings of this name: letters, digits, dot, dash and underscore kept, the rest made dashes. */
export function settingsFileName(name: string): string {
  const stem = name.trim().replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "");
  return `${stem || "settings"}.json`;
}

export interface BurstStart {
  /** Time of the burst's first spike, s. */
  time: number;
  spikes: number;
}

/**
 * Where the bursts of one series start, by burst.ts's rule in double precision
 * (the AGG panel's). One series has no gaps. For finding one's way on the page;
 * burst analysis proper is done on the joined stream.
 */
export function burstStarts(times: ArrayLike<number>, burstWindow_s: number, duration_s: number): BurstStart[] {
  if (!(burstWindow_s > 0)) return [];
  const rec = { duration: duration_s, gapStarts: [], gapEnds: [] };
  return detectBursts(times, burstWindow_s, relationToGaps(times, rec)).bursts.map((b) => ({ time: b.startTime, spikes: b.spikes }));
}

export interface ScatterPoint {
  /** Amplitude from baseline as a magnitude, pA. */
  amplitude_pA: number;
  /** Derivative peak as a magnitude, pA/ms. */
  deriv_pA_ms: number;
}

export function scatterPoint(e: DetectedEvent): ScatterPoint {
  return { amplitude_pA: Math.abs(e.relPeak) * 1e12, deriv_pA_ms: Math.abs(e.deriv) * 1e9 };
}

/**
 * How many events of a finished run sit below the thresholds as now typed.
 * A guide to what raising a threshold would cost, not a count of what a rerun
 * will lose: a rerun measures again, and an event turned down frees its
 * neighbour's search window.
 */
export function belowThresholds(events: readonly DetectedEvent[], params: DetectParams): { peak: number; deriv: number; either: number } {
  let peak = 0;
  let deriv = 0;
  let either = 0;
  for (const e of events) {
    const p = scatterPoint(e);
    const lowPeak = p.amplitude_pA < params.peakThreshold_pA;
    const lowDeriv = p.deriv_pA_ms < params.derivThreshold_pA_ms;
    if (lowPeak) peak++;
    if (lowDeriv) deriv++;
    if (lowPeak || lowDeriv) either++;
  }
  return { peak, deriv, either };
}

// Add an event by hand: the person points at a missed event and it is measured
// and put in the list.
//
// Port of addEvent (AGG_vcEvents/3_detection/1_AGG_derivDetectOuterProcs.ipf:263,
// coding-project 97e5561, as revised by Amanda Gibson on 2024-05-18):
//
//   1. The derivative extreme (minimum for inward events, maximum for outward)
//      in the window search BEFORE the time pointed at is the derivative peak.
//   2. updateDerivFeatures measures the event from that derivative peak, kept as
//      given (keepDerTime), with the peak-threshold and area-threshold checks
//      off: a person has said this is an event, so the settings do not get a vote.
//   3. The event is refused if its derivative peak is within one window search of
//      the derivative peak of the event before or after it in the list.
//   4. Otherwise it is inserted in peak-time order.
//
// Departures from the Igor code, each deliberate:
// - No prompt. Igor prints the area, peak and baseline and asks "Accept?"
//   (manualConfirm = 1). Here the measured event is returned and the page asks.
// - The existing events are passed in and a new list is returned. Igor inserted
//   a point into every analysis wave in place.
// - Igor then recalculated the intervals, the average list and the average event
//   (calculateIntervals, calculateAverageList, recalculateAverages5), and the
//   probability distributions. None of that is done here: the caller has the new
//   list. The average list and average event are not ported yet.
//
// Kept, because the result depends on it:
// - "Within one window search" includes exactly one window search (Igor's <=).
// - When the new event would be first in a list that already has events, the
//   "event before" is taken to be at time 0, so an event whose derivative peak
//   is within one window search of the start of the trace is refused. With an
//   empty list there is no such check.
// - The far-from-end check uses the derivative peak found in step 1.
// - The place in the list is the first existing event whose peak time is not
//   before the new one's (getindex, waveNavigator_v6_6z.ipf:1258).

import {
  derivativeOf, featuresAt, toSI, type Decision, type DetectedEvent, type DetectParams,
} from "./detect.ts";
import { smoothBox, waveStats, type Wave } from "./igorOps.ts";

export type AddEventOutcome =
  | {
      added: true;
      /** The measured event. */
      event: DetectedEvent;
      /** Where it sits in `events`. */
      index: number;
      /** The existing events with the new one inserted, in peak-time order. The input is not changed. */
      events: DetectedEvent[];
    }
  | {
      added: false;
      /** Igor's decision code 1, or "neighbour" for Igor's "too close to previously added events". */
      reason: Extract<Decision, 1> | "neighbour";
      /** In words, for the page. */
      message: string;
      /** What was measured before it was refused; null when nothing could be (too close to the end). */
      event: DetectedEvent | null;
    };

/**
 * Measure and insert an event at the time a person pointed at.
 *
 * `existing` is the series' current event list in peak-time order: leave out
 * events that have been deleted, as Igor's list no longer holds them.
 *
 * `waves` takes the derivative and the peak-smoothed trace from the detection
 * run (DetectResult.derivative and .smoothed), which saves recomputing them
 * over the whole series for every click. They must come from the same trace and
 * the same settings. Igor likewise used the derivative wave stored by detection.
 */
export function addEventAt(
  raw: Wave,
  t: number,
  params: DetectParams,
  existing: readonly DetectedEvent[],
  waves: { derivative?: Wave; smoothed?: Wave } = {},
): AddEventOutcome {
  const p = toSI(params);
  const derivative = waves.derivative ?? derivativeOf(raw, p.preDerivSmooth, p.derivSmooth);
  const smoothed = waves.smoothed ?? (p.peakSmooth > 0 ? smoothBox(raw, p.peakSmooth) : raw);
  const maxTime = raw.dx * raw.y.length;

  const s = waveStats(derivative, t - p.chunk, t);
  const derivPeakTime = p.sign < 0 ? s.minLoc : s.maxLoc;

  const { decision, ev } = featuresAt(raw, smoothed, derivative, derivPeakTime, p, maxTime, {
    checkThreshold: false, checkArea: false, keepDerTime: true,
  });
  if (decision !== 5) {
    // with both checks off, the only way out is decision 1
    return { added: false, reason: 1, message: "too close to the end of the series to measure", event: null };
  }

  return placeEvent(ev, existing, p.chunk, maxTime, params.windowSearch_ms);
}

/**
 * Steps 3 and 4: refuse a measured event that is within one window search of a
 * neighbour, otherwise insert it in peak-time order. Separate so that an event
 * measured on a stretch of the trace (review.ts) is placed by the same rule.
 */
export function placeEvent(
  ev: DetectedEvent,
  existing: readonly DetectedEvent[],
  chunk: number,
  maxTime: number,
  windowSearch_ms: number,
): AddEventOutcome {
  let index = 0;
  while (index < existing.length && existing[index].peakTime < ev.peakTime) index++;

  if (existing.length > 0) {
    const before = index === 0 ? 0 : existing[index - 1].derivTime;
    const after = index === existing.length ? maxTime : existing[index].derivTime;
    if (after - ev.derivTime <= chunk || ev.derivTime - before <= chunk) {
      return {
        added: false,
        reason: "neighbour",
        message: `within ${windowSearch_ms} ms of ${index === 0 && ev.derivTime - before <= chunk ? "the start of the series" : "another event"}`,
        event: ev,
      };
    }
  }

  const events = [...existing.slice(0, index), ev, ...existing.slice(index)];
  return { added: true, event: ev, index, events };
}

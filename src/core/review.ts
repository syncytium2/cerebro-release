// Review of one series' detected events by a person: turn events down, add
// missed ones, confirm. Nothing is deleted. The detector's list is kept as it
// was, and the review is a record beside it, so a rejection can be taken back
// and the spike file can say how many events were rejected and added by hand.
//
// Igor's Cerebro panel deleted a rejected event from every analysis wave. The
// list that results is the same; what differs is that it can be undone here.

import { addEventAt, placeEvent, type AddEventOutcome } from "./addEvent.ts";
import { AVG, derivativeOf, toSI, type DetectedEvent, type DetectParams } from "./detect.ts";
import { x2pnt, type Wave } from "./igorOps.ts";

export interface SeriesReview {
  /** Peak times of the detector's events that a person turned down. */
  rejected: readonly number[];
  /** Events a person added, in peak-time order. */
  added: readonly DetectedEvent[];
  /** A person said the series is done. Any change after that takes it back. */
  confirmed: boolean;
  /**
   * Peak times of events a person put into the average although the rule left
   * them out, and of events a person took out although the rule put them in.
   * Absent while the rule's choice stands for every event.
   */
  averageIn?: readonly number[];
  averageOut?: readonly number[];
}

export const EMPTY_REVIEW: SeriesReview = { rejected: [], added: [], confirmed: false };

export type ReviewStatus = "kept" | "rejected" | "added";
export interface ReviewItem {
  event: DetectedEvent;
  status: ReviewStatus;
}

const byPeakTime = (a: DetectedEvent, b: DetectedEvent) => a.peakTime - b.peakTime;

/** Every event the grid shows, in peak-time order: the detector's, rejected or not, and the added ones. */
export function reviewItems(detected: readonly DetectedEvent[], review: SeriesReview = EMPTY_REVIEW): ReviewItem[] {
  const out = new Set(review.rejected);
  const items: ReviewItem[] = detected.map((event) => ({ event, status: out.has(event.peakTime) ? "rejected" : "kept" }));
  for (const event of review.added) items.push({ event, status: "added" });
  return items.sort((a, b) => byPeakTime(a.event, b.event));
}

/** The series' events after review, in peak-time order: what goes on to smart concatenate. */
export function reviewedEvents(detected: readonly DetectedEvent[], review: SeriesReview = EMPTY_REVIEW): DetectedEvent[] {
  return reviewItems(detected, review).filter((i) => i.status !== "rejected").map((i) => i.event);
}

/**
 * Turn an event down, or take that back. An added event that is turned down is
 * simply removed: it was the person's own addition.
 */
export function toggleEvent(review: SeriesReview, item: ReviewItem): SeriesReview {
  const t = item.event.peakTime;
  if (item.status === "added") return { ...review, added: review.added.filter((e) => e.peakTime !== t), confirmed: false };
  const rejected = review.rejected.includes(t) ? review.rejected.filter((x) => x !== t) : [...review.rejected, t].sort((a, b) => a - b);
  return { ...review, rejected, confirmed: false };
}

/**
 * Turn down, or restore, several detected events at once: the 25 on a page of
 * the grid. Events a person added are left as they are: turning one down would
 * remove it, and restoring could not bring it back.
 */
export function setRejected(review: SeriesReview, items: readonly ReviewItem[], rejected: boolean): SeriesReview {
  const times = new Set(items.filter((i) => i.status !== "added").map((i) => i.event.peakTime));
  if (times.size === 0) return review;
  const kept = review.rejected.filter((t) => !times.has(t));
  const next = rejected ? [...kept, ...times].sort((a, b) => a - b) : kept;
  if (next.length === review.rejected.length && next.every((t, i) => t === review.rejected[i])) return review;
  return { ...review, rejected: next, confirmed: false };
}

/** An event's place in the average list: Igor's code [_avel], and whether it is in the average. */
export interface AverageTag {
  code: (typeof AVG)[keyof typeof AVG];
  inAverage: boolean;
}

/**
 * The average list for a series after review, by peak time. Igor's rule
 * (calculateAverageList): an event is in the average when the interval to the
 * event before it and to the event after it both exceed the event trace
 * length, so no other event falls in its trace; the first event's interval
 * counts from 0 and the last one's to the end of the series. The rule is
 * applied to the events that stand: a rejected event is never in the average,
 * and no longer keeps its neighbours out. A person's choice overrides the rule
 * (manual accept, manual reject).
 */
export function averageTags(
  detected: readonly DetectedEvent[],
  review: SeriesReview = EMPTY_REVIEW,
  traceDuration_s: number,
  seriesDuration_s: number,
): Map<number, AverageTag> {
  const standing = reviewedEvents(detected, review);
  const put = new Set(review.averageIn ?? []);
  const taken = new Set(review.averageOut ?? []);
  const tags = new Map<number, AverageTag>();
  for (let i = 0; i < standing.length; i++) {
    const t = standing[i].peakTime;
    const back = t - (i === 0 ? 0 : standing[i - 1].peakTime);
    const forward = (i === standing.length - 1 ? seriesDuration_s : standing[i + 1].peakTime) - t;
    const auto = back > traceDuration_s && forward > traceDuration_s;
    const code = put.has(t) ? AVG.manualAccept : taken.has(t) ? AVG.manualReject : auto ? AVG.autoAccept : AVG.autoReject;
    tags.set(t, { code, inAverage: code > 0 });
  }
  return tags;
}

/**
 * Put an event into the average or take it out, against or with the rule.
 * Choosing what the rule already chose removes the override. A rejected event
 * cannot be tagged.
 */
export function toggleAverage(review: SeriesReview, item: ReviewItem, tag: AverageTag | undefined): SeriesReview {
  if (item.status === "rejected" || !tag) return review;
  const t = item.event.peakTime;
  const without = (list: readonly number[] | undefined) => (list ?? []).filter((x) => x !== t);
  let averageIn = without(review.averageIn);
  let averageOut = without(review.averageOut);
  if (tag.code === AVG.autoAccept) averageOut = [...averageOut, t].sort((a, b) => a - b);
  else if (tag.code === AVG.autoReject) averageIn = [...averageIn, t].sort((a, b) => a - b);
  // a manual choice clicked again goes back to the rule: both lists are already without it
  return { ...review, averageIn, averageOut, confirmed: false };
}

export function withAdded(review: SeriesReview, event: DetectedEvent): SeriesReview {
  return { ...review, added: [...review.added, event].sort(byPeakTime), confirmed: false };
}

/**
 * The amplitude that a series' fixed y scale is built on: the given percentile
 * of the events' amplitudes from baseline, as magnitudes. Not the largest,
 * because one artifact would flatten every real event; events larger than this
 * run off the scale and the grid marks them.
 *
 * Nearest rank: the smallest amplitude with at least `percent` % of the events
 * at or below it. NaN amplitudes are left out. With no events, NaN.
 */
export function amplitudePercentile(events: readonly DetectedEvent[], percent = 95): number {
  const a = events.map((e) => Math.abs(e.relPeak)).filter((v) => v === v).sort((x, y) => x - y);
  if (a.length === 0) return NaN;
  const rank = Math.min(a.length, Math.max(1, Math.ceil((percent / 100) * a.length)));
  return a[rank - 1];
}

/** The y range of a grid cell on the fixed scale: the event's own baseline, with room past the amplitude and behind the baseline. */
export function fixedRange(baseline: number, amplitude: number, sign: -1 | 1): [number, number] {
  const far = 1.15 * amplitude;
  const near = 0.5 * amplitude;
  return sign < 0 ? [baseline - far, baseline + near] : [baseline - near, baseline + far];
}

/**
 * addEventAt for a long series, without differentiating all of it for one
 * click: the event is measured on a stretch of the trace around the time
 * pointed at, then placed in the series' list by the same rule.
 *
 * The stretch reaches `margin_s` either side (at least far enough for every
 * window the measurement uses), so the smoothing, derivative and searches see
 * the same samples as they would in the whole series, and the measured values
 * are the same. Times that sit on a sample (the derivative peak, the signal
 * peak, and the baseline window that hangs off the derivative peak) are
 * rebuilt from the sample number, so they equal the whole-series values to the
 * bit, and the derivative is read at that whole-series time. The interpolated crossing times (50 % rise, fall times) are shifted by
 * the stretch's start and can differ from a whole-series run in the last digit
 * of a double.
 */
export function addEventInSeries(
  raw: Wave,
  t: number,
  params: DetectParams,
  existing: readonly DetectedEvent[],
  margin_s = 1,
): AddEventOutcome {
  const p = toSI(params);
  const need = 2 * p.chunk + p.baseDur + p.baseOffset + p.traceDur + 0.05 + raw.dx * (p.preDerivSmooth + p.derivSmooth + p.peakSmooth + 4);
  const margin = Math.max(margin_s, 2 * need);
  const n = raw.y.length;
  const p0 = Math.max(0, x2pnt(raw, t - margin));
  const p1 = Math.min(n - 1, x2pnt(raw, t + margin));
  const piece: Wave = { y: raw.y.subarray(p0, p1 + 1), x0: 0, dx: raw.dx };
  const offset = p0 * raw.dx;

  const derivative = derivativeOf(piece, p.preDerivSmooth, p.derivSmooth);
  const measured = addEventAt(piece, t - offset, params, [], { derivative });
  if (!measured.added) {
    // With an empty list the only refusal is "too close to the end". If the stretch
    // was cut short of the series' end that is the margin's doing, which cannot
    // happen while the margin exceeds what the check needs.
    return measured;
  }
  const s = measured.event;
  const perSecond = 1 / raw.dx;
  const derivTime = (Math.round(perSecond * s.derivTime) + p0) / perSecond;
  const peakTime = (Math.round(s.peakTime / raw.dx) + p0) * raw.dx;
  // Igor reads the derivative at the rounded time by interpolation, and the rounded time can sit a
  // hair off its sample. Read it at the whole-series time, so the hair is the whole series' hair.
  const at = derivTime / raw.dx;
  const i = Math.min(Math.max(Math.floor(at), 0), n - 1);
  const d = derivative.y;
  const f = at - i;
  const deriv = i >= n - 1 || f <= 0 ? d[i - p0] : d[i - p0] + f * (d[i + 1 - p0] - d[i - p0]);
  const ev: DetectedEvent = {
    ...s,
    derivTime,
    deriv,
    peakTime,
    baseStart: derivTime - p.baseDur - p.baseOffset,
    baseEnd: derivTime - p.baseOffset,
    t50riseTime: s.t50riseTime + offset,
    rise50Time: s.rise50Time + offset,
    fall50Time: s.fall50Time + offset,
    fall90Time: s.fall90Time + offset,
    fall10Time: s.fall10Time + offset,
  };
  if (existing.some((e) => e.peakTime === ev.peakTime)) {
    return { added: false, reason: "neighbour", message: "the same peak as an event already in the list", event: ev };
  }
  return placeEvent(ev, existing, p.chunk, raw.dx * n, params.windowSearch_ms);
}

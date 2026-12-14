import { describe, expect, it } from "vitest";
import { addEventAt } from "./addEvent.ts";
import { detectEvents, type DetectedEvent, type DetectParams } from "./detect.ts";
import { wave } from "./igorOps.ts";
import {
  EMPTY_REVIEW, addEventInSeries, amplitudePercentile, fixedRange, reviewItems, reviewedEvents, toggleEvent, withAdded,
  averageTags, setRejected, toggleAverage, type SeriesReview,
} from "./review.ts";

const ev = (peakTime: number, relPeak = -50e-12) => ({ peakTime, derivTime: peakTime - 0.0003, relPeak }) as DetectedEvent;

describe("review of a series", () => {
  const detected = [ev(1), ev(2), ev(3)];

  it("starts with every detected event kept", () => {
    expect(reviewedEvents(detected)).toEqual(detected);
    expect(reviewItems(detected).map((i) => i.status)).toEqual(["kept", "kept", "kept"]);
  });

  it("turns an event down without removing it, and takes that back", () => {
    const items = reviewItems(detected);
    const r = toggleEvent(EMPTY_REVIEW, items[1]);
    expect(r.rejected).toEqual([2]);
    expect(reviewItems(detected, r).map((i) => i.status)).toEqual(["kept", "rejected", "kept"]);
    expect(reviewedEvents(detected, r).map((e) => e.peakTime)).toEqual([1, 3]);
    const back = toggleEvent(r, reviewItems(detected, r)[1]);
    expect(back.rejected).toEqual([]);
    expect(detected).toHaveLength(3);
  });

  it("puts an added event in time order and removes it when it is turned down", () => {
    const r = withAdded(EMPTY_REVIEW, ev(2.5));
    const items = reviewItems(detected, r);
    expect(items.map((i) => [i.event.peakTime, i.status])).toEqual([[1, "kept"], [2, "kept"], [2.5, "added"], [3, "kept"]]);
    expect(reviewedEvents(detected, r).map((e) => e.peakTime)).toEqual([1, 2, 2.5, 3]);
    expect(toggleEvent(r, items[2]).added).toEqual([]);
  });

  it("takes back a confirmation when anything changes", () => {
    const confirmed = { ...EMPTY_REVIEW, confirmed: true };
    expect(toggleEvent(confirmed, reviewItems(detected)[0]).confirmed).toBe(false);
    expect(withAdded(confirmed, ev(9)).confirmed).toBe(false);
  });
});

describe("the fixed y scale", () => {
  it("is the 95th percentile of the amplitudes, so one artifact does not set it", () => {
    // 19 events of 10..28 pA and one artifact of 5 nA: rank ceil(0.95 * 20) = 19, the 28 pA event
    const events = Array.from({ length: 19 }, (_, i) => ev(i, -(10 + i) * 1e-12));
    events.push(ev(99, -5000e-12));
    expect(amplitudePercentile(events)).toBeCloseTo(28e-12, 20);
    expect(amplitudePercentile(events, 100)).toBeCloseTo(5000e-12, 20);
  });

  it("uses magnitudes, skips NaN, and has no answer for no events", () => {
    expect(amplitudePercentile([ev(1, -30e-12), ev(2, 40e-12), ev(3, NaN)], 50)).toBeCloseTo(30e-12, 20);
    expect(amplitudePercentile([])).toBeNaN();
  });

  it("gives room past the amplitude on the event's side of the baseline", () => {
    const [lo, hi] = fixedRange(-10, 100, -1);
    expect(lo).toBeCloseTo(-125, 9);
    expect(hi).toBeCloseTo(40, 9);
    const [lo2, hi2] = fixedRange(-10, 100, 1);
    expect(lo2).toBeCloseTo(-60, 9);
    expect(hi2).toBeCloseTo(105, 9);
  });
});

describe("adding an event in a long series", () => {
  const DX = 5e-5; // 20 kHz
  const pA = 1e-12;
  const SHAPE = [0, -4, -10, -30, -80, -95, -100, -90, -80, -60, -40, -25, -12, -5, 0];
  const PARAMS: DetectParams = {
    preDerivSmooth: 5, derivSmooth: 3, derivThreshold_pA_ms: 50, derivMinWidth_ms: 0.5, windowSearch_ms: 2,
    sign: -1, peakThreshold_pA: 25, peakSmooth: 3, areaThreshold_pA_ms: 0,
    baseOffset_ms: 2, baseDuration_ms: 5, traceDuration_ms: 25, traceOffset_ms: 10,
  };
  // 20 s with noise that is the same on every run, and events at known points
  const N = 400000;
  const y = new Float32Array(N);
  let seed = 12345;
  for (let i = 0; i < N; i++) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    y[i] = ((seed / 0x7fffffff) - 0.5) * 4 * pA;
  }
  const STARTS = [3000, 123457, 250001, 398000];
  for (const s of STARTS) SHAPE.forEach((v, i) => { y[s + i] += v * pA; });
  const raw = wave(y, DX);
  const detected = detectEvents(raw, PARAMS).events;

  it("finds the test events by detection, to have a list to add to", () => {
    expect(detected).toHaveLength(STARTS.length);
  });

  it("measures the same event as the whole-series routine, with sample times equal to the bit", () => {
    for (const s of STARTS) {
      const t = (s + 7) * DX;
      const whole = addEventAt(raw, t, PARAMS, []);
      const part = addEventInSeries(raw, t, PARAMS, []);
      expect(whole.added && part.added).toBe(true);
      if (!whole.added || !part.added) return;
      for (const k of ["peakTime", "derivTime", "baseStart", "baseEnd", "peak", "baseline", "relPeak", "deriv", "p50", "p10", "p90"] as const) {
        expect(part.event[k], `${k} at ${s}`).toBe(whole.event[k]);
      }
      for (const k of ["t50riseTime", "rise50Time", "fall50Time", "fall90Time", "fall10Time", "fwhm", "t50rise", "decay1090"] as const) {
        expect(Math.abs(part.event[k] - whole.event[k]), `${k} at ${s}`).toBeLessThan(1e-11);
      }
      expect(Math.abs(part.event.area - whole.event.area)).toBeLessThan(Math.abs(whole.event.area) * 1e-9);
    }
  });

  it("gives the peak time detection gave for the same event", () => {
    const part = addEventInSeries(raw, (STARTS[1] + 7) * DX, PARAMS, []);
    expect(part.added && part.event.peakTime).toBe(detected[1].peakTime);
  });

  it("refuses an event that is already in the list, and one beside a neighbour", () => {
    const again = addEventInSeries(raw, (STARTS[1] + 7) * DX, PARAMS, detected);
    expect(again.added).toBe(false);
    const others = detected.filter((_, i) => i !== 1);
    const fresh = addEventInSeries(raw, (STARTS[1] + 7) * DX, PARAMS, others);
    expect(fresh.added).toBe(true);
    if (fresh.added) expect(fresh.events.map((e) => e.peakTime)).toEqual(detected.map((e) => e.peakTime));
  });

  it("agrees with the whole-series routine on what it refuses", () => {
    for (const t of [0.0004, N * DX - 0.001, 5.0]) {
      const whole = addEventAt(raw, t, PARAMS, detected);
      const part = addEventInSeries(raw, t, PARAMS, detected);
      expect(part.added, `at ${t}`).toBe(whole.added);
      if (!whole.added && !part.added) expect(part.reason).toBe(whole.reason);
    }
  });
});

describe("a page at a time", () => {
  const ev = (t: number) => ({ peakTime: t }) as DetectedEvent;
  const detected = [ev(1), ev(2), ev(3)];

  it("turns down and restores several events, leaving added ones alone", () => {
    const start: SeriesReview = { rejected: [3], added: [ev(2.5)], confirmed: true };
    const page = reviewItems(detected, start).filter((i) => i.event.peakTime < 3);
    const down = setRejected(start, page, true);
    expect(down.rejected).toEqual([1, 2, 3]);
    expect(down.added).toHaveLength(1);
    expect(down.confirmed).toBe(false);
    const up = setRejected(down, reviewItems(detected, down).filter((i) => i.event.peakTime < 3), false);
    expect(up.rejected).toEqual([3]);
  });

  it("changes nothing, and keeps the confirmation, when there is nothing to change", () => {
    const start: SeriesReview = { rejected: [], added: [], confirmed: true };
    expect(setRejected(start, reviewItems(detected, start), false)).toBe(start);
  });
});

describe("the average list", () => {
  const ev = (t: number) => ({ peakTime: t }) as DetectedEvent;
  // trace length 0.02 s, series 10 s: 1.00 and 1.01 crowd each other; 5 stands alone; 9.99 is too near the end
  const detected = [ev(1), ev(1.01), ev(5), ev(9.99)];
  const tags = (r?: SeriesReview) => averageTags(detected, r, 0.02, 10);

  it("puts in the events with no other event inside their trace", () => {
    expect([...tags()].map(([t, a]) => [t, a.inAverage])).toEqual([[1, false], [1.01, false], [5, true], [9.99, false]]);
    expect(tags().get(5)!.code).toBe(1);
  });

  it("never holds a rejected event, which no longer crowds its neighbour", () => {
    const r: SeriesReview = { rejected: [1.01], added: [], confirmed: false };
    expect(tags(r).has(1.01)).toBe(false);
    expect(tags(r).get(1)!.inAverage).toBe(true);
  });

  it("lets a person override the rule both ways, and go back to it", () => {
    const items = reviewItems(detected);
    let r = toggleAverage(EMPTY_REVIEW, items[2], tags().get(5));
    expect(r.averageOut).toEqual([5]);
    expect(tags(r).get(5)).toEqual({ code: -2, inAverage: false });
    r = toggleAverage(r, items[0], tags(r).get(1));
    expect(tags(r).get(1)).toEqual({ code: 2, inAverage: true });
    r = toggleAverage(r, items[2], tags(r).get(5));
    expect(r.averageOut).toEqual([]);
    expect(tags(r).get(5)!.code).toBe(1);
  });

  it("refuses to tag a rejected event", () => {
    const r: SeriesReview = { rejected: [5], added: [], confirmed: false };
    const item = reviewItems(detected, r)[2];
    expect(toggleAverage(r, item, undefined)).toBe(r);
  });
});

import { describe, expect, it } from "vitest";
import {
  analyzeRegion, backwardsIntervals, burstWindows, DEFAULT_INTERVAL_PRECISION, detectBursts, relationToGaps,
  summarizeBursts, variableBurstWindow, type Recording,
} from "./burst.ts";

// Hand-checkable cases, worked from AGG_burstDetections.ipf and
// AGG_burstAnalysis.ipf. Agreement with Igor's own output is a separate
// question: see docs/parity.md. Times are chosen to be exact in binary so that
// "shorter than the window" has no rounding in it.

const NO_GAPS = (duration: number): Recording => ({ duration, gapStarts: [], gapEnds: [] });

// Intervals: 0.125, 0.125, 3.75, 4, 0.25, 10.75
const TIMES = [1, 1.125, 1.25, 5, 9, 9.25, 20];
const detect = (times: number[], bw: number, rec: Recording) => detectBursts(times, bw, relationToGaps(times, rec));

describe("relationToGaps", () => {
  it("measures each event from the recording's start and to its end when there are no gaps", () => {
    const g = relationToGaps([1, 5, 29], NO_GAPS(30));
    expect([...g.backToGap]).toEqual([1, 5, 29]);
    expect([...g.forwardToGap]).toEqual([29, 25, 1]);
    expect([...g.gapInInterval]).toEqual([0, 0, 0]);
  });

  it("measures from the gap before and to the gap after, and records the gap inside an interval", () => {
    // recorded 0-10 and 20-100
    const g = relationToGaps([9.75, 20.125, 20.25, 50], { duration: 100, gapStarts: [10], gapEnds: [20] });
    expect([...g.backToGap]).toEqual([9.75, 0.125, 0.25, 30]);
    expect([...g.forwardToGap]).toEqual([0.25, 79.875, 79.75, 50]);
    expect([...g.gapInInterval]).toEqual([0, 10, 0, 0]);
  });

  it("adds up every gap an interval spans, and counts a gap before the first event", () => {
    // recorded 0-10, 20-30, 40-100; nothing in the first two stretches but one event
    const g = relationToGaps([25, 50], { duration: 100, gapStarts: [10, 30], gapEnds: [20, 40] });
    expect([...g.gapInInterval]).toEqual([10, 10]);
    expect([...g.backToGap]).toEqual([5, 10]);
    const two = relationToGaps([5, 50], { duration: 100, gapStarts: [10, 30], gapEnds: [20, 40] });
    expect([...two.gapInInterval]).toEqual([0, 20]);
  });

  it("moves the end to 1 ms after a last event that lies at or past it", () => {
    const g = relationToGaps([5, 30.25], NO_GAPS(30));
    expect(g.forwardToGap[1]).toBeCloseTo(0.001, 6);
    expect(g.forwardToGap[0]).toBeCloseTo(25.251, 5);
  });

  it("returns empty waves for no events", () => {
    expect(relationToGaps([], NO_GAPS(30)).backToGap).toHaveLength(0);
  });
});

describe("detectBursts", () => {
  it("groups events closer than the window into bursts and leaves the rest single", () => {
    const d = detect(TIMES, 0.5, NO_GAPS(30));
    expect(d.bursts).toEqual([
      { startIndex: 0, startTime: 1, spikes: 3, duration: 0.25, flagged: false },
      { startIndex: 4, startTime: 9, spikes: 2, duration: 0.25, flagged: false },
    ]);
    expect(d.burstSpikeIndices).toEqual([0, 1, 2, 4, 5]);
    expect(d.burstSpikeTimes).toEqual([1, 1.125, 1.25, 9, 9.25]);
    expect([...d.inBurst]).toEqual([1, 1, 1, 0, 1, 1, 0]);
    expect(d.singles).toEqual([
      { index: 3, time: 5, flagged: false },
      { index: 6, time: 20, flagged: false },
    ]);
    expect(d.intraIntervals).toEqual([
      { interval: 0.125, burstStart: 1 }, { interval: 0.125, burstStart: 1 }, { interval: 0.25, burstStart: 9 },
    ]);
    expect(d.interIntervals).toEqual([
      { interval: 3.75, time: 5 }, { interval: 4, time: 9 }, { interval: 10.75, time: 20 },
    ]);
  });

  it("does not count an interval equal to the window as a burst", () => {
    const d = detect([1, 1.5], 0.5, NO_GAPS(30));
    expect(d.bursts).toHaveLength(0);
    expect(d.singles.map((s) => s.index)).toEqual([0, 1]);
    expect(d.interIntervals).toEqual([{ interval: 0.5, time: 1.5 }]);
  });

  it("closes a burst that runs to the last event", () => {
    const d = detect([1, 1.125], 0.5, NO_GAPS(30));
    expect(d.bursts).toEqual([{ startIndex: 0, startTime: 1, spikes: 2, duration: 0.125, flagged: false }]);
    expect(d.burstSpikeIndices).toEqual([0, 1]);
    expect(d.singles).toHaveLength(0);
  });

  it("handles no events and one event", () => {
    expect(detect([], 0.5, NO_GAPS(30)).singles).toHaveLength(0);
    expect(detect([10], 0.5, NO_GAPS(30)).singles).toEqual([{ index: 0, time: 10, flagged: false }]);
    expect(detect([0.25], 0.5, NO_GAPS(30)).singles[0].flagged).toBe(true);
  });

  it("flags a burst that starts within a window of the start, and a single spike within a window of the end", () => {
    const d = detect([0.25, 0.375, 5, 29.75], 0.5, NO_GAPS(30));
    expect(d.bursts).toEqual([{ startIndex: 0, startTime: 0.25, spikes: 2, duration: 0.125, flagged: true }]);
    expect(d.singles).toEqual([
      { index: 2, time: 5, flagged: false },
      { index: 3, time: 29.75, flagged: true },
    ]);
  });

  it("flags a burst that ends within a window of the end", () => {
    const d = detect([10, 29.625, 29.75], 0.5, NO_GAPS(30));
    expect(d.bursts[0].flagged).toBe(true);
  });

  it("flags events beside a gap, and leaves an interval that spans a gap out of the intervals", () => {
    // recorded 0-10 and 20-100
    const rec = { duration: 100, gapStarts: [10], gapEnds: [20] };
    const d = detect([9.75, 20.125, 20.25, 50], 0.5, rec);
    expect(d.singles).toEqual([
      { index: 0, time: 9.75, flagged: true }, // 0.25 s before the gap
      { index: 3, time: 50, flagged: false },
    ]);
    expect(d.bursts).toEqual([{ startIndex: 1, startTime: 20.125, spikes: 2, duration: 0.125, flagged: true }]); // 0.125 s after it
    expect(d.interIntervals).toEqual([{ interval: 29.75, time: 50 }]); // the 10.375 s across the gap is not there
  });

  it("forms a burst across a short gap, flags it, and does not count that interval", () => {
    // recorded 0-10 and 10.25-100
    const rec = { duration: 100, gapStarts: [10], gapEnds: [10.25] };
    const d = detect([9.875, 10.375, 40], 0.75, rec);
    expect(d.bursts).toEqual([{ startIndex: 0, startTime: 9.875, spikes: 2, duration: 0.5, flagged: true }]);
    expect(d.intraIntervals).toEqual([]);
  });

  it("refuses gap relations made for another list of events", () => {
    expect(() => detectBursts([1, 2, 3], 0.5, relationToGaps([1, 2], NO_GAPS(30)))).toThrow();
  });
});

describe("summarizeBursts", () => {
  it("summarizes the whole recording", () => {
    const s = summarizeBursts(detect(TIMES, 0.5, NO_GAPS(30)), { start: 0, end: 30, rateDuration: 30 });
    expect(s).toEqual({
      burstWindow: 0.5,
      bursts: 2, meanBurstDuration: 0.25, spikesPerBurst: 2.5, burstFrequency: 2 / 30,
      singleSpikes: 2, singleSpikeFrequency: 2 / 30, totalFrequency: 7 / 30,
      meanInterEventInterval: (3.75 + 4 + 10.75) / 3, meanIntraBurstInterval: 0.5 / 3,
      flaggedBursts: 0, flaggedSingleSpikes: 0,
    });
  });

  it("takes a region's bursts by start time, spikes by their own time and intervals by their tags", () => {
    // region 4 to 10 s: the burst at 9, the single spike at 5, the intervals ending at 5 and 9
    const s = summarizeBursts(detect(TIMES, 0.5, NO_GAPS(30)), { start: 4, end: 10, rateDuration: 6 });
    expect(s.bursts).toBe(1);
    expect(s.spikesPerBurst).toBe(2);
    expect(s.singleSpikes).toBe(1);
    expect(s.totalFrequency).toBe(3 / 6);
    expect(s.meanIntraBurstInterval).toBe(0.25);
    expect(s.meanInterEventInterval).toBe((3.75 + 4) / 2);
  });

  it("includes the region's start and excludes its end", () => {
    const d = detect(TIMES, 0.5, NO_GAPS(30));
    expect(summarizeBursts(d, { start: 5, end: 20, rateDuration: 15 }).singleSpikes).toBe(1); // 5 is in, 20 is out
  });

  it("divides by the duration it is given", () => {
    const d = detect(TIMES, 0.5, NO_GAPS(30));
    expect(summarizeBursts(d, { start: 0, end: 30, rateDuration: 20 }).burstFrequency).toBe(2 / 20);
  });

  it("reports no bursts as Igor does: NaN means, zero frequency, NaN flag count", () => {
    const s = summarizeBursts(detect([1, 5, 9], 0.5, NO_GAPS(30)), { start: 0, end: 30, rateDuration: 30 });
    expect(s.bursts).toBe(0);
    expect(s.meanBurstDuration).toBeNaN();
    expect(s.spikesPerBurst).toBeNaN();
    expect(s.burstFrequency).toBe(0);
    expect(s.flaggedBursts).toBeNaN();
    expect(s.meanIntraBurstInterval).toBeNaN();
    expect(s.singleSpikes).toBe(3);
    expect(s.flaggedSingleSpikes).toBe(0);
  });

  it("counts the flagged", () => {
    const s = summarizeBursts(detect([0.25, 0.375, 5, 29.75], 0.5, NO_GAPS(30)), { start: 0, end: 30, rateDuration: 30 });
    expect(s.flaggedBursts).toBe(1);
    expect(s.flaggedSingleSpikes).toBe(1);
  });
});

describe("variable burst window", () => {
  it("makes the windows as Igor's panel does: min + step x index", () => {
    expect([...burstWindows(0.0625, 0.0625, 8)]).toEqual([0.0625, 0.125, 0.1875, 0.25, 0.3125, 0.375, 0.4375, 0.5]);
    expect(burstWindows(0.01, 0.01, 100)[99]).toBe(0.01 + 0.01 * 99);
  });

  it("runs every window and records the smallest at which each event is in a burst, bar a burst's last spike", () => {
    const v = variableBurstWindow(TIMES, burstWindows(0.0625, 0.0625, 8), NO_GAPS(30));
    expect(v.detections.map((d) => d.bursts.length)).toEqual([0, 0, 1, 1, 2, 2, 2, 2]);
    // intervals of 0.125 first count at 0.1875, the 0.25 at 0.3125; events 2 and 5 end their bursts
    expect([...v.eventMinBurstWindow]).toEqual([0.1875, 0.1875, NaN, NaN, 0.3125, NaN, NaN]);
  });

  it("finds the window with the most bursts, the smallest of a tie", () => {
    const v = variableBurstWindow(TIMES, burstWindows(0.0625, 0.0625, 8), NO_GAPS(30));
    const a = analyzeRegion(v, { start: 0, end: 30, rateDuration: 30 });
    expect(a.summaries).toHaveLength(8);
    expect(a.maxBurstWindow).toBe(0.3125);
    expect(a.summaries[4].bursts).toBe(2);
  });

  it("has no such window when nothing bursts", () => {
    const v = variableBurstWindow([1, 5, 9], burstWindows(0.0625, 0.0625, 8), NO_GAPS(30));
    expect(analyzeRegion(v, { start: 0, end: 30, rateDuration: 30 }).maxBurstWindow).toBeNaN();
  });
});

describe("interval precision", () => {
  // Two events from cell 20240827a, 0.31 s apart on paper, at Igor's window 21 of 0.1 + 0.01 k.
  const TIE = [2114.0246, 2114.3346];
  const WINDOW = 0.1 + 0.01 * 21;
  const REC = NO_GAPS(4000);

  it("defaults to the lab's current rule, double precision, and says which rule made the result", () => {
    expect(DEFAULT_INTERVAL_PRECISION).toBe("double");
    expect(variableBurstWindow(TIE, [WINDOW], REC).intervalPrecision).toBe("double");
    expect(variableBurstWindow(TIE, [WINDOW], REC, "single").intervalPrecision).toBe("single");
  });

  it("puts an interval that ties the window in a burst in double precision and not in single", () => {
    const double = variableBurstWindow(TIE, [WINDOW], REC);
    expect(double.detections[0].bursts).toHaveLength(1);
    expect([...double.eventMinBurstWindow]).toEqual([WINDOW, NaN]);
    const single = variableBurstWindow(TIE, [WINDOW], REC, "single");
    expect(single.detections[0].bursts).toHaveLength(0);
    expect(single.detections[0].singles).toHaveLength(2);
    expect([...single.eventMinBurstWindow]).toEqual([NaN, NaN]);
  });

  it("changes nothing away from a tie", () => {
    const w = burstWindows(0.0625, 0.0625, 8);
    const a = variableBurstWindow(TIMES, w, NO_GAPS(30));
    const b = variableBurstWindow(TIMES, w, NO_GAPS(30), "single");
    expect(b.detections.map((d) => [...d.inBurst])).toEqual(a.detections.map((d) => [...d.inBurst]));
  });

  it("makes Igor's interval wave: the first event's time, then the differences", () => {
    expect([...backwardsIntervals([1, 1.5, 4], "double")]).toEqual([1, 0.5, 2.5]);
    expect(backwardsIntervals(TIE, "single")).toBeInstanceOf(Float32Array);
    expect(backwardsIntervals(TIE, "single")[1]).toBe(Math.fround(TIE[1] - TIE[0]));
    expect(() => backwardsIntervals(TIE, "float" as never)).toThrow();
  });
});

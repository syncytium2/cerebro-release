import { describe, expect, it } from "vitest";
import { averageEvent, cumulative, igorAverageEvent, intervals } from "./average.ts";
import type { Wave } from "./igorOps.ts";

const wave = (y: number[], dx = 1): Wave => ({ y: Float32Array.from(y), x0: 0, dx });

describe("the average event", () => {
  it("is the mean around each peak with each baseline taken off", () => {
    //            0  1  2   3  4  5  6  7   8  9
    const w = wave([1, 1, -9, 1, 1, 3, 3, -5, 3, 3]);
    const a = averageEvent(w, [{ peakTime: 2, baseline: 1 }, { peakTime: 7, baseline: 3 }], 1, 2)!;
    expect(a.n).toBe(2);
    expect(a.cut).toBe(0);
    expect(a.wave.x0).toBe(-1);
    expect(Array.from(a.wave.y)).toEqual([0, -9, 0, 0]);
  });

  it("leaves out an event whose window runs past an end, and says so", () => {
    const w = wave([0, -4, 0, 0, 0, -6, 0]);
    const a = averageEvent(w, [{ peakTime: 1, baseline: 0 }, { peakTime: 5, baseline: 0 }], 2, 1)!;
    expect(a.n).toBe(1);
    expect(a.cut).toBe(1);
    expect(Array.from(a.wave.y)).toEqual([0, 0, -6, 0]);
  });

  it("is null when no event can be used", () => {
    expect(averageEvent(wave([0, 1]), [{ peakTime: 0, baseline: 0 }], 1, 1)).toBeNull();
    expect(averageEvent(wave([0, 1]), [], 0, 0)).toBeNull();
  });

  it("takes nothing off for an event with no baseline", () => {
    const a = averageEvent(wave([2, 2, 2]), [{ peakTime: 1, baseline: NaN }], 1, 1)!;
    expect(Array.from(a.wave.y)).toEqual([2, 2, 2]);
  });

  it("works in seconds on a sampled trace", () => {
    const a = averageEvent(wave([0, 0, 0, 0, -1, 0, 0, 0], 0.5), [{ peakTime: 2, baseline: 0 }], 1, 1)!;
    expect(a.wave.x0).toBe(-1);
    expect(Array.from(a.wave.y)).toEqual([0, 0, -1, 0, 0]);
  });
});

describe("a cumulative distribution", () => {
  it("sorts the values and gives the median", () => {
    expect(cumulative([3, 1, 2])).toEqual({ sorted: [1, 2, 3], median: 2 });
    expect(cumulative([4, 1, 3, 2])!.median).toBe(2.5);
  });

  it("leaves out what is not a number", () => {
    expect(cumulative([NaN, 5, Infinity])).toEqual({ sorted: [5], median: 5 });
    expect(cumulative([NaN])).toBeNull();
  });
});

describe("intervals", () => {
  it("are the differences of successive times", () => {
    expect(intervals([1, 1.5, 4])).toEqual([0.5, 2.5]);
    expect(intervals([1])).toEqual([]);
  });
});

describe("Igor's average event (recalculateAverages5)", () => {
  // the same inward event at 10 and at 30, on baselines of 1 and 3; nothing else moves
  const shape = [0, -6, -8, -5, -2];
  const y = new Array(48).fill(1);
  for (let i = 20; i < 48; i++) y[i] = 3;
  shape.forEach((v, i) => { y[10 + i] += v; y[30 + i] += v; });
  const raw = wave(y);
  const p = { windowSearch_s: 2, baseOffset_s: 1, baseDuration_s: 2, traceDuration_s: 6, traceOffset_s: 2, sign: -1 as const };

  it("re-aligns each event on its own derivative, so times a sample off give the same average", () => {
    const exact = igorAverageEvent(raw, [10, 30], [1, 1], p)!;
    const off = igorAverageEvent(raw, [11, 29], [1, 2], p)!;
    expect(off.n).toBe(2);
    expect(Array.from(off.ave.y)).toEqual(Array.from(exact.ave.y));
    // each event's own baseline is taken off, so the two average to the shape itself
    const one = igorAverageEvent(raw, [10], [1], p)!;
    expect(Array.from(exact.ave.y)).toEqual(Array.from(one.ave.y));
    expect(exact.ave.x0).toBe(-2);
    expect(Math.min(...exact.nave.y)).toBe(-1);
  });

  it("takes codes above 0 only, and leaves out an event whose trace runs to the end", () => {
    expect(igorAverageEvent(raw, [10, 30], [0, -2], p)).toBeNull();
    expect(igorAverageEvent(raw, [10, 42], [1, 1], p)!.n).toBe(1);
  });
});

describe("the viewer's average, aligned three ways", () => {
  // the same event at 10 and 30 as above, whose 50% rise and peak are where the list says
  const shape = [0, -6, -8, -5, -2];
  const y = new Array(48).fill(1);
  for (let i = 20; i < 48; i++) y[i] = 3;
  shape.forEach((v, i) => { y[10 + i] += v; y[30 + i] += v; });
  const raw = { y: Float64Array.from(y), x0: 0, dx: 1 };
  const p = { windowSearch_s: 2, baseOffset_s: 1, baseDuration_s: 2, traceDuration_s: 6, traceOffset_s: 2, sign: -1 as const };

  it("on the 50% rise puts each event's rise crossing at 0, and leaves out one with none", () => {
    const a = averageEvent(raw, [
      { peakTime: 12, baseline: 1, t50riseTime: 11 },
      { peakTime: 32, baseline: 3, t50riseTime: 31 },
      { peakTime: 40, baseline: 3, t50riseTime: NaN },
    ], 1, 3, "rise50")!;
    expect(a.n).toBe(2);
    expect(a.unaligned).toBe(1);
    expect(Array.from(a.wave.y)).toEqual([0, -6, -8, -5, -2]);
  });

  it("on the max rise is Igor's average when the window is Igor's trace offset and duration", () => {
    // derivative peak times a sample off, as detection's pre-smoothed derivative may give
    const events = [{ peakTime: 12, baseline: NaN, derivTime: 11 }, { peakTime: 32, baseline: NaN, derivTime: 29 }];
    const mine = averageEvent(raw, events, p.traceOffset_s, p.traceDuration_s, "maxRise", p)!;
    const igor = igorAverageEvent(raw, [11, 29], [1, 1], p)!;
    expect(mine.n).toBe(2);
    expect(mine.wave.x0).toBe(igor.ave.x0);
    expect(Array.from(mine.wave.y)).toEqual(Array.from(igor.ave.y));
  });

  it("on the max rise needs Igor's settings", () => {
    expect(() => averageEvent(raw, [{ peakTime: 12, baseline: 1 }], 1, 1, "maxRise")).toThrow();
  });
});

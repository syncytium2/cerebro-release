import { describe, expect, it } from "vitest";
import { detectEvents, type DetectParams } from "./detect.ts";
import { compareRuns, minMaxColumns, previewDetect } from "./preview.ts";
import type { Wave } from "./igorOps.ts";

const PARAMS: DetectParams = {
  preDerivSmooth: 5, derivSmooth: 1, derivThreshold_pA_ms: 50, derivMinWidth_ms: 0.5, windowSearch_ms: 2, sign: -1,
  peakThreshold_pA: 40, peakSmooth: 3, areaThreshold_pA_ms: 0, baseOffset_ms: 2, baseDuration_ms: 5,
  traceDuration_ms: 20, traceOffset_ms: 5,
};

/** 10 s at 10 kHz, flat at 5 pA, with a -200 pA, ~1 ms inward deflection at each given time. */
function trace(spikeTimes: number[]): Wave {
  const dx = 1e-4;
  const y = new Float32Array(100000).fill(5e-12);
  for (const t of spikeTimes) {
    const p = Math.round(t / dx);
    const shape = [-40, -120, -200, -150, -90, -50, -25, -10];
    shape.forEach((a, i) => (y[p + i] = 5e-12 + a * 1e-12));
  }
  return { y, x0: 0, dx };
}

describe("previewDetect", () => {
  const w = trace([1.0, 2.5, 2.6, 7.25]);

  it("finds in a window what a run on the whole trace finds there, at the same times", () => {
    const whole = detectEvents(w, PARAMS).events;
    expect(whole).toHaveLength(4);
    const view = previewDetect(w, 2, 3, PARAMS);
    const inView = whole.filter((e) => e.peakTime >= 2 && e.peakTime <= 3);
    // the window's times are slice time plus an offset, so they match to rounding, not to the bit
    view.events.forEach((e, i) => expect(e.peakTime).toBeCloseTo(inView[i].peakTime, 9));
    expect(view.events.map((e) => e.peak)).toEqual(inView.map((e) => e.peak));
    expect(view.events).toHaveLength(2);
  });

  it("reports every crossing in the window with its decision", () => {
    const view = previewDetect(w, 0.5, 1.5, PARAMS);
    expect(view.candidates.length).toBeGreaterThan(0);
    expect(view.candidates.every((c) => c.time >= 0.5 && c.time <= 1.5)).toBe(true);
    expect(view.candidates.filter((c) => c.decision === 5)).toHaveLength(1);
  });

  it("shows a candidate as rejected when the peak threshold is raised past it", () => {
    const view = previewDetect(w, 0.5, 1.5, { ...PARAMS, peakThreshold_pA: 500 });
    expect(view.events).toHaveLength(0);
    expect(view.candidates.some((c) => c.decision === 2)).toBe(true);
  });

  it("takes the baseline from the left edge of the view", () => {
    expect(previewDetect(w, 4, 5, PARAMS).baseline).toBeCloseTo(5e-12, 15);
  });

  it("works at the very start and end of the trace", () => {
    expect(previewDetect(w, 0, 0.5, PARAMS).events).toHaveLength(0);
    expect(previewDetect(w, 9.5, 10, PARAMS).events).toHaveLength(0);
  });
});

describe("minMaxColumns", () => {
  const w: Wave = { y: Float32Array.from([0, 1, 5, 2, -3, 4, 9, 8]), x0: 0, dx: 1 };

  it("keeps the extremes of each column", () => {
    const { min, max } = minMaxColumns(w, 0, 8, 2);
    expect([...min]).toEqual([0, -3]);
    expect([...max]).toEqual([5, 9]);
  });

  it("leaves a column with no sample as NaN, ignores samples outside the range, and keeps the one at the end", () => {
    const { min, max } = minMaxColumns(w, 2, 4, 4); // samples at 2, 3 and 4 s
    expect([...min]).toEqual([5, NaN, 2, -3]);
    expect([...max]).toEqual([5, NaN, 2, -3]);
  });

  it("returns nothing for an empty range", () => {
    expect([...minMaxColumns(w, 3, 3, 2).min]).toEqual([NaN, NaN]);
  });
});

describe("compareRuns", () => {
  it("lists events lost and gained by peak time", () => {
    const w = trace([1.0, 2.5, 7.25]);
    const a = detectEvents(w, PARAMS).events;
    const b = detectEvents(trace([1.0, 4.0, 7.25]), PARAMS).events;
    const { lost, gained } = compareRuns(a, b);
    expect(lost).toHaveLength(1);
    expect(gained).toHaveLength(1);
    expect(lost[0].peakTime).toBeCloseTo(2.5, 2);
    expect(gained[0].peakTime).toBeCloseTo(4.0, 2);
    expect(compareRuns(a, a)).toEqual({ lost: [], gained: [] });
  });
});

describe("minMaxColumns with NaN", () => {
  it("skips a NaN sample without losing the column's extremes", () => {
    const w: Wave = { y: Float32Array.from([1, 5, NaN, 2]), x0: 0, dx: 1 };
    const { min, max } = minMaxColumns(w, 0, 4, 1);
    expect([...min]).toEqual([1]);
    expect([...max]).toEqual([5]);
  });
});

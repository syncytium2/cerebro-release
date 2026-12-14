import { describe, expect, it } from "vitest";
import { smartConc } from "./smartConc.ts";

// Hand-checkable cases, worked from JP_smart_conc_vAGG.ipf. Agreement with
// Igor's own _sct output is a separate question: see docs/parity.md.

const T0 = 3.9e9; // a PatchMaster time stamp is seconds on this scale

describe("smartConc", () => {
  it("leaves a single series' times unchanged and reports no gap", () => {
    const r = smartConc([{ name: "a", start: T0, duration: 100, peakTimes: [1.5, 20, 99] }]);
    expect([...r.times]).toEqual([1.5, 20, 99]);
    expect(r.duration).toBe(100);
    expect(r.recDuration).toBe(100);
    expect(r.gapDuration).toBe(0);
    expect(r.gapStarts).toEqual([]);
    expect([...r.gapX]).toEqual([0, 100]);
    expect([...r.gapY]).toEqual([0, 0]);
  });

  it("offsets later series by their start relative to the first", () => {
    const r = smartConc([
      { name: "a", start: T0, duration: 100, peakTimes: [10, 90] },
      { name: "b", start: T0 + 130, duration: 50, peakTimes: [5] },
      { name: "c", start: T0 + 200, duration: 60, peakTimes: [1, 59] },
    ]);
    expect([...r.times]).toEqual([10, 90, 135, 201, 259]);
    expect(r.series.map((s) => s.offset)).toEqual([0, 130, 200]);
    expect(r.series.map((s) => s.gapBefore)).toEqual([0, 30, 20]);
    expect(r.recDuration).toBe(210);
    expect(r.gapDuration).toBe(50);
    expect(r.duration).toBe(260);
    expect(r.gapStarts).toEqual([100, 180]);
    expect(r.gapEnds).toEqual([130, 200]);
  });

  it("draws each gap as Igor does: a step up at its start and down at its end", () => {
    const r = smartConc([
      { name: "a", start: T0, duration: 100, peakTimes: [10] },
      { name: "b", start: T0 + 130, duration: 50, peakTimes: [5] },
    ]);
    const x = [...r.gapX];
    expect(x[0]).toBe(0);
    expect(x[1]).toBeCloseTo(99.9999, 9);
    expect(x[2]).toBe(100);
    expect(x[3]).toBe(130);
    expect(x[4]).toBeCloseTo(130.0001, 9);
    expect(x[5]).toBe(180);
    expect([...r.gapY]).toEqual([0, 0, 1, 1, 0, 0]);
  });

  it("keeps timing when a series has no events, including the first", () => {
    const r = smartConc([
      { name: "a", start: T0, duration: 100, peakTimes: [] },
      { name: "b", start: T0 + 130, duration: 50, peakTimes: [5] },
      { name: "c", start: T0 + 200, duration: 60, peakTimes: [] },
    ]);
    expect([...r.times]).toEqual([135]);
    expect(r.series.map((s) => s.nEvents)).toEqual([0, 1, 0]);
    expect(r.duration).toBe(260);
  });

  it("returns no times when no series has events", () => {
    const r = smartConc([{ name: "a", start: T0, duration: 100, peakTimes: [] }]);
    expect(r.times.length).toBe(0);
    expect(r.duration).toBe(100);
  });

  it("drops a series whose first peak time is exactly 0, as Igor does", () => {
    const r = smartConc([
      { name: "a", start: T0, duration: 100, peakTimes: [0, 10] },
      { name: "b", start: T0 + 100, duration: 50, peakTimes: [5] },
    ]);
    expect([...r.times]).toEqual([105]);
    expect(r.series[0].nEvents).toBe(0);
  });

  it("does not modify its input", () => {
    const peaks = new Float64Array([1, 2]);
    smartConc([
      { name: "a", start: T0, duration: 10, peakTimes: [] },
      { name: "b", start: T0 + 20, duration: 10, peakTimes: peaks },
    ]);
    expect([...peaks]).toEqual([1, 2]);
  });

  it("refuses an empty list", () => {
    expect(() => smartConc([])).toThrow();
  });
});

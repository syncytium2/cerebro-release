import { describe, expect, it } from "vitest";
import { checkRebuilt, checkRecordedTimes, rebuildSeries, savedSeriesTimes, seriesSettings } from "./reload.ts";
import type { SpikeFile, SpikeFileSeries } from "./spikeFile.ts";

const series = (n: number, offset_s: number, events: number): SpikeFileSeries => ({
  series: n, wave: `cg1s${n}sw1t1`, label: "LP", offset_s, duration_s: 600, sampleInterval_s: 5e-5, events,
});
const review = (reviewed: boolean | null, rejected: number, added: number): SpikeFile["review"] => ({
  reviewed, by: reviewed === null ? null : "td", at: null, rejected, added,
});

describe("a saved file's times, per series", () => {
  it("puts each series' times back on its own clock", () => {
    const times = [1, 2, 700.5, 1300.25];
    const out = savedSeriesTimes({ times, n: 4, series: [series(1, 0, 2), series(2, 700, 1), series(3, 1300, 1)] });
    expect(out).toEqual([[1, 2], [0.5], [0.25]]);
  });

  it("gives a series with no events an empty list", () => {
    expect(savedSeriesTimes({ times: [5], n: 1, series: [series(1, 0, 0), series(2, 0, 1)] })).toEqual([[], [5]]);
  });

  it("refuses a file whose series do not account for its times", () => {
    expect(() => savedSeriesTimes({ times: [1, 2, 3], n: 3, series: [series(1, 0, 2)] })).toThrow(/2 events but it lists 3/);
  });
});

describe("rebuilding a series' review", () => {
  it("finds nothing turned down or added when the lists are the same", () => {
    expect(rebuildSeries([1, 2, 3], [1, 2, 3])).toEqual({ rejected: [], added: [], kept: 3 });
  });

  it("takes a detected event the file lacks as turned down, at the detector's time", () => {
    const detected = [1, 2.00004, 3];
    const r = rebuildSeries(detected, [1, 3.0000001]);
    expect(r).toEqual({ rejected: [2.00004], added: [], kept: 2 });
    expect(detected).toContain(r.rejected[0]);
  });

  it("takes a saved event detection does not give as added by hand", () => {
    expect(rebuildSeries([1, 3], [1, 2.5, 3])).toEqual({ rejected: [], added: [2.5], kept: 2 });
  });

  it("matches times that differ by the rounding of a subtraction", () => {
    const offset = 1234.56789;
    const peak = 17.123456789;
    expect(rebuildSeries([peak], [peak + offset - offset]).kept).toBe(1);
  });

  it("does not match across the tolerance", () => {
    expect(rebuildSeries([1], [1.001])).toEqual({ rejected: [1], added: [1.001], kept: 0 });
  });

  it("takes every detected event as turned down for a series saved with none", () => {
    expect(rebuildSeries([4, 5], [])).toEqual({ rejected: [4, 5], added: [], kept: 0 });
  });
});

describe("checking the rebuilt review against the file's counts", () => {
  const rebuilt = [rebuildSeries([1, 2, 3], [1, 3]), rebuildSeries([4], [4, 4.5])];

  it("agrees when the counts are the file's", () => {
    expect(checkRebuilt(rebuilt, review(true, 1, 1))).toEqual({ rejected: 1, added: 1, agrees: true, differences: [] });
  });

  it("says what differs when they are not", () => {
    const c = checkRebuilt(rebuilt, review(false, 3, 1));
    expect(c.agrees).toBe(false);
    expect(c.differences).toEqual(["1 events come out as turned down, and the file says 3"]);
  });

  it("neither agrees nor disagrees with a file that recorded no counts", () => {
    expect(checkRebuilt(rebuilt, review(null, 0, 0)).agrees).toBeNull();
  });
});

describe("a file that records each series' settings and review (from 2026-11-16)", () => {
  const P = { preDerivSmooth: 20, derivSmooth: 1, derivThreshold_pA_ms: 17, derivMinWidth_ms: 0.5, windowSearch_ms: 2, sign: -1, peakThreshold_pA: 20, peakSmooth: 3, areaThreshold_pA_ms: 0, baseOffset_ms: 2, baseDuration_ms: 5, traceDuration_ms: 20, traceOffset_ms: 5 } as const;
  const rec = (rejected_s: number[], added_s: number[], settings: typeof P | null = P) => ({
    preset: "lp3", overrides: { derivThreshold_pA_ms: 17 }, settings, detected: 3, rejected_s, added_s, settingsChecked: null, detections: [],
  });
  const file = { series: [{ ...series(1, 0, 2), record: rec([4], []) }, { ...series(2, 700, 1), record: rec([], [0.5]) }] };

  it("takes each series' settings from its record", () => {
    expect(seriesSettings({ ...file, detection: { preset: "other", overrides: {}, settings: null } }, 0)).toEqual({ params: P, preset: "lp3", overrides: { derivThreshold_pA_ms: 17 } });
    expect(seriesSettings({ series: [{ ...series(1, 0, 1), record: rec([], [], null) }], detection: { preset: "lp3", overrides: {}, settings: P } }, 0)).toBeNull();
  });

  it("agrees when the same events come out turned down and added", () => {
    expect(checkRecordedTimes([{ rejected: [4 + 1e-9], added: [], kept: 2 }, { rejected: [], added: [0.5], kept: 0 }], file)).toEqual([]);
  });

  it("says which series differ, and where", () => {
    const out = checkRecordedTimes([{ rejected: [9], added: [], kept: 2 }, { rejected: [], added: [0.5], kept: 0 }], file)!;
    expect(out).toHaveLength(1);
    expect(out[0]).toMatch(/series 1: 1 come out as turned down that the file does not list \(first at 9\.0000 s\); 1 the file lists as turned down do not \(first at 4\.0000 s\)/);
  });

  it("cannot check a file without records", () => {
    expect(checkRecordedTimes([{ rejected: [], added: [], kept: 0 }], { series: [series(1, 0, 0)] })).toBeNull();
  });
});

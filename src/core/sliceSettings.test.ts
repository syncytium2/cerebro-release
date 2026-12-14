import { describe, expect, it } from "vitest";
import type { DetectParams } from "./detect.ts";
import { differences, sliceFromFile } from "./sliceSettings.ts";
import type { SpikeFile, SpikeFileSeries, SpikeFileSeriesRecord } from "./spikeFile.ts";

const P: DetectParams = {
  preDerivSmooth: 20, derivSmooth: 1, derivThreshold_pA_ms: 20, derivMinWidth_ms: 0.5, windowSearch_ms: 2, sign: -1,
  peakThreshold_pA: 20, peakSmooth: 3, areaThreshold_pA_ms: 0, baseOffset_ms: 2, baseDuration_ms: 5,
  traceDuration_ms: 20, traceOffset_ms: 5,
};
const Q: DetectParams = { ...P, peakThreshold_pA: 25 };
const series = (n: number, extra: Partial<SpikeFileSeries> = {}): SpikeFileSeries => ({
  series: n, wave: `cg1s${n}sw1t1`, label: "LP", offset_s: 0, duration_s: 600, sampleInterval_s: 5e-5, events: 0, ...extra,
});
const record = (settings: DetectParams | null, extra: Partial<SpikeFileSeriesRecord> = {}): SpikeFileSeriesRecord => ({
  preset: "lp3", overrides: {}, settings, detected: 0, rejected_s: [], added_s: [], settingsChecked: null, detections: [], ...extra,
});
const file = (s: SpikeFileSeries[], detection: SpikeFile["detection"]) => ({ cell: "c", series: s, detection });

describe("slice settings from a saved file", () => {
  it("reads the slice and each series' basis where the file records them", () => {
    const slice = { preset: "lp3", overrides: {}, settings: P, from: { cell: "c", series: 3 }, at: "2099-01-01T00:00:00Z" };
    const out = sliceFromFile(file(
      [series(1, { record: record(Q, { basis: "own" }) }), series(2, { record: record(P, { basis: "slice" }) }), series(3, { record: record(null) })],
      { preset: null, overrides: {}, settings: null, slice },
    ));
    expect(out.slice).toEqual({ presetName: "lp3", overrides: {}, params: P, from: { cell: "c", series: 3 }, at: "2099-01-01T00:00:00Z" });
    expect(out.own).toEqual([true, false, null]);
  });

  it("takes settings common to an older file as the slice's, every series on them", () => {
    const out = sliceFromFile(file([series(1), series(2)], { preset: "lp3", overrides: { derivThreshold_pA_ms: 20 }, settings: P }));
    expect(out.slice).toMatchObject({ presetName: "lp3", params: P, from: null });
    expect(out.own).toEqual([false, false]);
  });

  it("takes the first series' settings as the slice's in an older file whose series differ, the others as their own", () => {
    const out = sliceFromFile(file([series(1, { preset: "lp3", settings: P }), series(2, { preset: "lp3", settings: Q })], { preset: null, overrides: {}, settings: null }));
    expect(out.slice).toMatchObject({ params: P, from: { cell: "c", series: 1 } });
    expect(out.own).toEqual([false, true]);
  });

  it("finds no slice where no series names its settings", () => {
    const out = sliceFromFile(file([series(1, { runs: [{ name: "a", events: 1 }] })], { preset: null, overrides: {}, settings: null }));
    expect(out.slice).toBeNull();
    expect(out.own).toEqual([null]);
  });

  it("says where settings differ from the slice's", () => {
    expect(differences(Q, P)).toEqual(["peakThreshold_pA 25 (slice: 20)"]);
    expect(differences(P, P)).toEqual([]);
  });
});

import { describe, expect, it } from "vitest";
import type { CellPlan, RecordingUnit } from "./collect.ts";
import type { DetectParams, DetectedEvent } from "./detect.ts";
import { cellSpikeFile, type DetectedSeries } from "./exportCell.ts";
import { buildSpikeFile, parseSpikeFile, serializeSpikeFile } from "./spikeFile.ts";

const PARAMS: DetectParams = {
  preDerivSmooth: 20, derivSmooth: 1, derivThreshold_pA_ms: 20, derivMinWidth_ms: 0.5, windowSearch_ms: 2, sign: -1,
  peakThreshold_pA: 20, peakSmooth: 3, areaThreshold_pA_ms: 0, baseOffset_ms: 2, baseDuration_ms: 5,
  traceDuration_ms: 20, traceOffset_ms: 5,
};
const T = 5432789535.0;
function unit(series: number, start: number, duration: number): RecordingUnit {
  return {
    stem: "20990101a", wave: `20990101ag1s${series}sw1t1`, start, duration,
    series: { index: series, label: "LP 60min" }, trace: { xInterval: 5e-5 },
  } as unknown as RecordingUnit;
}
const events = (times: number[]) => times.map((t) => ({ peakTime: t }) as DetectedEvent);
const run = (times: number[], params = PARAMS, presetName = "lp3"): DetectedSeries => ({ events: events(times), params, presetName });

const CELL: CellPlan = { name: "20990101a", stem: "20990101a", units: [unit(2, T, 100), unit(3, T + 130, 50)], zero: 0, zeroConfirmed: true };
const INFO = {
  revision: 1, source: { file: "20990101a.dat", bytes: 10, version: "v2x92" },
  excluded: [{ series: 1, wave: "20990101ag1s1sw1t1", label: "LP 60min", reason: "before t = 0" }],
  tool: "test", commit: null, created: "2099-01-01T00:00:00.000Z",
};

describe("cellSpikeFile", () => {
  it("joins the series from the cell's t = 0 and records what was done", async () => {
    const results = { [CELL.units[0].wave]: run([10, 90]), [CELL.units[1].wave]: run([5]) };
    const f = await buildSpikeFile(cellSpikeFile(CELL, results, INFO));
    expect(f.times).toEqual([10, 90, 135]);
    expect(f.timeZero.series).toBe(2);
    expect(f.timeZero.patchmasterTime).toBe(T);
    expect(f.gaps).toEqual([{ start_s: 100, end_s: 130 }]);
    expect(f.duration_s).toBe(180);
    expect(f.series.map((s) => [s.series, s.offset_s, s.events])).toEqual([[2, 0, 2], [3, 130, 1]]);
    expect(f.detection).toEqual({ preset: "lp3", overrides: {}, settings: PARAMS });
    expect(f.review.reviewed).toBe(false);
    expect(f.excluded).toHaveLength(1);
    expect((await parseSpikeFile(serializeSpikeFile(f))).times).toEqual([10, 90, 135]);
  });

  it("carries a person's note and the tool's version, and leaves the note out when there is none", async () => {
    const results = { [CELL.units[0].wave]: run([10]), [CELL.units[1].wave]: run([]) };
    const v = { version: "v9", versionDate: "2099-01-01", born: "2098-01-01" };
    const f = await buildSpikeFile(cellSpikeFile(CELL, results, { ...INFO, version: v, note: "series 2 is the real start" }));
    const back = await parseSpikeFile(serializeSpikeFile(f));
    expect(back.note).toBe("series 2 is the real start");
    expect(back.provenance).toMatchObject(v);
    expect("note" in (await buildSpikeFile(cellSpikeFile(CELL, results, { ...INFO, note: null })))).toBe(false);
  });

  it("writes an empty cell as empty, not as missing", async () => {
    const results = { [CELL.units[0].wave]: run([]), [CELL.units[1].wave]: run([]) };
    const f = await buildSpikeFile(cellSpikeFile(CELL, results, INFO));
    expect(f.n).toBe(0);
    expect(f.duration_s).toBe(180);
  });

  it("records settings per series when they were not all detected alike", () => {
    const other = { ...PARAMS, peakThreshold_pA: 50 };
    const results = { [CELL.units[0].wave]: run([10]), [CELL.units[1].wave]: run([5], other) };
    const f = cellSpikeFile(CELL, results, INFO);
    expect(f.detection.settings).toBeNull();
    expect(f.series[0].settings).toEqual(PARAMS);
    expect(f.series[1].settings).toEqual(other);
  });

  it("records the slice settings, and which series used them and which had their own", async () => {
    const other = { ...PARAMS, peakThreshold_pA: 25 };
    const slice = { presetName: "lp3", overrides: {}, params: PARAMS, from: { cell: CELL.name, series: 3 }, at: "2099-01-01T09:00:00.000Z" };
    const results = {
      [CELL.units[0].wave]: { ...run([10], other), overrides: { peakThreshold_pA: 25 }, basis: "own" as const, slice },
      [CELL.units[1].wave]: { ...run([5]), basis: "slice" as const, slice },
    };
    const f = await buildSpikeFile(cellSpikeFile(CELL, results, INFO));
    expect(f.detection.slice).toEqual({ preset: "lp3", overrides: {}, settings: PARAMS, from: { cell: CELL.name, series: 3 }, at: "2099-01-01T09:00:00.000Z" });
    expect(f.detection.settings).toBeNull(); // the series were not all detected alike
    expect(f.series.map((s) => [s.record?.basis, s.record?.matchesSlice])).toEqual([["own", false], ["slice", true]]);
  });

  it("records each series' settings, the times turned down and added, the settings check and the runs", async () => {
    const check = { by: "td", at: "2099-01-02T00:00:00.000Z", note: "  peak 25: noisy baseline  " };
    const runs = [{ at: "2099-01-01T10:00:00.000Z", preset: "lp3", overrides: {}, events: 4 }, { at: "2099-01-01T10:05:00.000Z", preset: "lp3", overrides: { peakThreshold_pA: 25 }, events: 3 }];
    const results = {
      [CELL.units[0].wave]: { ...run([10, 50, 90]), overrides: { peakThreshold_pA: 25 }, review: { rejected: [90, 50], added: events([70]), confirmed: true }, settingsChecked: check, detections: runs },
      [CELL.units[1].wave]: { ...run([5]), review: { rejected: [], added: [], confirmed: true } },
    };
    const f = await buildSpikeFile(cellSpikeFile(CELL, results, { ...INFO, reviewer: "td", reviewedAt: "2099-01-02T00:00:00.000Z", source: { ...INFO.source, sha256: "ab".repeat(32) } }));
    const back = await parseSpikeFile(serializeSpikeFile(f));
    expect(back.source.sha256).toBe("ab".repeat(32));
    expect(back.series[0].record).toEqual({
      preset: "lp3", overrides: { peakThreshold_pA: 25 }, settings: PARAMS, detected: 3, rejected_s: [50, 90], added_s: [70],
      settingsChecked: { ...check, note: "peak 25: noisy baseline" }, detections: runs,
    });
    expect(back.series[1].record).toMatchObject({ detected: 1, rejected_s: [], added_s: [], settingsChecked: null, detections: [] });
    // the whole-file block stays as before when the series were detected alike
    expect(back.detection.settings).toEqual(PARAMS);
    expect("sha256" in (await buildSpikeFile(cellSpikeFile(CELL, results, { ...INFO, reviewer: "td" }))).source).toBe(false);
  });

  it("records no settings for a list merged from several runs", () => {
    const results = { [CELL.units[0].wave]: { ...run([10]), mergedFrom: [{ name: "a", events: 1 }] }, [CELL.units[1].wave]: run([5]) };
    expect(cellSpikeFile(CELL, results, INFO).series[0].record?.settings).toBeNull();
  });

  it("leaves out rejected events, puts in added ones, and counts both", async () => {
    const results = {
      [CELL.units[0].wave]: { ...run([10, 50, 90]), review: { rejected: [50], added: events([70]), confirmed: true } },
      [CELL.units[1].wave]: { ...run([5]), review: { rejected: [], added: [], confirmed: true } },
    };
    const f = await buildSpikeFile(cellSpikeFile(CELL, results, { ...INFO, reviewer: "td", reviewedAt: "2099-01-02T00:00:00.000Z" }));
    expect(f.times).toEqual([10, 70, 90, 135]);
    expect(f.series.map((s) => s.events)).toEqual([3, 1]);
    expect(f.review).toEqual({ reviewed: true, by: "td", at: "2099-01-02T00:00:00.000Z", rejected: 1, added: 1 });
  });

  it("is not reviewed until every series is confirmed, but still counts what was done", () => {
    const results = {
      [CELL.units[0].wave]: { ...run([10, 90]), review: { rejected: [90], added: [], confirmed: true } },
      [CELL.units[1].wave]: run([5]),
    };
    const f = cellSpikeFile(CELL, results, { ...INFO, reviewer: "td", reviewedAt: "2099-01-02T00:00:00.000Z" });
    expect(f.review).toEqual({ reviewed: false, by: "td", at: "2099-01-02T00:00:00.000Z", rejected: 1, added: 0 });
    expect(Array.from(f.times)).toEqual([10, 135]);
  });

  it("names nobody when nobody did anything, and refuses a confirmed review without a name", () => {
    const untouched = cellSpikeFile(CELL, { [CELL.units[0].wave]: run([10]), [CELL.units[1].wave]: run([5]) }, { ...INFO, reviewer: "td", reviewedAt: "x" });
    expect(untouched.review).toEqual({ reviewed: false, by: null, at: null, rejected: 0, added: 0 });
    const done = { rejected: [], added: [], confirmed: true };
    const results = { [CELL.units[0].wave]: { ...run([10]), review: done }, [CELL.units[1].wave]: { ...run([5]), review: done } };
    expect(() => cellSpikeFile(CELL, results, INFO)).toThrow(/nobody is named/);
  });

  it("refuses a cell that is not ready", () => {
    expect(() => cellSpikeFile(CELL, { [CELL.units[0].wave]: run([1]) }, INFO)).toThrow(/series 3 has not been detected/);
    expect(() => cellSpikeFile({ ...CELL, zeroConfirmed: false }, {}, INFO)).toThrow(/t = 0 has not been confirmed/);
  });

  it("names the imaging recording that started with one of its series, with that series' offset", async () => {
    const results = { [CELL.units[0].wave]: run([10]), [CELL.units[1].wave]: run([5]) };
    const rows = [
      { slice: "20990101_001", stem: CELL.stem, triggeredSeries: CELL.units[1].series.index, imagingStart: "2099-01-01T10:00:00", clockDifference_s: -0.5 },
      { slice: "20990101_002", stem: CELL.stem, triggeredSeries: 99, imagingStart: "2099-01-01T12:00:00", clockDifference_s: 0 },
      { slice: "20990102_003", stem: "another", triggeredSeries: CELL.units[0].series.index, imagingStart: "2099-01-02T10:00:00", clockDifference_s: 0 },
    ];
    const f = await buildSpikeFile(cellSpikeFile(CELL, results, { ...INFO, pairing: { rows, table: "t.tsv" } }));
    expect(f.timeZero.imaging).toEqual([{
      recording: "20990101_001", start: "2099-01-01T10:00:00", triggeredSeries: CELL.units[1].series.index,
      offset_s: f.series[1].offset_s, clockDifference_s: -0.5, source: "wall clocks of the two recordings; t.tsv",
    }]);
    // no row for the recording, or no table: the field is absent, not empty
    const none = await buildSpikeFile(cellSpikeFile(CELL, results, { ...INFO, pairing: { rows: [rows[2]], table: "t.tsv" } }));
    expect("imaging" in none.timeZero).toBe(false);
    expect("imaging" in (await buildSpikeFile(cellSpikeFile(CELL, results, INFO))).timeZero).toBe(false);
  });

  it("lists the events tagged for the average: alone in their trace, never rejected, with a person's overrides", async () => {
    // trace length 20 ms. Series one: 10 and 10.01 crowd each other, 50 stands alone, 90 is rejected.
    const results = {
      [CELL.units[0].wave]: { ...run([10, 10.01, 50, 90]), review: { rejected: [90], added: [], confirmed: false, averageIn: [10], averageOut: [] } },
      [CELL.units[1].wave]: { ...run([5]), review: { rejected: [], added: [], confirmed: false, averageOut: [5] } },
    };
    const f = await buildSpikeFile(cellSpikeFile(CELL, results, INFO));
    expect(f.average?.times).toEqual([10, 50]);
    expect(f.average?.byHand).toEqual({ in: 1, out: 1 });
    expect(f.average?.rule).toContain(`${PARAMS.traceDuration_ms} ms`);
    for (const t of f.average!.times) expect(f.times).toContain(t);
  });
});

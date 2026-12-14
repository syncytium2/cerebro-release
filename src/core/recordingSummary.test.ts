import { existsSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { openHeka, type HekaGroup, type HekaSweep, type HekaTrace } from "./heka.ts";
import { durationText, recordingLine, seriesLine, summarizeRecording } from "./recordingSummary.ts";
import { fileSource } from "../node/fileSource.ts";

const trace = (o: Partial<HekaTrace>): HekaTrace => ({
  index: 1, label: "Imon-1", dataOffset: 0, dataPoints: 20000, dataFormat: "int16", dataScaler: 1, zeroData: 0,
  xInterval: 5e-5, xStart: 0, xUnit: "s", yUnit: "A", interleaveSize: 0, interleaveSkip: 0, recordingMode: "WholeCell",
  amplIndex: 1, adcChannel: 0, bandwidth: NaN, cSlow: NaN, rsValue: NaN, holding: null, ...o,
});
const sweep = (index: number, traces: HekaTrace[]): HekaSweep => ({ index, label: "", time: NaN, timer: 0, temperature: NaN, stimCount: 1, sweepCount: 1, traces });

describe("what a recording holds", () => {
  it("sums each series' sweeps and reads the rate and mode from the amplifier trace", () => {
    const groups: HekaGroup[] = [{
      index: 1, label: "E-1", text: "", experimentNumber: 1, series: [
        { index: 1, label: "cont", comment: "", time: 0, seriesCount: 1, sweeps: [sweep(1, [trace({ dataPoints: 20000 * 600 })])] },
        { index: 2, label: "steps", comment: "", time: 0, seriesCount: 2, sweeps: [1, 2, 3].map((i) => sweep(i, [
          // a non-amplifier trace first: the mode and rate come from the amplifier's
          trace({ label: "stim", amplIndex: 0, recordingMode: null, xInterval: 1e-4, dataPoints: 15000 }),
          trace({ label: "Vmon-1", yUnit: "V", recordingMode: "CClamp", dataPoints: 30000 }),
        ])) },
      ],
    }];
    const r = summarizeRecording({ groups });
    expect(r.series.map((s) => [s.series, s.sweeps, s.seconds, s.rateHz, s.mode])).toEqual([[1, 1, 600, 20000, "WholeCell"], [2, 3, 4.5, 20000, "CClamp"]]);
    expect(r.series[1].traces).toEqual(["stim [A]", "Vmon-1 [V]"]);
    expect(seriesLine(r.series[0], 1)).toBe("s1 cont: 1 sweep, 10 min, 20 kHz, whole cell");
    expect(seriesLine(r.series[1], 2)).toBe("g1 s2 steps: 3 sweeps of 1.5 s, 20 kHz, current clamp");
    expect(recordingLine(r)).toBe("2 series, 10.1 min, 20 kHz, whole cell / current clamp");
  });

  it("says when the tree does not store a rate or a mode, and when there is no series", () => {
    const groups: HekaGroup[] = [{ index: 1, label: "", text: "", experimentNumber: 1, series: [
      { index: 1, label: "", comment: "", time: 0, seriesCount: 1, sweeps: [sweep(1, [trace({ xInterval: NaN, recordingMode: null })])] },
    ] }];
    expect(seriesLine(summarizeRecording({ groups }).series[0], 1)).toBe("s1: 1 sweep, 0 s, rate not stored, mode not stored");
    expect(recordingLine(summarizeRecording({ groups: [] }))).toBe("no series");
  });

  it("writes lengths a person reads at a glance", () => {
    expect([0.06, 1.5, 42.4, 354, 2694, 9000].map(durationText)).toEqual(["0.06 s", "1.5 s", "42 s", "5.9 min", "44.9 min", "2.5 h"]);
  });
});

// The current-clamp recordings in data/oracle/cc-dat (docs/oracle-data.md): every one is read and every series listed.
const CC = "data/oracle/cc-dat";
const ccFiles = existsSync(CC) ? readdirSync(CC).filter((f) => /\.dat$/i.test(f)) : [];
describe.skipIf(!ccFiles.length)("what the cc-dat recordings hold", () => {
  it("lists every series of every file, with a rate, a mode and a start time", async () => {
    for (const f of ccFiles) {
      const src = await fileSource(`${CC}/${f}`);
      const file = await openHeka(src);
      const r = summarizeRecording(file);
      await src.close();
      expect(r.series.length).toBe(file.groups.reduce((n, g) => n + g.series.length, 0));
      for (const s of r.series) {
        expect(s.rateHz).toBeGreaterThan(0);
        expect(s.mode).not.toBeNull();
        expect(s.start).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d/);
      }
    }
  });
});

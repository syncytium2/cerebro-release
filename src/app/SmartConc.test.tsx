// The smart-concatenate page drawn to text, and the rules for which series are
// joined. Canvases and file reading do nothing here; scripts/browser-check.mjs
// drives the real page.

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { CellPlan, RecordingUnit } from "../core/collect.ts";
import type { DetectParams, DetectedEvent } from "../core/detect.ts";
import type { DetectedSeries } from "../core/exportCell.ts";
import { SmartConc, cellAsJoined, joinedUnits } from "./SmartConc.tsx";

function unit(series: number, start: number): RecordingUnit {
  return {
    stem: "20990101a", wave: `20990101ag1s${series}sw1t1`, start, duration: 1000,
    series: { index: series, label: "LP 60min" }, trace: { xInterval: 5e-5 },
  } as unknown as RecordingUnit;
}
const detected = (peaks: number[], extra: Partial<DetectedSeries> = {}): DetectedSeries => ({
  events: peaks.map((peakTime) => ({ peakTime }) as DetectedEvent), params: {} as DetectParams, presetName: "lp3", ...extra,
});
// series 1 at 0-1000 s, series 2 after a 500 s gap, series 3 after a 2000 s gap, series 4 never detected
const U = [unit(1, 5e9), unit(2, 5e9 + 1500), unit(3, 5e9 + 4500), unit(4, 5e9 + 6000)];
const CELL: CellPlan = { name: "20990101a", stem: "20990101a", units: U, zero: 0, zeroConfirmed: true };
const RESULTS = {
  [U[0].wave]: detected([10, 20, 30]),
  [U[1].wave]: detected([5], { review: { rejected: [], added: [], confirmed: true } }),
  [U[2].wave]: detected([1, 2]),
};

describe("which series are joined", () => {
  it("joins every detected series unless a person leaves one out", () => {
    expect(joinedUnits(CELL, RESULTS, new Set()).map((u) => u.series.index)).toEqual([1, 2, 3]);
    expect(joinedUnits(CELL, RESULTS, new Set([U[1].wave])).map((u) => u.series.index)).toEqual([1, 3]);
  });

  it("never leaves out the series that is t = 0", () => {
    expect(joinedUnits(CELL, RESULTS, new Set([U[0].wave])).map((u) => u.series.index)).toEqual([1, 2, 3]);
  });

  it("records why each other series is not in the file", () => {
    const c = cellAsJoined({ ...CELL, leftOut: [{ series: 9, wave: "w9", label: "other", reason: "label" }] }, RESULTS, new Set([U[2].wave]));
    expect(c.units.map((u) => u.series.index)).toEqual([1, 2]);
    expect(c.leftOut?.map((x) => [x.series, x.reason])).toEqual([
      [9, "label"], [3, "left out on the smart-concatenate page"], [4, "not detected"],
    ]);
  });
});

describe("Smart concatenate page", () => {
  const html = renderToStaticMarkup(<SmartConc cells={[CELL]} files={new Map()} results={RESULTS} reviewer="" onBack={() => {}} />);

  it("totals the joined series and their gaps", () => {
    expect(html).toContain("6 events in 1h31m from t = 0: 50m00s recorded, 41m40s not recorded in 2 gaps.");
  });

  it("shows where each series starts, flags the long gap, and says what was not detected", () => {
    expect(html).toContain("series 1 (t = 0)");
    expect(html).toContain("1500.000 s");
    expect(html).toContain("33m20s, a long gap");
    expect(html).toContain("not detected");
    expect(html).toMatch(/aria-label="Join series 1"[^>]*disabled/);
    expect(html).toMatch(/aria-label="Join series 4"[^>]*disabled/);
    expect(html).not.toMatch(/aria-label="Join series 2"[^>]*disabled/);
  });

  it("counts the bins that meet a gap", () => {
    // 120 s bins over 5500 s: the gaps 1000-1500 and 2500-4500 are met in part by bins 8, 12, 20 and 37
    expect(html).toContain("46 bins of 120 s.");
    expect(html).toContain("4 bins meet a gap");
  });

  it("says the cell is saved as not reviewed when only some series are confirmed", () => {
    expect(html).toContain("20990101a: series 1, 2, 3 (series 4 left out), partly reviewed, so saved as not reviewed");
  });
});

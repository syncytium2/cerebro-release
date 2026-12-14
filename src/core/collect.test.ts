import { describe, expect, it } from "vitest";
import { gapsBefore, hms, labelsOf, planBlockers, planFile, withZero, type RecordingUnit } from "./collect.ts";

// Made-up units: only the fields the planning reads.
function unit(series: number, start: number, duration: number, label = "LP 60min"): RecordingUnit {
  return {
    stem: "20990101a", wave: `20990101ag1s${series}sw1t1`, start, duration,
    series: { index: series, label },
  } as unknown as RecordingUnit;
}

const T = 5.4e9;
// series 1-2 close together, a 97-minute gap, then 3-4
const FILE = [unit(1, T, 1200), unit(2, T + 1400, 1200), unit(3, T + 8420, 900), unit(4, T + 9350, 600)];

describe("collector planning", () => {
  it("lists labels in first-seen order with counts", () => {
    expect(labelsOf([unit(1, T, 10, "IV"), unit(2, T + 20, 10), unit(3, T + 40, 10)])).toEqual([
      { label: "IV", count: 1 },
      { label: "LP 60min", count: 2 },
    ]);
  });

  it("measures the unrecorded time before each series", () => {
    expect(gapsBefore(FILE)).toEqual([null, 200, 5820, 30]);
  });

  it("keeps a file as one cell and flags a long gap as undecided", () => {
    const plan = planFile("20990101a", FILE, { gapFlag_s: 600 });
    expect(plan.cells.map((c) => c.name)).toEqual(["20990101a"]);
    expect(plan.undecidedSplits).toEqual([3]);
    expect(planBlockers(plan)).toHaveLength(2); // the gap, and t = 0
  });

  it("splits where a person says so, and names the cells by their first series", () => {
    const plan = planFile("20990101a", FILE, { gapFlag_s: 600, splitBefore: [3] });
    expect(plan.cells.map((c) => c.name)).toEqual(["20990101as1", "20990101as3"]);
    expect(plan.cells.map((c) => c.units.map((u) => u.series.index))).toEqual([[1, 2], [3, 4]]);
    expect(plan.undecidedSplits).toEqual([]);
  });

  it("accepts a person's word that a long gap is the same cell", () => {
    const plan = planFile("20990101a", FILE, { gapFlag_s: 600, keepTogether: [3] });
    expect(plan.cells).toHaveLength(1);
    expect(plan.undecidedSplits).toEqual([]);
  });

  it("never confirms t = 0 by itself", () => {
    const plan = planFile("20990101a", FILE, { gapFlag_s: 600, keepTogether: [3] });
    expect(plan.cells[0].zeroConfirmed).toBe(false);
    expect(planBlockers(plan)).toEqual(["20990101a: confirm which series is t = 0 (the one triggered with the imaging)."]);
  });

  it("moves t = 0 to a later series and drops what came before it", () => {
    const plan = planFile("20990101a", FILE, { gapFlag_s: 600, keepTogether: [3] });
    const { cell, dropped } = withZero(plan.cells[0], 2);
    expect(cell.units.map((u) => u.series.index)).toEqual([2, 3, 4]);
    expect(cell.zero).toBe(0);
    expect(cell.zeroConfirmed).toBe(true);
    expect(dropped.map((u) => u.series.index)).toEqual([1]);
    expect(planBlockers({ ...plan, cells: [cell] })).toEqual([]);
    expect(() => withZero(plan.cells[0], 9)).toThrow(/not in cell/);
  });

  it("formats durations", () => {
    expect([hms(12), hms(187), hms(3725)]).toEqual(["12s", "3m07s", "1h02m"]);
  });
});

describe("several PatchMaster groups", () => {
  it("are refused rather than mixed up", () => {
    const a = { ...unit(1, T, 100), group: { index: 1 } } as unknown as RecordingUnit;
    const b = { ...unit(1, T + 500, 100), group: { index: 2 } } as unknown as RecordingUnit;
    expect(() => planFile("20990101a", [a, b], { gapFlag_s: 600 })).toThrow(/more than one PatchMaster group/);
  });
});

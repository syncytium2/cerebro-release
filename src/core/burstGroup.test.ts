import { describe, expect, it } from "vitest";
import { analyzeRegion, variableBurstWindow, type Recording } from "./burst.ts";
import { cellsAtBurstWindow, groupMaxBurstWindow, indexOfBurstWindow, regionsTable, uniqueGroups, type CellRegionAnalysis } from "./burstGroup.ts";

// Hand-worked cases from AGG_maxBW_getValues.ipf, AGG_groupTableOutput.ipf and AGG_burstRegionPlot.ipf. Igor's own
// group output has not been found to test against (docs/parity.md).

const WINDOWS = [0.25, 0.5, 1];
const rec = (duration: number): Recording => ({ duration, gapStarts: [], gapEnds: [] });
const region = { start: 0, end: 100, rateDuration: 100 };

function cell(name: string, group: string, times: number[] | null): CellRegionAnalysis {
  return { cell: name, group, windows: WINDOWS, analysis: times ? analyzeRegion(variableBurstWindow(times, WINDOWS, rec(100)), region) : null };
}

// Intervals 0.375 and 0.75: no burst at 0.25; one 2-spike burst at 0.5; one 3-spike burst at 1.
const A = cell("a", "g1", [10, 10.375, 11.125]);
// Intervals 0.125, then 5, then 0.125: two bursts at every window.
const B = cell("b", "g1", [20, 20.125, 25.125, 25.25]);
const SILENT = cell("c", "g1", [50]);
const MISSING = cell("d", "g1", null);
const OTHER = cell("e", "g2", [60, 60.375, 60.75]);

describe("uniqueGroups", () => {
  it("keeps first-seen order and drops blanks", () => {
    expect(uniqueGroups([{ group: "b" }, { group: "" }, { group: "a" }, { group: "b" }])).toEqual(["b", "a"]);
  });
});

describe("groupMaxBurstWindow", () => {
  const [g1, g2] = groupMaxBurstWindow([A, B, SILENT, MISSING, OTHER], WINDOWS);

  it("takes each cell's window with the most bursts, NaN for a cell with none, and leaves out a cell with no analysis", () => {
    expect(g1.cells).toEqual(["a", "b", "c"]);
    expect(g1.cellMaxBurstWindows).toEqual([0.5, 0.25, NaN]);
    expect(g1.meanOfCellMaxBurstWindows).toBeCloseTo(0.375, 12);
  });

  it("averages burst frequency over the analysed cells, silent ones included, and takes the first window at the peak", () => {
    // bursts per 100 s: a 0,1,1; b 2,2,2; c 0,0,0 -> mean 2/3, 1, 1 (per 100 s)
    expect([...g1.meanBurstFrequency].map((x) => x * 300)).toEqual([2, 3, 3].map((x) => expect.closeTo(x, 12)));
    expect(g1.maxBurstWindowOfMeanFrequency).toBe(0.5);
    expect(g1.anyBursts).toBe(true);
  });

  it("reports the first window for a group with no bursts, and says so", () => {
    const [g] = groupMaxBurstWindow([SILENT], WINDOWS);
    expect(g.maxBurstWindowOfMeanFrequency).toBe(0.25);
    expect(g.meanOfCellMaxBurstWindows).toBeNaN();
    expect(g.anyBursts).toBe(false);
  });

  it("gives NaN for a group with no analysed cell", () => {
    const [g] = groupMaxBurstWindow([MISSING], WINDOWS);
    expect(g.maxBurstWindowOfMeanFrequency).toBeNaN();
    expect([...g.meanBurstFrequency].every(Number.isNaN)).toBe(true);
  });

  it("refuses a cell analysed at other windows", () => {
    expect(() => groupMaxBurstWindow([{ ...A, windows: [0.25, 0.5] }], WINDOWS)).toThrow(/don't match/);
    expect(g2.cells).toEqual(["e"]);
  });
});

describe("cellsAtBurstWindow and regionsTable", () => {
  it("looks a window up by exact match", () => {
    expect(indexOfBurstWindow(WINDOWS, 0.5)).toBe(1);
    expect(() => indexOfBurstWindow(WINDOWS, 0.3)).toThrow(/not one of/);
  });

  it("gives every cell's summary at one window, null where there is no analysis", () => {
    const rows = cellsAtBurstWindow([A, MISSING], WINDOWS, 1);
    expect(rows[0].summary!.bursts).toBe(1);
    expect(rows[0].summary!.spikesPerBurst).toBe(3);
    expect(rows[1].summary).toBeNull();
  });

  it("lays one parameter out by region and cell, cells sorted by group then name, NaN where missing", () => {
    const t = regionsTable(new Map([["baseline", [OTHER, B, A]], ["treat1", [A]]]), WINDOWS, 1, "bn");
    expect(t.cells.map((c) => c.cell)).toEqual(["a", "b", "e"]);
    expect(t.values).toEqual([[1, 2, 1], [1, NaN, NaN]]);
  });
});

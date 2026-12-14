// The group half of Igor's vary-burst-window tool (the AGG VBW panel): what it makes from many cells' region
// analyses. burst.ts holds the per-cell half (detection at each window, the summaries, each cell's window with the
// most bursts).
//
// Port of (coding-project 97e5561; AGG_VBWPanel unchanged since):
//   5_maxBW/AGG_maxBW_getValues.ipf            getMaxBW, getUniqueTrtGroupsWave, makeTrtGroupWaves
//   6_groupAnalysisOutput/AGG_groupTableOutput.ipf   getIndexOfBW, storeBurstParamsAtBW,
//                                                    updateOutputBurstParamsWaves
//   7_regionAnalysisOutput/AGG_burstRegionPlot.ipf   makeOutputRegionsWave (the table behind the region plot)
//
// The panel's plots are not ported here; what they draw is in these results.
//
// Kept, because results depend on them:
// - A group's cells are those with that group name, in the order given; a blank group name is no group.
// - A cell with no analysis for the region (no spike file, say) is left out of its group, not counted as zero.
// - "By cell maximum": the mean of the cells' windows with the most bursts. A cell with no bursts at any window has
//   NaN there, and the mean leaves NaNs out (WaveStats V_avg); with every cell NaN, or no cell, it is NaN.
// - "By average burst frequency": the burst frequency at each window averaged over the group's cells, cells with no
//   bursts included (their 0 brings the curve down but does not move its peak); the window at its peak, the first
//   if several tie (FindValue). Igor computes this whenever a group has a cell: if no cell of the group has a burst,
//   the curve is all 0 and the window reported is the first one. That is kept; `anyBursts` says when it happened.
// - Every cell must have been analysed at the same windows as the group, or Igor aborts. So does this.
// - The value at a chosen window is looked up by exact match (FindValue /V); a window not in the list is an error.
// - The region table sorts cells by group, then by name, alphanumerically (Sort/A=2).

import type { BurstSummary, RegionBurstAnalysis } from "./burst.ts";

export interface CellRegionAnalysis {
  cell: string;
  /** The treatment group, as the panel's group column; "" for none. */
  group: string;
  /** The windows the cell was analysed at. */
  windows: ArrayLike<number>;
  /** null when the cell has no analysis for this region. */
  analysis: RegionBurstAnalysis | null;
}

export interface GroupMaxBurstWindow {
  group: string;
  /** Cells analysed, in order. */
  cells: string[];
  /** Each analysed cell's window with the most bursts; NaN for a cell with no bursts [maxBWs_group#]. */
  cellMaxBurstWindows: number[];
  /** Mean of cellMaxBurstWindows, NaNs left out [avgMaxBW_group#]. */
  meanOfCellMaxBurstWindows: number;
  /** Burst frequency at each window, averaged over the analysed cells; NaN with none [avgBF_group#]. */
  meanBurstFrequency: Float64Array;
  /** The window where meanBurstFrequency peaks, the first if tied; NaN with no cell [maxBW_forAvgBF_group#]. */
  maxBurstWindowOfMeanFrequency: number;
  /** Some analysed cell has a burst at some window. When false, maxBurstWindowOfMeanFrequency is only the first window. */
  anyBursts: boolean;
}

/** getUniqueTrtGroupsWave: the group names, each once, in first-seen order, blanks dropped. */
export function uniqueGroups(cells: readonly { group: string }[]): string[] {
  const seen: string[] = [];
  for (const c of cells) if (c.group.length > 0 && !seen.includes(c.group)) seen.push(c.group);
  return seen;
}

function sameWindows(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** getMaxBW: for each group, both ways of finding the burst window that suits it. */
export function groupMaxBurstWindow(cells: readonly CellRegionAnalysis[], windows: ArrayLike<number>): GroupMaxBurstWindow[] {
  return uniqueGroups(cells).map((group) => {
    const analysed = cells.filter((c) => c.group === group && c.analysis !== null);
    for (const c of analysed) {
      if (!sameWindows(c.windows, windows)) throw new Error(`burst group: the burst windows for cell ${c.cell} don't match the detection's`);
    }
    const cellMax = analysed.map((c) => c.analysis!.maxBurstWindow);
    const finite = cellMax.filter((x) => !Number.isNaN(x));
    const mean = new Float64Array(windows.length).fill(NaN);
    let peak = NaN;
    if (analysed.length > 0) {
      const total = new Float64Array(windows.length);
      for (const c of analysed) c.analysis!.summaries.forEach((s, k) => (total[k] += s.burstFrequency));
      for (let k = 0; k < windows.length; k++) mean[k] = total[k] / analysed.length;
      let best = 0;
      for (let k = 1; k < windows.length; k++) if (mean[k] > mean[best]) best = k;
      peak = windows[best];
    }
    return {
      group,
      cells: analysed.map((c) => c.cell),
      cellMaxBurstWindows: cellMax,
      meanOfCellMaxBurstWindows: finite.length > 0 ? finite.reduce((s, x) => s + x, 0) / finite.length : NaN,
      meanBurstFrequency: mean,
      maxBurstWindowOfMeanFrequency: peak,
      anyBursts: analysed.some((c) => c.analysis!.summaries.some((s) => s.bursts > 0)),
    };
  });
}

/** getIndexOfBW: the index of a window in the list, by exact match. */
export function indexOfBurstWindow(windows: ArrayLike<number>, bw: number): number {
  for (let k = 0; k < windows.length; k++) if (windows[k] === bw) return k;
  throw new Error(`burst group: ${bw} s is not one of the burst windows`);
}

export interface CellAtWindow {
  cell: string;
  group: string;
  /** null when the cell has no analysis for the region (Igor leaves the row NaN). */
  summary: BurstSummary | null;
}

/** updateOutputBurstParamsWaves: every cell's summary at one burst window, cells in the order given. */
export function cellsAtBurstWindow(cells: readonly CellRegionAnalysis[], windows: ArrayLike<number>, bw: number): CellAtWindow[] {
  const k = indexOfBurstWindow(windows, bw);
  return cells.map((c) => ({ cell: c.cell, group: c.group, summary: c.analysis ? c.analysis.summaries[k] : null }));
}

/** The summary's fields, by the panel's wave names. */
export const BURST_PARAMETERS = {
  bn: "bursts", mbd: "meanBurstDuration", spb: "spikesPerBurst", bf: "burstFrequency", ssn: "singleSpikes",
  ssf: "singleSpikeFrequency", tf: "totalFrequency", inter: "meanInterEventInterval", intra: "meanIntraBurstInterval",
  bFlags: "flaggedBursts", ssFlags: "flaggedSingleSpikes",
} as const satisfies Record<string, keyof BurstSummary>;
export type BurstParameter = keyof typeof BURST_PARAMETERS;

/** Igor's Sort/A=2 order on (group, name): case-insensitive, numbers within names compared as numbers. */
const alnum = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

export interface RegionsTable {
  parameter: BurstParameter;
  burstWindow: number;
  regions: string[];
  cells: { cell: string; group: string }[];
  /** values[region][cell]; NaN where the cell has no analysis for the region. */
  values: number[][];
}

/**
 * makeOutputRegionsWave: one parameter at one burst window, for each region and cell. `byRegion` maps a region's
 * name to its cells' analyses.
 */
export function regionsTable(
  byRegion: ReadonlyMap<string, readonly CellRegionAnalysis[]>, windows: ArrayLike<number>, bw: number, parameter: BurstParameter,
): RegionsTable {
  const k = indexOfBurstWindow(windows, bw);
  const all = new Map<string, string>();
  for (const cells of byRegion.values()) for (const c of cells) if (!all.has(c.cell)) all.set(c.cell, c.group);
  const cells = [...all].map(([cell, group]) => ({ cell, group }))
    .sort((a, b) => alnum.compare(a.group, b.group) || alnum.compare(a.cell, b.cell));
  const regions = [...byRegion.keys()];
  const field = BURST_PARAMETERS[parameter];
  const values = regions.map((r) => {
    const here = byRegion.get(r)!;
    return cells.map(({ cell }) => {
      const a = here.find((c) => c.cell === cell)?.analysis;
      return a ? a.summaries[k][field] : NaN;
    });
  });
  return { parameter, burstWindow: bw, regions, cells, values };
}

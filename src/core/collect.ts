// The Collector's decisions, without any interface: which series of a
// recording to take, which cell each belongs to, and which series is t = 0.
//
// Igor's Collector (the_collector v2_4.ipf) lists the labels found in the
// files, lets the user pick one, and imports the matching series. Two things
// it left to the user's head are made explicit here, because the result
// depends on them and nothing recorded them:
//
// - One .dat can hold more than one cell. A long gap between series is the
//   hint, and a person confirms it.
// - Which series is t = 0. PatchMaster is started by a TTL pulse from the
//   imaging software, so the triggered series shares its zero with the
//   imaging recording. That is usually the first series but not after a
//   movement restart, so it too is a person's call.
//
// This module only proposes. `confirmed` flags say what a person has agreed to.

import { igorWaveName, type HekaFile, type HekaGroup, type HekaSeries, type HekaSweep, type HekaTrace } from "./heka.ts";

/** One recorded sweep of one series: what Igor holds as a wave. */
export interface RecordingUnit {
  /** File name without .dat: the loose-patch date code. */
  stem: string;
  /** Igor's wave name, e.g. 20260121ag1s2sw1t1. */
  wave: string;
  group: HekaGroup;
  series: HekaSeries;
  sweep: HekaSweep;
  trace: HekaTrace;
  /** PatchMaster time stamp of the sweep, s. */
  start: number;
  /** Recorded length, s. */
  duration: number;
}

/** Every sweep of a file that has the given trace, in file order. */
export function unitsOf(file: HekaFile, stem: string, traceIndex = 1): RecordingUnit[] {
  const units: RecordingUnit[] = [];
  for (const g of file.groups)
    for (const s of g.series)
      for (const sw of s.sweeps) {
        const t = sw.traces.find((tr) => tr.index === traceIndex);
        if (!t) continue;
        units.push({
          stem, wave: igorWaveName(stem, g, s, sw, t), group: g, series: s, sweep: sw, trace: t,
          start: sw.time, duration: t.dataPoints * t.xInterval,
        });
      }
  return units;
}

/** Labels in first-seen order, with how many units carry each (the Collector's label list). */
export function labelsOf(units: readonly RecordingUnit[]): { label: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const u of units) counts.set(u.series.label, (counts.get(u.series.label) ?? 0) + 1);
  return [...counts].map(([label, count]) => ({ label, count }));
}

/** Unrecorded time before each unit, s: start minus the previous unit's end. null for the first. */
export function gapsBefore(units: readonly RecordingUnit[]): (number | null)[] {
  return units.map((u, i) => (i === 0 ? null : u.start - (units[i - 1].start + units[i - 1].duration)));
}

export interface CellPlan {
  /** Date code, with `s<first series>` appended when the file is split into several cells. */
  name: string;
  stem: string;
  /** The cell's series, in time order. */
  units: RecordingUnit[];
  /** Index into `units` of the series that is t = 0. */
  zero: number;
  /** A person has agreed that `zero` is the triggered series. */
  zeroConfirmed: boolean;
  /** Series of this cell's stretch of the file that are not in it, and why. Filled by whoever built the plan. */
  leftOut?: { series: number; wave: string; label: string; reason: string }[];
  /** The recording the cell came from, for the record. */
  source?: { file: string; bytes: number | null; version: string | null };
}

export interface FilePlan {
  stem: string;
  cells: CellPlan[];
  /**
   * Series numbers where a long gap suggests a second cell and nobody has said
   * yes or no yet. The plan is not ready while any remain.
   */
  undecidedSplits: number[];
}

/**
 * Lay out one file's chosen units as cells.
 *
 * `splitBefore` lists series numbers that start a new cell (a person's
 * decision). `keepTogether` lists series numbers where a person looked at a
 * long gap and said it is the same cell. Any gap longer than `gapFlag_s` in
 * neither list is reported as undecided.
 */
export function planFile(
  stem: string,
  chosen: readonly RecordingUnit[],
  opts: { gapFlag_s: number; splitBefore?: readonly number[]; keepTogether?: readonly number[] },
): FilePlan {
  // Series are told apart by series number, which restarts in every PatchMaster group. Every
  // loose-patch file seen so far has one group; refuse rather than mix two up.
  if (new Set(chosen.map((u) => u.group?.index)).size > 1) {
    throw new Error(`${stem}: the chosen series come from more than one PatchMaster group, which is not supported yet`);
  }
  const split = new Set(opts.splitBefore ?? []);
  const keep = new Set(opts.keepTogether ?? []);
  const gaps = gapsBefore(chosen);
  const groups: RecordingUnit[][] = [];
  const undecidedSplits: number[] = [];
  chosen.forEach((u, i) => {
    const n = u.series.index;
    const sameSeriesAsPrevious = i > 0 && chosen[i - 1].series.index === n;
    if (i === 0 || (split.has(n) && !sameSeriesAsPrevious)) groups.push([]);
    else if ((gaps[i] ?? 0) > opts.gapFlag_s && !keep.has(n) && !sameSeriesAsPrevious) undecidedSplits.push(n);
    groups[groups.length - 1].push(u);
  });
  const cells = groups.map((units) => ({
    name: groups.length === 1 ? stem : `${stem}s${units[0].series.index}`,
    stem,
    units,
    zero: 0,
    zeroConfirmed: false,
  }));
  return { stem, cells, undecidedSplits };
}

/**
 * The same cell with another series as t = 0, confirmed. Series before it are
 * dropped from the cell: they belong to a run that was abandoned.
 */
export function withZero(cell: CellPlan, seriesIndex: number): { cell: CellPlan; dropped: RecordingUnit[] } {
  const at = cell.units.findIndex((u) => u.series.index === seriesIndex);
  if (at < 0) throw new Error(`series ${seriesIndex} is not in cell ${cell.name}`);
  return {
    cell: { ...cell, units: cell.units.slice(at), zero: 0, zeroConfirmed: true },
    dropped: cell.units.slice(0, at),
  };
}

/** What still needs a person before detection can run, in words; empty when nothing does. */
export function planBlockers(plan: FilePlan): string[] {
  const out: string[] = [];
  for (const n of plan.undecidedSplits) {
    out.push(`${plan.stem}: there is a long gap before series ${n}. Is that a second cell?`);
  }
  for (const c of plan.cells) {
    if (!c.zeroConfirmed) out.push(`${c.name}: confirm which series is t = 0 (the one triggered with the imaging).`);
  }
  return out;
}

/** Seconds as 1h02m, 3m07s or 12s. */
export function hms(seconds: number): string {
  const s = Math.round(seconds);
  if (s >= 3600) return `${Math.floor(s / 3600)}h${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}m`;
  if (s >= 60) return `${Math.floor(s / 60)}m${String(s % 60).padStart(2, "0")}s`;
  return `${s}s`;
}

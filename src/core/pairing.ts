// Which imaging recording started with which series: read from the pairing
// table (scripts/pair-imaging.ts) and put into a spike file's timeZero.
//
// PatchMaster is started by a TTL pulse from the imaging software, so the
// triggered series and the imaging recording share their zero. The table pairs
// them by wall clock. Only rows the table calls settled are used, and only for
// a file that actually holds the triggered series: then the series' own offset
// in the file is the offset of the imaging clock, with nothing recomputed.
//
// tools/pxp_sct.py applies the same rule (imaging_for).

import type { SpikeFileImaging } from "./spikeFile.ts";

export interface PairingRow {
  /** The imaging recording. */
  slice: string;
  /** Recording name without .dat. */
  stem: string;
  triggeredSeries: number;
  /** "YYYY-MM-DDTHH:MM:SS" */
  imagingStart: string;
  clockDifference_s: number;
}

const NEEDED = ["slice", "dat_file", "triggered_series", "clock_difference_s", "pairing_settled", "imaging_start_local"];

/** The settled rows of a pairing table. Throws when the text is not one. */
export function parsePairingTable(text: string): PairingRow[] {
  const lines = text.split(/\r?\n/).filter((l) => l.trim() !== "" && !l.startsWith("#")); // "#" lines: where a published copy came from
  if (lines.length === 0) throw new Error("pairing table: empty");
  const head = lines[0].split("\t");
  const missing = NEEDED.filter((k) => !head.includes(k));
  if (missing.length) throw new Error(`pairing table: missing column${missing.length === 1 ? "" : "s"} ${missing.join(", ")}`);
  const at = (cells: string[], k: string) => cells[head.indexOf(k)] ?? "";
  const rows: PairingRow[] = [];
  for (const line of lines.slice(1)) {
    const c = line.split("\t");
    if (at(c, "pairing_settled") !== "yes" || at(c, "dat_file") === "" || at(c, "triggered_series") === "") continue;
    const triggeredSeries = Number(at(c, "triggered_series"));
    const clockDifference_s = Number(at(c, "clock_difference_s"));
    if (!Number.isInteger(triggeredSeries) || !Number.isFinite(clockDifference_s)) {
      throw new Error(`pairing table: ${at(c, "slice")} has a series or clock difference that is not a number`);
    }
    rows.push({
      slice: at(c, "slice"), stem: at(c, "dat_file").replace(/\.dat$/i, ""), triggeredSeries,
      imagingStart: at(c, "imaging_start_local").replace(" ", "T"), clockDifference_s,
    });
  }
  return rows;
}

/**
 * The `timeZero.imaging` entries for a file made from recording `stem` that
 * holds the given series. Empty when no settled pairing names one of them.
 */
export function imagingFor(
  rows: readonly PairingRow[],
  stem: string,
  series: readonly { series: number; offset_s: number }[],
  tableName: string,
): SpikeFileImaging[] {
  const out: SpikeFileImaging[] = [];
  for (const r of rows) {
    if (r.stem !== stem) continue;
    const hit = series.find((s) => s.series === r.triggeredSeries);
    if (!hit) continue;
    out.push({
      recording: r.slice, start: r.imagingStart, triggeredSeries: r.triggeredSeries, offset_s: hit.offset_s,
      clockDifference_s: r.clockDifference_s, source: `wall clocks of the two recordings; ${tableName}`,
    });
  }
  return out;
}

/**
 * Whether an imaging recording of this .dat is another cell's: the table names a different cell for it, and it started
 * with a series this cell does not hold. A recording can hold two cells, each with its own imaging. A row naming no
 * cell, or starting with one of this cell's series, is this cell's to account for.
 */
export function isAnotherCells(
  row: Pick<PairingRow, "slice" | "triggeredSeries">,
  sliceRows: readonly Pick<SliceRow, "slice" | "cell">[],
  cell: string,
  seriesOfCell: readonly number[],
): boolean {
  const named = sliceRows.find((r) => r.slice === row.slice)?.cell ?? "";
  return named !== "" && named !== cell && !seriesOfCell.includes(row.triggeredSeries);
}

/** A row of the pairing table that names a recording, settled or not: what the cell list shows as the cell's slice. */
export interface SliceRow {
  /** The imaging recording. */
  slice: string;
  /** The cell whose spike file the table matched to it; empty when none. */
  cell: string;
  /** Recording name without .dat. */
  stem: string;
  /** The series the imaging started with, as the clocks put it; null when the table gives none. */
  triggeredSeries: number | null;
  settled: boolean;
  /** The table's note: why a pairing is not settled, and what else it found. */
  note: string;
}

/**
 * Every row of a pairing table that names a recording, the unsettled ones included, so a person sees the slice and
 * why it is not settled rather than nothing. Rows that name no recording are left out. Throws when the text is not a
 * pairing table.
 */
export function parseSliceRows(text: string): SliceRow[] {
  const lines = text.split(/\r?\n/).filter((l) => l.trim() !== "" && !l.startsWith("#")); // "#" lines: where a published copy came from
  if (lines.length === 0) throw new Error("pairing table: empty");
  const head = lines[0].split("\t");
  const missing = ["slice", "cell", "dat_file", "triggered_series", "pairing_settled", "note"].filter((k) => !head.includes(k));
  if (missing.length) throw new Error(`pairing table: missing column${missing.length === 1 ? "" : "s"} ${missing.join(", ")}`);
  const at = (cells: string[], k: string) => (cells[head.indexOf(k)] ?? "").trim();
  const rows: SliceRow[] = [];
  for (const line of lines.slice(1)) {
    const c = line.split("\t");
    if (at(c, "dat_file") === "" || at(c, "slice") === "") continue;
    const n = Number(at(c, "triggered_series"));
    rows.push({
      slice: at(c, "slice"), cell: at(c, "cell"), stem: at(c, "dat_file").replace(/\.dat$/i, ""),
      triggeredSeries: at(c, "triggered_series") !== "" && Number.isInteger(n) ? n : null,
      settled: at(c, "pairing_settled") === "yes", note: at(c, "note"),
    });
  }
  return rows;
}

/**
 * The slices of a cell on the cell list: the rows the table matched to the cell itself (through its spike file) when
 * there are any, otherwise every row whose recording is the cell's own, as for a recording that holds two cells
 * (20260629b: the slices of series 1 and 4) or one not yet saved. `byRecording` says which, since a row found through
 * the recording is told apart by its series rather than by the cell.
 */
export function slicesOf(rows: readonly SliceRow[], cell: string): { rows: SliceRow[]; byRecording: boolean } {
  const own = rows.filter((r) => r.cell === cell);
  if (own.length) return { rows: own, byRecording: false };
  return { rows: rows.filter((r) => r.stem === cell), byRecording: true };
}

// ---- A table a person supplies: names and start times (ADR 98fb) ----
//
// Pairing is optional. A person who needs event times on another recording's clock gives a table naming each of those
// recordings and when it started; the series that started with it is found by the wall clocks when the PatchMaster
// recording is opened. The lab's own table (above) already names the series, and is used as it is.

/** One row of a start table: another recording, and when it started by the acquisition computer's clock. */
export interface StartRow {
  /** The other recording's name (an imaging file, a video, anything with a start). */
  name: string;
  /** "YYYY-MM-DDTHH:MM:SS[.sss]", acquisition-computer local time. */
  start: string;
  /** The PatchMaster recording it belongs to, without .dat; null when the table does not say. */
  stem: string | null;
}

/** A series within this of the start is the one that started with it. */
export const START_TOLERANCE_S = 6;
/** A second series this close to the start makes the choice unsafe: the row is not paired. */
export const START_RIVAL_S = 30;

const cellsOf = (line: string): string[] => (line.includes("\t") ? line.split("\t") : line.split(",")).map((c) => c.trim().replace(/^"(.*)"$/, "$1"));

/** Whether the text is the lab's settled pairing table (it names the series) rather than a start table. */
export function isSettledTable(text: string): boolean {
  const head = cellsOf(text.split(/\r?\n/).find((l) => l.trim() !== "" && !l.startsWith("#")) ?? "");
  return NEEDED.every((k) => head.includes(k));
}

/**
 * A start table: tab- or comma-separated, with a header naming the columns `name` (or `file`) and `start`, and
 * optionally `recording` (the PatchMaster file a row belongs to). Throws, saying which line, when it is not one.
 */
export function parseStartTable(text: string): StartRow[] {
  const lines = text.split(/\r?\n/).filter((l) => l.trim() !== "" && !l.trim().startsWith("#"));
  if (lines.length === 0) throw new Error("pairing table: empty");
  const head = cellsOf(lines[0]).map((h) => h.toLowerCase());
  const nameAt = head.indexOf("name") >= 0 ? head.indexOf("name") : head.indexOf("file");
  const startAt = head.indexOf("start");
  const recordingAt = head.indexOf("recording");
  if (nameAt < 0 || startAt < 0) throw new Error("pairing table: needs the columns name (or file) and start; recording is optional");
  const rows: StartRow[] = [];
  lines.slice(1).forEach((line, i) => {
    const c = cellsOf(line);
    const name = c[nameAt] ?? "";
    const start = (c[startAt] ?? "").replace(" ", "T");
    if (name === "") throw new Error(`pairing table: line ${i + 2} has no name`);
    if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?$/.test(start) || Number.isNaN(Date.parse(start + "Z"))) {
      throw new Error(`pairing table: line ${i + 2} (${name}) has a start that is not a time: "${c[startAt] ?? ""}" (want YYYY-MM-DD HH:MM:SS)`);
    }
    const recording = recordingAt >= 0 ? (c[recordingAt] ?? "").replace(/\.dat$/i, "") : "";
    rows.push({ name, start, stem: recording === "" ? null : recording });
  });
  return rows;
}

/** A series of an opened recording and when it started ("YYYY-MM-DDTHH:MM:SS.sss", heka.ts acquisitionClock). */
export interface SeriesClock {
  series: number;
  clock: string;
}

/**
 * The rows of a start table paired with the series of one opened recording. A row is paired when exactly one series
 * started within START_TOLERANCE_S of it and no other within START_RIVAL_S. A row that names this recording but does
 * not pair is in `unpaired` with the reason; a row that names no recording and matches nothing here is another
 * recording's and is left out without comment.
 */
export function pairByStart(
  starts: readonly StartRow[],
  stem: string,
  series: readonly SeriesClock[],
): { rows: PairingRow[]; unpaired: { name: string; why: string }[] } {
  const rows: PairingRow[] = [];
  const unpaired: { name: string; why: string }[] = [];
  const seconds = (t: string) => Date.parse(t + "Z") / 1000;
  for (const s of starts) {
    if (s.stem !== null && s.stem !== stem) continue;
    const at = seconds(s.start);
    const near = series.map((x) => ({ series: x.series, d: at - seconds(x.clock) })).sort((a, b) => Math.abs(a.d) - Math.abs(b.d));
    const best = near[0];
    if (!best || Math.abs(best.d) > START_TOLERANCE_S) {
      if (s.stem === stem) unpaired.push({ name: s.name, why: best ? `no series started within ${START_TOLERANCE_S} s of it (the nearest, series ${best.series}, is ${Math.abs(best.d).toFixed(1)} s ${best.d > 0 ? "earlier" : "later"})` : "the recording has no series" });
      continue;
    }
    const rival = near[1];
    if (rival && Math.abs(rival.d) <= START_RIVAL_S) {
      unpaired.push({ name: s.name, why: `series ${best.series} and series ${rival.series} both started within ${START_RIVAL_S} s of it` });
      continue;
    }
    rows.push({ slice: s.name, stem, triggeredSeries: best.series, imagingStart: s.start.slice(0, 19), clockDifference_s: Math.round(best.d * 1000) / 1000 });
  }
  return { rows, unpaired };
}

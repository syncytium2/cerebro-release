// The pairing the app knows: which other recording (for the lab, an imaging recording) started with which
// PatchMaster series. Pairing is optional (ADR 98fb). The table comes, in this order, from:
//
//   1. a file the person chooses on the cells page, for this visit;
//   2. the data folder's tables/pairing.r<N>.tsv, the highest N;
//   3. the table built into the lab's app (builtInPairing.ts; a public build has none).
//
// With none, nothing is paired: the person ticks the series of each cell and says which is t = 0.
//
// Two kinds of table are read (src/core/pairing.ts). The lab's settled table names the series already. A start table
// gives names and start times only; its rows are paired by the wall clocks with the series of each recording as it is
// opened (noteSeries), and a spike file saved here carries the pairing either way.

import { useSyncExternalStore } from "react";
import { isSettledTable, pairByStart, parsePairingTable, parseSliceRows, parseStartTable, type PairingRow, type SeriesClock, type SliceRow, type StartRow } from "../core/pairing.ts";
import { BUILT_IN_TABLES } from "./builtInPairing.ts";

export interface Pairing {
  /** The table's file name, written into each spike file as the pairing's source. Empty when there is none. */
  table: string;
  /** Where the table came from, for the page to say. */
  source: "none" | "built into the app" | "the data folder" | "chosen by hand";
  /** Every pairing known now: the settled rows of the table, and the start rows paired with the recordings opened. */
  rows: PairingRow[];
  /** Every row of a settled table that names a recording, settled or not: the slices the cell list shows. */
  sliceRows: SliceRow[];
  /** The rows of a start table; empty for a settled table. */
  starts: StartRow[];
  /** Start rows that name an opened recording and did not pair, with the reason, by recording. */
  unpaired: Record<string, { name: string; why: string }[]>;
  /** Why a table that was found is not in use; null otherwise. */
  problem: string | null;
}

interface Table { table: string; source: Pairing["source"]; settled: PairingRow[]; sliceRows: SliceRow[]; starts: StartRow[]; problem: string | null }

const NONE: Table = { table: "", source: "none", settled: [], sliceRows: [], starts: [], problem: null };

/** A table's text as the app holds it. Throws when it is neither kind of pairing table. */
export function readPairingTable(text: string, table: string, source: Pairing["source"]): Table {
  if (isSettledTable(text)) return { table, source, settled: parsePairingTable(text), sliceRows: parseSliceRows(text), starts: [], problem: null };
  return { table, source, settled: [], sliceRows: [], starts: parseStartTable(text), problem: null };
}

function builtIn(): Table {
  const newest = Object.keys(BUILT_IN_TABLES).sort().pop();
  if (!newest) return NONE;
  try {
    return readPairingTable(BUILT_IN_TABLES[newest], newest.split("/").pop()!, "built into the app");
  } catch {
    return NONE; // a table that cannot be read pairs nothing; the save list says no pairing is known
  }
}

const BUILT_IN = builtIn();
let fromFolder: Table | null = null;
let chosen: Table | null = null;
/** The series of the recordings opened on this visit, for pairing a start table by the clocks. */
const opened = new Map<string, SeriesClock[]>();

function compute(): Pairing {
  const t = chosen ?? fromFolder ?? BUILT_IN;
  const rows = [...t.settled];
  const unpaired: Pairing["unpaired"] = {};
  if (t.starts.length) {
    for (const [stem, series] of opened) {
      const found = pairByStart(t.starts, stem, series);
      rows.push(...found.rows);
      if (found.unpaired.length) unpaired[stem] = found.unpaired;
    }
  }
  return { table: t.table, source: t.source, rows, sliceRows: t.sliceRows, starts: t.starts, unpaired, problem: t.problem };
}

let now: Pairing = compute();
const listeners = new Set<() => void>();
function changed() {
  now = compute();
  for (const l of listeners) l();
}

/** The pairing as it is now; the component is drawn again when it changes. */
export function usePairing(): Pairing {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => now, () => now);
}

/** The pairing as it is now, outside a component. */
export const currentPairing = (): Pairing => now;

/** The pairings of one recording (by file name without .dat). */
export const pairingsOf = (p: Pairing, stem: string): PairingRow[] => p.rows.filter((r) => r.stem === stem);

/** The data folder's pairing table, or null when the folder has none (or no folder is open). A problem is kept and shown. */
export function setFolderPairing(t: { text: string; table: string } | { problem: string } | null): void {
  if (t === null) fromFolder = null;
  else if ("problem" in t) fromFolder = { ...(BUILT_IN), problem: t.problem };
  else {
    try {
      fromFolder = readPairingTable(t.text, t.table, "the data folder");
    } catch (e) {
      fromFolder = { ...BUILT_IN, problem: `${t.table} is not in use: ${e instanceof Error ? e.message : String(e)}` };
    }
  }
  changed();
}

/** A table the person chose by hand, for this visit; null to go back to the folder's. Throws when it is not a pairing table. */
export function choosePairing(t: { text: string; table: string } | null): void {
  chosen = t ? readPairingTable(t.text, t.table, "chosen by hand") : null;
  changed();
}

/** Tell the pairing which series a recording that was opened holds, and when each started. */
export function noteSeries(stem: string, series: SeriesClock[]): void {
  const had = opened.get(stem);
  if (had && had.length === series.length && had.every((s, i) => s.series === series[i].series && s.clock === series[i].clock)) return;
  opened.set(stem, series);
  if ((chosen ?? fromFolder ?? BUILT_IN).starts.length) changed();
}

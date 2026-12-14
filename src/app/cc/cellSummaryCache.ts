// Each record's sweep summaries (every AP's class and peak, the step, the bridge jumps: core/bridge.ts cellSummary),
// kept so a record visited again costs nothing. Nothing here measures.

import type { CcCell } from "../../core/ccSweeps.ts";
import type { ApQcSettings, Reading } from "../../core/apQc.ts";
import { cellSummary, type SweepSummary } from "../../core/bridge.ts";

const cache = new WeakMap<CcCell, Map<string, (SweepSummary | null)[]>>();
const keyOf = (reading: Reading, s: ApQcSettings) => `${reading}|${s.apLevel_mV}|${s.minStep_pA}|${s.back_ms}`;

export function summaryOf(cell: CcCell, reading: Reading, s: ApQcSettings): (SweepSummary | null)[] {
  const key = keyOf(reading, s);
  let m = cache.get(cell);
  if (!m) cache.set(cell, (m = new Map()));
  let c = m.get(key);
  if (!c) m.set(key, (c = cellSummary(cell, reading, s)));
  return c;
}

export const hasSummary = (cell: CcCell, reading: Reading, s: ApQcSettings) => cache.get(cell)?.has(keyOf(reading, s)) ?? false;

/** What the sweep menu and the stepping need: the APs of each sweep (anywhere in it) and its step. */
export const countsFrom = (sum: (SweepSummary | null)[]) =>
  sum.map((x) => ({
    aps: x?.spikes.crossings.length ?? 0, step_pA: x?.step_pA ?? null, classes: x?.spikes.classes ?? [],
    step: x?.step ?? null, square: x?.square ?? null, crossings: x?.spikes.crossings ?? new Float64Array(0),
  }));

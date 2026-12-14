// What the AP inspector reads, kept so a record or sweep visited again (or read ahead while the person looks at the
// current AP) costs nothing. A large sweep's derivatives run to tens of MB (six float32 waves of 500,000 samples), so
// only a few sweeps are kept. Nothing here measures: it calls apInspect.ts and keeps the answers.

import type { CcCell } from "../../core/ccSweeps.ts";
import type { ApQcSettings, Reading } from "../../core/apQc.ts";
import { apCounts, inspectSweep, type InspectSweep } from "../../core/apInspect.ts";

const counts = new WeakMap<CcCell, Map<string, ReturnType<typeof apCounts>>>();

export function countsOf(cell: CcCell, reading: Reading, s: ApQcSettings): ReturnType<typeof apCounts> {
  const key = `${reading}|${s.apLevel_mV}|${s.minStep_pA}`;
  let m = counts.get(cell);
  if (!m) counts.set(cell, (m = new Map()));
  let c = m.get(key);
  if (!c) m.set(key, (c = apCounts(cell, reading, s)));
  return c;
}

export const hasCounts = (cell: CcCell, reading: Reading, s: ApQcSettings) => counts.get(cell)?.has(`${reading}|${s.apLevel_mV}|${s.minStep_pA}`) ?? false;

const KEEP = 4;
const sweeps: { cell: CcCell; key: string; sw: InspectSweep | null }[] = [];

export function sweepOf(cell: CcCell, i: number, reading: Reading, s: ApQcSettings): InspectSweep | null {
  const key = `${i}|${reading}|${s.dsmooth}|${s.apLevel_mV}|${s.minStep_pA}`;
  const at = sweeps.findIndex((x) => x.cell === cell && x.key === key);
  if (at >= 0) {
    const [hit] = sweeps.splice(at, 1);
    sweeps.push(hit);
    return hit.sw;
  }
  const sw = inspectSweep(cell, i, reading, s);
  sweeps.push({ cell, key, sw });
  while (sweeps.length > KEEP) sweeps.shift();
  return sw;
}

export const hasSweep = (cell: CcCell, i: number, reading: Reading, s: ApQcSettings) =>
  sweeps.some((x) => x.cell === cell && x.key === `${i}|${reading}|${s.dsmooth}|${s.apLevel_mV}|${s.minStep_pA}`);

/** Run `f` when the browser is idle (or soon, where it has no idle callback); returns a cancel. */
export function whenIdle(f: () => void): () => void {
  const w = window as unknown as { requestIdleCallback?: (f: () => void, o?: { timeout: number }) => number; cancelIdleCallback?: (h: number) => void };
  if (w.requestIdleCallback) {
    const h = w.requestIdleCallback(f, { timeout: 1500 });
    return () => w.cancelIdleCallback?.(h);
  }
  const h = setTimeout(f, 200);
  return () => clearTimeout(h);
}

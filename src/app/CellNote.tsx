// A person's note on a cell ("series 2 is the real start", "two 70-min series"), written into its spike file.
// One note per cell, the same wherever it is typed: on the cells page or beside the cell on the join and save page.
// A cell is known by its recording and its first series, which do not change when a saved cell is taken up again
// under its saved name.

import type { CellPlan } from "../core/collect.ts";

export type Notes = Record<string, string>;

export const noteKey = (c: Pick<CellPlan, "stem" | "units">) => `${c.stem}:${c.units[0]?.series.index ?? ""}`;

export function CellNote(props: { cell: Pick<CellPlan, "stem" | "units" | "name">; notes: Notes; onNote: (key: string, text: string) => void }) {
  const key = noteKey(props.cell);
  return (
    <label className="cell-note">
      <span>Note on {props.cell.name}</span>
      <input type="text" value={props.notes[key] ?? ""} onChange={(e) => props.onNote(key, e.target.value)}
        aria-label={`Note on ${props.cell.name}`} placeholder="anything a later reader should know; saved in the cell's spike file"
        title="Saved in the cell's spike file as its note. A note changed after a save is written as the next revision." />
    </label>
  );
}

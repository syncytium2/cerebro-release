# ADR 2026-11-13-2cb2: The cell list marks priority cells and does not say why

Status: Accepted, 2026-11-13

## Context

The work is for particular recordings (`docs/PRIORITIES.md`), and the cell list showed every cell alike. Tony,
2026-11-13: "also need to flag priority slices, senk-ttx and di-male apv+cnqx then +gz", then: "flag in the cell
page only. user should not know what group/treat when reviewing. so just flag as priority not why".

## Decision

- A cell or recording that belongs to a project marked "focus" is marked "priority" in the cell list, and the
  list can be cut down to those. The mark is on the cells page only.
- The app is given the names alone: `docs/pairing/priority.txt`, written by `scripts/pairing-tables.ts`
  (`src/app/priorityList.ts`). No project, group or treatment is built into the app, shown, or put in hover text.

## Consequences

- A person reviewing cannot learn a cell's group or treatment from the app. Which project a cell is in is in
  `docs/pairing/`, not in the app.
- The mark is by recording name, so a recording that holds a priority cell and another cell is marked as a whole.
- The list changes only when `scripts/pairing-tables.ts` is run again and the app rebuilt.
- Checked on 2026-11-13: the built app holds none of the words senktide, APV, OVX or MALE; `20261026a` is marked
  and `20220126a` is not.

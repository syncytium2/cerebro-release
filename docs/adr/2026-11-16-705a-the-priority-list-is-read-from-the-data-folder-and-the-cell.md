# ADR 2026-11-16-705a: The priority list is read from the data folder, and the cell list reminds when the tables are out of date

Status: Accepted, 2026-11-16. Tony was offered two things: one command that remakes the tables, and the priority
list read from the data folder. His answer: "2 for sure, but i think 1 should be a reminder for the human to do
this interactively with you as a conscious step. the problem is the reminder, not the task. automating it doesn't
solve the problem".

## Context

The pairing tables (`docs/pairing/master.tsv`, `focus.tsv`) and the priority list (`priority.txt`) were made on
2026-11-12. They went out of date with the next cell saved, and nobody noticed until interface2 asked. The
priority list was built into the app, so changing it needed a rebuild. A computer running a packaged copy would keep
the list it was built with.

## Decision

- **The priority list lives in the data folder** as `tables/priority.r<N>.txt`; the app reads the newest. Each
  update writes the next N, and none is replaced. The app only reads `tables/`, never writes it. Without such a file,
  the copy built into the app (`docs/pairing/priority.txt`) is used, and the cell list says which.
- **The list is dated.** Its header says when the tables were made and by which version of
  `scripts/pairing-tables.ts`. It holds names only, never why a cell is a priority.
- **The reminder is in the cell list,** where Tony looks. It says when the tables were made and how many cells'
  current spike files were saved since, with the first few named. When some were, it is marked and says to update
  the tables with Claude.
- **Updating stays a deliberate step,** taken with Claude, following the checklist in `docs/pairing/README.md`:
  claim, inputs, recordings, pairing, spike files (shown before written), tables, then commit and tell interface2.
  No command does it unattended. `pairing-tables.ts --data DATA_DIR` writes the dated list into the folder as one
  step of the checklist.

## Consequences

- "Saved since" counts cells whose current spike file's `provenance.created` is later than the list's date. A
  recording added to `lp/` with nothing saved yet is not counted; the checklist's step 3 finds those.
- Until the first update with Claude, the cell list says the built-in list does not say when it was made.
- `scripts/priority-check.mjs` drives the reminder in Chrome.

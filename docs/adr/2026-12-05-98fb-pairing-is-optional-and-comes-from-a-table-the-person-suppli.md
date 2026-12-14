# ADR 2026-12-05-98fb: Pairing is optional and comes from a table the person supplies

Status: Accepted, 2026-12-05

Tony decided what follows under "Decision" in his words below. The table's columns, the tolerances and where the table
is looked for are this session's choices; supersede them if they are wrong.

## Context

Cerebro is to be a public tool (ADR fd7b). Pairing a PatchMaster series with an imaging recording is the
lab's own step: the table is made by `scripts/pair-imaging.ts` from interface2's exports and was built into the app.

Tony, 2026-12-05: "I suggest we make the pairing optional. If the user needs pairing they provide a table of file
names for matching and start times. If none is provided, the user can select what series belong to what cell and which
to ignore". The same day: "I believe we are done with the current detection tasks", which is why the lab's path could
be changed now.

## Decision

Pairing is optional. The app takes its pairing table, in this order, from a file the person chooses on the cells page
(for that visit), from the data folder's `tables/pairing.r<N>.tsv` (the highest N), or, in the lab's build only, from
the table built in. With none, nothing is paired and no page speaks of pairing: the person ticks the series of each
cell, leaves out the others, and says which series is t = 0, as the cells page already allowed.

Two kinds of table are read (`src/core/pairing.ts`):

- **A start table**, for anyone: tab- or comma-separated, columns `name` (or `file`) and `start`
  (`YYYY-MM-DD HH:MM:SS`, the acquisition computer's local time), and optionally `recording` (the `.dat` a row belongs
  to). When a recording is opened, each row is paired with the series that started within 6 s of it, unless a second
  series started within 30 s, in which case it is not paired and the page says why. A paired series is proposed as
  t = 0; the person still confirms it.
- **The lab's settled table**, which names the series already and is used as it is. `scripts/pairing-tables.ts --data`
  now publishes it into the data folder as `tables/pairing.r<N>.tsv` at each tables update.

A spike file saved with either carries the pairing in `timeZero.imaging` as before, naming the table it came from.

## Consequences

- The lab's app is unchanged until a `tables/pairing.r<N>.tsv` is in its data folder. After the next tables update it
  reads the pairing from the folder, and an update no longer needs a rebuild on each computer. The built-in table can
  then be removed, which leaves one build for everyone; that is not done here.
- A start table is paired by clock alone. It has none of what the lab's pairing adds: the experiment-file delay, the
  pairings decided by hand, the superseded cells.
- The spike file's field is still named `timeZero.imaging`, whatever the other recording is.
- The cell list shows a slice column only for a settled table. A start table's rows appear when the recording is
  opened, not in the list.
- Not driven in a browser: a pairing table read from the data folder (the order of the three sources is tested in
  `src/app/pairingTable.test.ts`), and a file saved with a start table (the pairing a file gets from one is tested in
  `src/core/pairing.test.ts`).

## Enforced by

`src/core/pairing.test.ts`, `src/core/library.test.ts`, `src/app/pairingTable.test.ts`, and
`node scripts/pairing-optional-check.mjs RECORDING.dat OUTDIR SERIES "START"`, which drives it in Chrome. On 2026-12-05,
on the public build and `20200724a`: no table and no mention of imaging; `video_A` at 00:15:16 paired with series 8
and proposed as t = 0; a row a minute late refused with the reason; the save page saying the times are on its clock.
The lab's build showed its built-in table, 108 settled pairings.

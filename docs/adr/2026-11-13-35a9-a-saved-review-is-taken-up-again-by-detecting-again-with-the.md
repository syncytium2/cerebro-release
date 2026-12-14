# ADR 2026-11-13-35a9: A saved review is taken up again by detecting again with the saved settings

Status: Accepted, 2026-11-13

## Context

A saved cell opened blank: a cell reviewed in part (`20261026a`, `20261027a` on 2026-11-12) could only be finished
by doing all of it again. The spike file holds the events that stood, the settings, and how many events were
turned down and added, but not which were turned down, and not which series were confirmed.

Tony, 2026-11-13, asked for the problem to be solved, with nothing under review at the time.

## Decision

- **"Continue review"** on a cell in the cell list opens its recording with the series and t = 0 the saved file
  has, detects each series again with the file's settings, and puts the review back: a detected event the file
  lacks is turned down; a saved time detection does not give is measured again as an added event
  (`src/core/reload.ts`). It is offered for files the app saved that name the settings of every series.
- **The file's counts of rejected and added events are the check.** Where the rebuilt review does not give them,
  the page says so in the flag colour and says to look before saving.
- **Pressing "Continue review" is the person's press to detect** (ADR 973e): the settings are the file's, and
  they are shown.
- **Each series in a spike file now says whether it was confirmed** (`series[].confirmed`, optional, written from
  2026-11-13). A file without it is read as: every series confirmed if the cell was reviewed, none if not.
- **Saving a restored cell with nothing changed writes nothing**, also against a file from before the mark.

## Consequences

- It rests on the detector giving the same events for the same settings (ADR f90a).
- Checked on 2026-11-13: the ten cells saved by the app with one set of settings rebuild to the file's counts and
  to the same times to the bit, the six added events of `20260925b` among them (`scripts/reload-check.ts`); in
  Chrome on `20261026a` and `20260925b` (`scripts/resume-check.mjs`).
- Not offered for: a cell whose list was merged from several runs (`20220126a` r2: no one set of settings made
  it); a recording split into several cells is refused if it does not come out as the cell saved; cells from
  Igor experiments (their files name no settings). The survey of 2026-11-13
  (`docs/handoffs/2026-11-13-igor-settings-survey-results.md`) found the settings an experiment stores cannot be
  trusted per series, so Igor cells are a separate decision.
- An added event that cannot be measured again at its saved time is placed there with only what is needed to
  draw it, and the page says how many. None of the ten cells needed this.
- The reviewer's name on the page is the browser's remembered one, not the file's.

## Amendments

- 2026-11-13: **A file that does not name the settings of every series is taken up as a list.** Tony, asked whether cells from Igor experiments should join: "yes. i cannot re-review every recording from scratch". For such a file (times from an Igor experiment, or a list merged from several runs) nothing is detected: each series' saved events are put back as they are, as a list from one run (`runs.ts` `eventAtTime`), every one standing and no series confirmed. Events deleted in Igor are not shown, because nothing says what they were. The survey of stored settings (`docs/handoffs/2026-11-13-v2-igor-settings-survey-results.md`) is why the settings are not used: an experiment's stored settings are not the ones every series ran with. Checked in Chrome on `20240827a` and `20240813b`: saved again, the times are the file's to the bit and the imaging pairing is kept. A file that does not say which series it joined is still not offered.

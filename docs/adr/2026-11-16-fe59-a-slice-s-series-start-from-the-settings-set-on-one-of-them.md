# ADR 2026-11-16-fe59: A slice's series start from the settings set on one of them, and a confirmed series' settings are locked

Status: Accepted, 2026-11-16. Tony: "the workflow is to use a series to set settings, might be the 2nd or 3rd of a
slice. default to use those settings for all series for that slice, but modifiable for each series if needed. on
review, 'lock' the settings so user knows they are changing for that series relative to others." He took the two
proposed answers below ("go").

## Context

The detection page had one settings box for the whole page. A series was detected with whatever the box held. Moving
to another series left the box as it was, so the next series started from the last values typed, by accident rather
than by rule. After "Continue review" the box held the first series' settings for every series, so detecting another
series again could silently use the wrong ones. Nothing showed which series had settings different from the rest, and
nothing kept a confirmed series' settings from being changed by mistake.

## Decision

- **Slice settings.** Each cell (a slice's recording, or one cell of it) has one set of settings, recorded with the
  series it was set on. A person tunes on any series and presses "Use for every series of <cell>". Until they do,
  the first series detected sets them, so no series is detected without settings that apply to it.
- **The box follows the series in view.** It shows what applies to that series: a confirmed series' own detection
  settings, else the series' own settings, else the slice's. A series with none yet leaves the box as it is.
- **Settings of a series' own.** "Use for series N only" keeps the values typed for the series in view. Detecting
  it with values other than the slice's does the same. "Back to the slice settings" undoes it. A banner above the box
  says whose settings these are, and what a change in the box would do. The series table marks "own settings", and
  "earlier slice settings" where the slice's were changed after the series was detected.
- **Detect every series** detects each series that is not locked with what applies to it. It waits while the box
  holds a change not yet placed (for the slice or for the series).
- **Lock on confirm.** A confirmed series' settings are locked: the box shows them and cannot be edited, and the
  series cannot be detected again, until a person presses "Unlock series N". Unlocked, the banner says the change is
  for that series only, apart from the slice's other series. Confirming locks it again.
- **Changing the slice after confirming** (choice 1): confirmed series stay locked on what they were detected with,
  marked "earlier slice settings" if those differ. A person decides whether to unlock and detect them again.
- **When to lock** (choice 2): at confirmation, not at detection, since before then a person is still tuning.
- **In the file.** `detection.slice` holds the slice's settings and the cell and series they were set on. Each
  series' `record.basis` is "slice" or "own", and `record.matchesSlice` says whether its settings are the slice's as
  saved. The existing `detection` block is unchanged. "Continue review" puts the slice settings and each series' own
  back (core/sliceSettings.ts `sliceFromFile`). An older file is read as best it can be: settings common to the file
  are the slice's; otherwise the first series' are, and a series that differs had its own.

## Consequences

- The detector is not changed; only which settings each series is given, and the record of it.
- `scripts/slice-settings-check.mjs` drives the workflow in Chrome (24 checks). `scripts/series-settings-check.mjs`
  now unlocks a confirmed series before detecting it again.
- A cell's slice settings exist only on the page until saved: like the review, they are lost if the browser closes
  first.

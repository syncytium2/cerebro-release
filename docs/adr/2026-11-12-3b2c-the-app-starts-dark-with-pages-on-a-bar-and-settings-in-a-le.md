# ADR 2026-11-12-3b2c: The app starts dark, with pages on a bar and settings in a left column

Status: Accepted, 2026-11-12

## Context

Tony reviewed six cells in the app on 2026-11-12 and stopped on the interface, not the detection. His words: "needs
dark mode, really bright"; "dark mode is a priority my eyes are bleeding"; "navigation should not require
scrolling"; "vertically collapse to min info things that are done. many of the things that take two are three rows
could take one"; "detection panel takes a whole page. probably should be a left column collapsible list"; "tons of
white space"; "there's no way back to first screen from smart conc page to start next cell"; "no way to advance
series in 5x5". He pointed at HHhero, gaba_excites and colonel_kernel for how his other apps look: a near-black
page with cards one step lighter, a one-row bar, one fixed column of controls beside the plots, one setting per row
(name, number, unit), and folded sections that keep a one-line summary.

## Decision

- **Dark is where the app starts.** `src/app/theme.ts` keeps the choice in the browser; the button at the right of
  the bar switches to light. The palette is CSS variables (`src/app/styles.css`), HHhero's dark values, and every
  canvas reads its colours from them and draws again when the theme changes. No colour is written into a canvas
  call as a hex value.
- **The pages are on a bar that stays at the top**: 1 Cells, 2 Detect and review, 3 Join and save. Every page stays
  mounted, so going to another and back loses nothing. A new cell is started from the bar or from "Next cell" after
  saving.
- **Detection has a left column** (292 px, hidden with the Settings button): the series list, the settings one per
  row, saving settings, and the runs to compare, each a section that folds to its title and a summary
  (`src/app/Fold.tsx`). The displays and the review grid take the rest.
- **The series is changed without scrolling**: "◀ series / series ▶" above the displays, and "Confirm, next series"
  on the review line, which after the last series goes on to join and save.
- **One line where there were several.** Explanations moved into the hover text of the control they explain. The
  cells page is one line once a cell is open; label, gap limit and "Go to detection" share the recording's line.

## Consequences

- A setting's unit is replaced by "was N" when it is changed, and long units are cut short; the full text is in the
  hover text.
- Hover text is not reachable by touch. The app is used at a desk; if that changes, the explanations need a place.
- `scripts/layout-check.mjs` drives the pages and saves a picture of each. `controls-check.mjs` was run on the new
  layout; `browser-check.mjs`, `library-check.mjs` and `runs-check.mjs` had their selectors renamed but were not run
  again on 2026-11-12.
- A series with no detected events shows a line to confirm it, not an empty grid.

## Amendments

- 2026-11-12: **The displays and the 5x5 share the window.** The two displays take what the grid and the lines of controls leave
  (`GRID_AND_CONTROLS_PX` in `src/app/Detection.tsx`), so in a window about 1000 px tall both are in view with no
  scrolling; the grid's rows keep their height (Tony: the room is to be found in rows of text). The review line and
  the counts went into the grid's first line; what is in view and the amplitude-against-derivative plot went to the
  column.
- 2026-11-12: **The displays follow the first event of the grid's page** as pages are turned.
- 2026-11-12: **A missed event can be added from the grid:** one click marks the time, a second click on the mark adds it;
  clicking elsewhere moves the mark, Esc cancels. The raw trace still adds on one click.
- 2026-11-12: **The time axis** has ticks at steps a person counts in, in seconds under a one-minute step and minutes from
  there (`src/core/timeAxis.ts`).
- 2026-11-12: **t = 0 is proposed at the series the imaging started with** when the pairing table knows it, with the series
  before it marked "appears dead". It still takes a click to confirm.
- 2026-11-12: **"Next cell"** opens the cell list again, clears the recording that was finished, and marks it "saved just now".
- 2026-11-12: **A fault of the first version, found by timing:** the detection page told the app its results in an effect that
  answered to the app's function, which is new on every drawing, so the two told each other without end and the
  displays were drawn again each time. At whole-series zoom that was about 0.4 s a turn. The function is now held
  in a ref, and a display keeps its columns until the trace or the view changes. `scripts/timing-check.mjs`
  measures it: on `20261020b`, showing the whole series went from 2.0 s of stalls to 0.2 s and the join page from
  10 s to 1 s.
- 2026-11-13: **A strip along the top of each cell of the grid shows that event in the displays and changes nothing**, and the event the displays were last sent to blinks: its cell is outlined and a line stands at its time in both displays (Tony: "there should be a safe spot in the 5x5 to tap to advance the traces to the time of the event. and a blinking indicator so it is unambiguous which event is being reviewed"). The rest of the cell acts as before. The blink is off where the system asks for reduced motion; the outline and the line stay.
- 2026-11-13: **The displays and the grid point at each other.** A click on an event marked in either display turns the grid to its page and marks it (not while "Add a missed event" is on, when a click on the upper display adds). The mark is gentler than first built, and the outline in the grid and the lines in the two displays pulse from one clock (Tony: "the highlight is a little to strong and asynchronous").
- 2026-11-13: **An event turned down is a cross in the displays, not a dot**, so a dot always means an event that stands (Tony: "it is confusing to see peak indicators on rejected events"). While the settings typed are the ones the series was run with, the marks are the run's; otherwise the dots are the quick look at the view.
- 2026-11-13: **The two displays share one time axis**, under the lower one.
- 2026-11-13: **Each display can show its other version** ("Displays" in the column): the trace smoothed as the peak test reads it, the derivative of the trace as recorded, or the smoothed one in front with the other dimmer behind. Drawn for views of 60 s or less. Detection is not changed by it.
- 2026-11-13: **A crossing that was turned away says why** when the pointer is on its tick, with what was measured where the peak or the area test decided it. The numbers are the detector's own measurement (`featuresAt`) on the stretch in view.
- 2026-11-13: **A viewer column on the right** shows the standing events of the series in view as cumulative distributions of amplitude, width and interval, with their average at the bottom (Tony: "a viewer column on the right. top amplitude prob dist, width prob dist, interval prob dist, and bottom average"). It hides with "Viewer" in the tools row. The average is not checked against Igor (`docs/parity.md`) and the panel says so.
- 2026-11-13: **The event under review is marked in the displays by a diamond on the top edge**, in place of a line down the trace (Tony: the line "drives the mind to see a peak").
- 2026-11-13: **Events lost against the run before are marked only while stepping by "lost"**: always on, they read as events the grid was failing to show.

# ADR 2026-12-13-42bc: The public site opens on an optional intro page with a click-through tour made from simulated data

Status: Accepted, 2026-12-13

Tony asked for the page and named what it leads with. How it is made optional, and that the lab's build does not open
on it, are this record's proposals; amend or supersede them if they are wrong.

## Context

Tony, 2026-12-13: "the website should open with an optional intro page, leading with a click thru tour of ap
properties, 5x5 detection review, and the other avaialbe tools".

The public site (ADR f828) opened on the loose-patch page: a dark page with a folder to choose, and nothing that says
what cerebro does or that it has a second part for current clamp. ADR 37ed set the aim for a newcomer and built the
shared header and Methods & validation; its part 3 (a first visit on simulated data, analysed) and part 4 (a guide in
the left column) are not built. This intro is neither: it is a page of pictures and words in front of the app.

A picture of a tool needs data in it. The lab's recordings are not for a public page (`data/oracle/` is never
committed; ADR fd7b keeps even the lab's recording names out of the public build), and Tony's answer for a worked
example was "use simulated data" (ADR 37ed).

## Decision

- **A first visit to the public site opens on the intro.** `/` shows it in place of the loose-patch page when the
  build is the public one and this browser has not left the intro before. It says what cerebro is in one paragraph,
  then the tour. It is one more page of the site, `/tour.html`, reached at any time by **Tour** in the header.
- **Optional means three things.** "Skip the tour: open cerebro" is the first button on it. Leaving it by any of its
  buttons is remembered in the browser (`localStorage`, `cerebro-intro`), so it does not open by itself again. And
  the lab's build never opens on it: daily work starts where it did. `/?intro` shows it in any build.
- **The tour is clicked through, one tool per step,** in the order Tony gave: AP properties (the table), one AP at a
  time (the inspector), the 5 × 5 review, then the other tools: join and save, calcium beside the events, Methods &
  validation. Each step is a picture of the tool, what it is in a newcomer's words, Back and Next, and a button that
  opens that tool. The arrow keys move through it, and the row of steps jumps to any one.
- **Every picture is of simulated data, made by a script, and says so.** `scripts/tour-shots.mjs` drives the built app
  in Chrome and writes `public/tour/*.png`: the loose-patch pictures from a simulated recording
  (`scripts/simulated-lp.ts`), the current-clamp ones from the model cells of `scripts/synthetic-cc.ts`, the calcium
  from `src/core/klabSynthetic.ts`. Under each picture the page says "Simulated data" and what it is. No recording
  of anyone's is in the repository or on the site for this.
- **The simulated loose-patch recording is a real PatchMaster bundle** (`src/core/simulatedLp.ts`): noise with action
  currents put in at times it returns, written as `.dat` with a pulsed tree and a stimulus tree, so it is read by the
  same reader as a person's file. The same seed gives the same bytes. A test detects it with the saved 20 kHz
  settings and finds every event where it was put. It is the building block ADR 37ed's part 3 asked for.
- **The words are kept true to the pages by hand.** `src/app/tour/steps.ts` holds them; a test checks that every step
  has its picture and names no recording. When a page the tour shows changes, the pictures are made again and the
  words read against them.

## Consequences

- The site check and the deploy know the page: the deploy's gates cover `tour.html`, and `scripts/site-check.mjs`
  checks that a first visit opens on the intro, that skipping it shows the app in place, and that it does not come
  back. `scripts/tour-check.mjs` steps through the tour and saves a picture of each step.
- The pictures go stale when a page changes and nothing fails when they do. They carry the version line of the build
  they were made from, in the picture's own header, so their age can be read off them.
- The pictures are dark, whichever theme the visitor has chosen.
- The header gained one word, "Tour". It still fits one line above the review grid at 1440 wide (ADR 3b2c), checked
  with `scripts/layout-check.mjs` on a committed build.
- The model current-clamp cells are crude (Gaussian action potentials on an RC membrane) and one is flagged red for
  peaks too tall to be real. The tour says so under the picture. A simulated current-clamp recording as `.dat`, with
  better action potentials, would make a better first picture; not built.
- The intro is not ADR 37ed's part 3 or part 4: the app still opens empty behind it, and the left column still has no
  guide. When part 3 is built, the tour's "Open" buttons should land on the simulated recording, analysed.
- Not live until the next deploy, which is Tony's go-ahead (ADR f828).

## Amendments

- 2026-12-13 (Tony, the same day, on seeing it live). Three changes. **The picture leads and fills the window**: the
  title and the paragraph above it are gone (the header already says what cerebro is and that nothing is uploaded), the
  steps are a narrow column to the left of the picture and the words for the step a column to its right, and the
  picture is as large as the window shows whole. The pictures are made at twice the detail (2880 by 1800) so they stay
  sharp on a large monitor. **The current-clamp pictures are of conductance-based model neurons**, not the RC cells
  with drawn-in spikes, which Tony found embarrassing as a first picture: `src/core/simulatedCc.ts`, the regular-spiking pyramidal cell
  and fast-spiking interneuron of Pospischil et al. 2008, ported from gaba_excites and held to its numbers.
  `scripts/synthetic-cc.ts` stays for the checks that need exact passive answers.
- 2026-12-13 (Tony: "keep the models for users without data. build the toggle to use simulated data"). Both pages have
  a **Use simulated data** switch beside where a recording is opened. On, the simulated cells are made in the page
  (`src/app/simulatedData.ts`) and handed to the page as files, so they go through the same reader a person's file
  does; the page says "Simulated data" while it is on; off, they are taken away. Settings, t = 0 and detection stay a
  person's choices (ADR 973e). Nothing opens by itself: this is the switch, not ADR 37ed's part 3 (a first visit that
  opens on simulated data, already analysed), which can now be built on it.
- 2026-12-13 (Tony, on the live page: "the tour is just images? if so this should be made clear i spent a minute
  trying to use it"). The tour opens with a note in the middle of the picture, "These are screen grabs", with one
  line on what they show and how to step or skip; every picture carries a badge, "Screen grab · not the live tool";
  Skip the tour and Next flash while the note is up; a click on a picture brings the note back and no longer opens
  the picture file.
- 2026-12-14 (Tony: "I wonder if a live tour makes more sense. We used that in hhhero and gaba"; then "Work with 065
  to get this done"). **The tour is live.** The pictures, the intro page that held them and `scripts/tour-shots.mjs`
  are gone. The tour is a card in a corner of the Events and APs pages, over cerebro itself (`src/app/tour/`:
  `live.ts` the parts, `drive.ts` the pressing, `LiveTour.tsx` the card), in the pattern of gaba_excites' guided tour:
  one part at a time, a short text, a **Try this** that says which controls it will press, and what to look for.
  It presses the page's own controls on the simulated data (the switch, t = 0, Go to detection, Detect every series,
  an event in the grid, Join and save; on the APs page the switch, a named preset, Analyse all records, the inspector
  tab), each outlined as it is pressed. So nothing is chosen behind the page's back (ADR 973e): every choice is named
  before it is made, and the page shows it afterwards. A part chosen out of order first does the earlier parts the
  page lacks. The card folds to one button, moves to the other corner, and keeps its place from one page to the
  other. It opens on a first visit to the public site and at `/?tour` in any build; `/tour.html` leads there; closing
  it is remembered as before. This stands in for ADR 37ed's part 3. The header and the app's handling of simulated
  data (no "not saved" question on it, switching it off clears every page) are the 065 session's, built alongside.
  `scripts/tour-check.mjs` runs every part in Chrome.
- 2026-12-14 (Tony, on the live tour as first deployed: "cerebro opens for the first time on a big black space. 'try
  this' opens a boring file selector screen. the tour should open directly to the 5x5 with simulated data. the tour
  nav should have detection, aps, and vgic tabs"). **The tour opens on results, and has a tab for each kind of
  analysis.** The card's tabs are Detection, APs and VGIC. Opening a tab sets its page up at once on simulated data:
  Detection opens the simulated recording, chooses the first series as t = 0, detects every series with the preset
  the page shows, and lands on the 5 by 5 review; APs opens the two model neurons, chooses the preset "Lab, other
  cells (2 V/s)" and analyses. So a first visit to the public site, and `/?tour`, never show an empty page. This is
  ADR 37ed's part 3, and its one departure from ADR 973e, on simulated data only and only while the tour is open:
  the setup makes a person's choices for them, through the page's own controls, and the card says each one ("what
  the tour pressed to get here"). With the tour closed nothing opens or is detected by itself, as before. Within a
  tab the parts work as they did ("Try this" says what it will press). VGIC has no page: the voltage-clamp kinetics
  are ported and checked (`src/core/kinetics.ts`, parity.md) and the tab says so, with nothing to try.
- 2026-12-14 (Tony, on the tour that opens on results: "can we pause the view until it's ready? there's a bunch of
  jerky transitions before the page is stable. Please add a few outliers so the peak-width plot shows the weirdos").
  **The window is covered while a tab's page is set up**: one calm screen ("Opening Detection on simulated data…"),
  then the finished page, once it has stopped changing. **The simulated loose-patch recording has a few odd events**
  in each series (`src/core/simulatedLp.ts`, `ODD_EVENTS`: large, wide, small and wide; about one in 25, named in the
  truth it returns), so amplitude against width shows a cloud and the events that stand apart from it. Every other
  event is as it was.  For them to be seen, **amplitude against width keeps every event inside its axes** (`src/app/Viewer.tsx`): it had
  ended its axes a little past the 97th percentile, as the distributions do, which put exactly the odd events off
  the panel. This holds for a person's own recordings too; a box still zooms in on the cloud. The distributions are
  unchanged and still say how many values lie beyond their axis.
- 2026-12-14 (Tony, on the odd events: "the outlier artifact looks just like a real event just bigger. give it a
  different shape"). **The odd events are artifacts, each of a shape of its own**, and no longer events scaled or
  widened (`ODD_EVENTS` is gone; `ARTIFACTS` in `src/core/simulatedLp.ts`): a slow one-phase bump, a step in the
  baseline that creeps back, a deflection that goes outward first, a few ms of ringing, and a two-sample glitch.
  About one for every 20 events, at least one of each kind in a series, each in a quiet stretch. They are not in the
  truth's list of events: the truth names them apart, with their kind. Detection with lp3 finds every one, which is
  the point: they are in the review grid for a person to turn down, and far from the cloud in amplitude against
  width (0.07 ms for the glitch, 1 to 3 ms for the bump and the step, against 0.37 ms). The shapes are the general
  kinds of artifact in a loose-patch recording, drawn by hand; they were not fitted to the lab's turned-down events,
  which were not to hand on the computer this was written on. No recorded waveform is in the code.
- 2026-12-14, later the same day. **The artifacts are fitted to the lab's turned-down events**, which the 065 session
  looked at for this (367 of them in four reviewed cells, described in words; no recorded waveform is in the code).
  They are mostly one-sample glitches, needles on the trace: about an event's size, or 2 to 8 times it, sometimes two
  samples, sometimes after a smaller upward point, sometimes upward, sometimes two or three a few ms apart. The
  simulated recording has every one of those in each series, and they are most of its artifacts. The four general
  kinds of the entry above (slow bump, step, outward first, ringing) stay, two in each series, though those four
  cells showed none. The page measures a one-sample glitch at about half its size and 0.15 ms wide, so the smaller
  ones and the upward ones are not detected: they are on the trace only, as in a real recording.
  **In the second series the events get smaller and wider** (Tony: "update the simulated data so that the second
  series the events get smaller and wider over time"): in a straight line from the series' start to its end, to 0.6
  of their size and 1.8 times their duration (`DRIFT`). With the page's preset (lp3, peak threshold 50 pA) the last
  of them fall under the threshold: 73 of the 84 put in are found.
- 2026-12-14 (Tony: "have the interval change too. lower freq"). In the second series the firing slows as well:
  every interval, within a burst and between bursts, is stretched in a straight line from 1 at the series' start to
  3 times at its end (`DRIFT.interval`). The series holds fewer events for it: 43 where there were 84, of which
  lp3 finds 36 (the entry above gave 73 of 84, before this).

# ADR 2026-12-08-37ed: A newcomer with a folder of .dat files gets a working page in the house style of Tony's other sites

Status: Proposed, 2026-12-08

Tony set the aim and answered two questions (below). The five parts of the decision are proposed from a review of his
other sites; if a part is wrong, amend or supersede it.

## Context

Tony, 2026-12-08: "first step is the gui. right now it is max efficiency for our tasks. check gaba-excites, hhhero, and
nopeak and advise on an estate consistent gui for a new user with a data folder of .dat files".

The app is built for the lab's daily detection (ADR 3b2c: dark, a page bar, a left column, one line where there were
several). The public build (ADR fd7b) leaves the lab's tables out, and pairing is optional (ADR 98fb), but the pages
are otherwise the lab's. The three sites were looked at live on 2026-12-08 (gaba_excites v0.2.16, HHhero v0.1.15,
no_peak v0.3.0), and cerebro v243 as deployed:

| | gaba_excites | HHhero | no_peak | cerebro v243 |
|---|---|---|---|---|
| Header: name, one line on what it is, "nothing leaves your machine", version, link back to tonydefazio.com | yes | name and tonydefazio.com | yes | name, the privacy line, version, License; no line on what it is, no link back |
| What a first visit shows | the model running | a stimulus to step through | a bundled record, analysed at the settings its paper states | a dark page with "Choose the data folder..." |
| Help for a newcomer | a guided tour in the left column, each step "Try this" and "Look for" | Why and Tour | "What can I load?", "how to prepare a file", About | hover text only (ADR 3b2c) |
| A methods page | Methods & models, Sources | the Why panel | /methods, About & references | none in public (`docs/parity.md` is in the repository) |
| Controls in one column beside the plots | yes | yes | yes | yes |

What stops a newcomer with a folder of `.dat` files, found the same day:

1. The data folder finds recordings only under `lp/` (`src/core/library.ts`, `LIBRARY_DIRS`). A folder of `.dat` files
   lists no cells and says nothing.
2. Loose patch (`/`) and current clamp (`/cc.html`) are two pages with no link between them, and the current-clamp
   page reads NWB and exports, not `.dat`: it needs the stimulus tree, which `src/core/heka.ts` does not read yet.
3. The words are the lab's: "Cells", "label: LP 60min", "t = 0 triggered with the imaging", "Runs to compare" (which
   needs the lab's Igor experiments), `lp3` described only as "the app's own start".
4. A file that will not read shows the browser's own message ("...permission problems that have occurred after a
   reference to a file was acquired"), seen on 2026-12-08 in an automated browser on `20260121a.dat`.
5. Only Chrome and Edge can keep a folder; the page says so after a person tries.

Tony's answers, 2026-12-08:

- The worked example a first visit opens on: "use simulated data".
- Current clamp from `.dat` is in scope: "the stimulus tree is not a large job. it's well-speced. i did it by hand
  without the spec in 2002 by hacking the binary".

## Decision

What the lab's pages do stays as it is: dark first, the page bar, the left column, the density (ADR 3b2c), and no
detection until a person presses detect with the settings shown (ADR 973e). What changes is what a newcomer meets.

1. **Any folder of `.dat` files is a data folder.** Recordings are found at any depth. Each is listed with what it
   holds (series, labels, length, rate, and clamp mode once the stimulus tree is read). What cerebro writes goes into
   a `cerebro/` folder beside the recordings; no `.dat` is ever written. The lab's layout (`lp/`, `runs/`, `spikes/`,
   `presets/`, `tables/`) is read as before, so the lab's daily work does not change.
2. **One header on both pages, in the house style:** the name and one line on what it is, the privacy line, the
   version, ← tonydefazio.com, a switch between **Events (loose patch)** and **APs (current clamp)**, and **Methods &
   validation**: a public page drawn from `docs/parity.md`, saying what agrees with Igor and what has not been
   checked.
3. **A first visit opens on simulated data,** analysed and ready to review, as no_peak opens on its bundled record:
   simulated recordings with known event times and known APs, made by a script in the repository and labelled as
   simulated wherever they are shown. "Use your own folder" sits beside it. The model cells of
   `scripts/synthetic-cc.ts` are the start for the APs side.
4. **A guide in the left column,** as gaba_excites has: open, choose the series, detect, review 25 at a time, join,
   save, each with "Try this" and "Look for". Folded, it is one line, and it stays folded once folded.
5. **A newcomer's words.** "Recordings", not "Cells"; a preset named by what it is for (`lp3`: loose patch, tuned at
   20 kHz); "Runs to compare" shown only when the folder holds runs, as pairing is shown only when a table is given. A
   file that will not read is named, with what to do, in place of the browser's message.

**The stimulus tree is read** (`.pgf` in the bundle: stimulation > channel > segment), so that the current-clamp page
can open `.dat` and the recording list can say what each series is. It is checked against PatchMaster's own file
format description and against stimuli whose values are known from the recordings themselves.

## Consequences

- Parts 1 and 5 change pages the lab uses every day, so they are built in a side worktree and checked with
  `scripts/library-check.mjs`, `scripts/layout-check.mjs` and `scripts/next-cell-check.mjs` on the lab's folder
  before they land.
- The simulated recordings are written as `.dat`, so the example goes through the same reader a person's file does.
  `src/core/hekaRecover.ts` already writes bundles.
- The hover text of ADR 3b2c stays; the guide is added beside it, not in its place.
- `docs/MILESTONES.md`: the Collector's stimulus tree becomes work in hand.
- Not decided here: the order of the five parts, how the guide is worded, and whether the lab's build shows the guide.

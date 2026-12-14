# ADR 2026-12-05-fd7b: A public build leaves the lab's project tables out, and the lab's build is unchanged

Status: Proposed, 2026-12-05

Tony has decided the aim, not this mechanism. If the mechanism is wrong, supersede it.

## Context

Tony, 2026-12-05: cerebro's tools "should all be public tools with folder defined inputs and outputs. pairing tables is
specific to our project. it can be a hidden feature, but not part of an outsiders standard workflow".

The app's build carries two of the lab's project tables: the imaging pairing table (`src/app/pairingTable.ts`, the
newest `docs/handoffs/*-imaging-pairing.tsv`) and a copy of the priority list (`src/app/priorityList.ts`,
`docs/pairing/priority.txt`). They name the lab's slices, cells and recordings. The lab uses the app every day for
the detection priorities, so a change to how the lab's app finds its tables is a risk to that work.

## Decision

There are two builds of one code base. `npm run build` is the lab's, as before. `npm run build:public` builds into
`dist-public/` with the two table modules replaced by empty ones (`vite.config.ts`, mode `public`), so the pages find
no pairing and no priority cell. Nothing else differs, and no page tests which build it is.

This is the first step, not the end state. Moving the pairing table into the data folder's `tables/`, where the
priority list already is, would make one build serve both and end the rebuild at each tables update. It waits until
the detection priorities are not in daily use of that path.

## Consequences

- A public build can be put on a web address without publishing the lab's tables.
- A priority list in the chosen folder's `tables/` is still read in a public build: that is the person's own file.
- Not done, and seen in the public build driven on `20200724a` (2026-12-05): wording that assumes the lab's work
  ("the folder that holds lp, spikes and runs", "the series that was triggered with the imaging", "no settled imaging
  pairing is known"), the reviewer starting as "td", `lp3` chosen at the start (ADR 973e), the fixed folder layout,
  and the lab's settings files in `presets/`, which a public build still ships. Each needs Tony's word.
- The repository stays private. Only a build is published.

## Enforced by

`scripts/public-build-check.mjs`, run by `npm run build:public`: it looks for every name in the priority list and in
every pairing table in every built file and fails if one is there. On 2026-12-05 it found none of 498 names in the
public build and all 498 in the lab's build. It does not look for wording.

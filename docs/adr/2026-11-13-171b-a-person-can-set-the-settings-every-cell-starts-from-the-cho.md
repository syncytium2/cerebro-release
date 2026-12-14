# ADR 2026-11-13-171b: A person can set the settings every cell starts from; the choice is kept in the data folder and shown

Status: Accepted, 2026-11-13

Tony, 2026-11-13: "need to be able set new default for settings".

## Context

[ADR 973e](2026-11-12-973e-the-app-starts-with-lp3-chosen-and-td-as-the-reviewer-and-th.md) has the detection page
start from `lp3`, fixed in the code. Once settings are tuned and saved (`presets/<name>.json`), every cell still
starts from `lp3` and the tuned ones must be chosen by hand each time; a cell detected without that click gets `lp3`.

## Decision

- On the detection page, "Start every cell from these" makes the chosen settings the start. It is offered only for
  named settings with nothing typed over them: a shipped preset or a settings file in the folder. Values typed over a
  preset must first be saved under a name, so the start is always a file that can be read.
- The choice is written to the data folder as `presets/start.r<N>.json` (the preset, its name, who set it, when, and
  the app's version). The highest N is current. Setting a new start writes the next N; none is replaced, so the
  history of the choice stays in the folder.
- The page says which settings cells start from and which file set them. With no start file, or with no data folder,
  the start is `lp3` as in ADR 973e. A start file naming settings that are no longer there is said on the page, and
  `lp3` is used.

## Consequences

- Narrows ADR 973e: `lp3` is the start until a person chooses another. What ADR aec6 protects still holds: nothing
  is detected until a person presses detect with the settings in front of them, and every result carries its settings.
- The start belongs to the data folder, not the browser, so it is the same on any machine using that folder.
- The command lines are unchanged: they still demand `--preset`.
- Start files are not offered in the settings list (`presetFiles` leaves them out).

## Enforced by

`src/core/library.test.ts` ("the settings every cell starts from").

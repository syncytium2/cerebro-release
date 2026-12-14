# ADR 2026-11-12-973e: The app starts with lp3 chosen and td as the reviewer, and the command lines still demand a preset

Status: Accepted, 2026-11-12

Tony, 2026-11-12: "make the default reviewer td. make the default settings file lp3."

## Context

[ADR 2026-11-11-aec6](2026-11-11-aec6-detection-has-no-default-settings-and-results-carry-the-sett.md) gives
detection no default settings, because a built-in default runs without complaint on the wrong kind of recording.
The app followed it: the detection page chose no preset, and nothing ran until a person picked one. In use that
was a click on every visit for the one person using the app, who starts loose-patch work from `lp3` every time.
The reviewer's name was likewise empty until typed.

## Decision

In the app only:

- The detection page starts with `lp3` chosen. The choice is shown in the preset list and in the settings fields,
  and can be changed there like any other.
- The reviewer's name starts as `td` when no name has been remembered in this browser.

The command lines are unchanged: `scripts/detect.ts` and `scripts/lp.ts` refuse to run without `--preset`.

## Consequences

- This narrows ADR aec6 for the app; it does not replace it. What aec6 protects still holds: nothing is detected
  until a person presses a detect button with the settings in front of them, and every result and spike file
  carries the preset's name and the settings used.
- `lp3` is a loose-patch preset. When the app handles PSCs or current clamp, a starting preset per kind of
  recording will be needed, or the start goes back to none.
- A spike file reviewed by someone else carries `td` unless they change the name. The name is on the page beside
  the confirm button.

## Enforced by

`src/app/Detection.test.tsx`.

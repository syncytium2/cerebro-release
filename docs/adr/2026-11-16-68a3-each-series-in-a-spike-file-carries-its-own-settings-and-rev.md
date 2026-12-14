# ADR 2026-11-16-68a3: Each series in a spike file carries its own settings and review record

Status: Accepted, 2026-11-16 (Tony: "we need a side car or metadata for each series detected so settings can be
reviewed and confirmed if there are issues"; the plan was put to him and he said "go ahead")

## Context

A spike file already held the settings that made it: one block for the whole file when every series was detected
alike, or `preset` and `settings` on each series when they differed. But nothing said, series by series, whether a
person had looked at those settings and found them right, or why a threshold was changed. Only the counts of events
turned down and added were kept, so the events themselves could be recovered only by detecting again (ADR f90a).
That works only while the detector behaves the same, and the detector is frozen while Igor-based data are in use.
Settings tried and dropped during a review left no trace. The recording was named by file name and size only.

## Decision

The record goes in the spike file, not in a separate file beside it, so the two cannot become separated or drift
apart. From 2026-11-16 the app writes, on every series, `record`:

- `preset`, `overrides`, `settings`: what the series' list was made with (settings null for a list merged from runs);
- `detected`: the events in that list before review;
- `rejected_s`, `added_s`: the peak times turned down and added, on the series' own clock;
- `settingsChecked`: `{by, at, note}` when a person ticked "These settings are right for series N", else null;
- `detections`: every whole-series detection run on the series during the review, oldest first.

The file's `source.sha256` is the SHA-256 of the whole recording, worked out in pieces at save time
(`src/core/sha256.ts`).

On the detection page, "Series N: its settings" shows the settings used, what changed, the counts, the runs, the tick
and a note. Detecting the series again, or merging runs into it, takes the tick back: it belongs to the run it was
given on. "Continue review" brings the tick, the note and the runs back. It also compares the review it rebuilds with
the recorded times, as well as the counts. The cell list says how many series have their settings checked.

All fields are new and optional. Readers of earlier files are unaffected, the format version stays 1, and the
file-level `detection` block is written as before.

## Consequences

- `scripts/reload-check.ts` prints each series' settings and check, compares turned-down and added events time by
  time, and says whether the recording given is the one the file was made from.
- Saving a cell taken up from a file written before this date writes a new revision even when nothing else changed,
  because the new file carries the record and the old one does not.
- The hash adds a few seconds to the first save of a large recording (370 MB at most in `lp/`); it is worked out
  once per recording per visit.
- `scripts/series-settings-check.mjs` drives the whole of it in Chrome.

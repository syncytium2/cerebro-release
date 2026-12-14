# ADR 2026-11-13-f90a: The detector is not revised while Igor-based detection data is in use

Status: Deprecated, 2026-12-04

## Context

The detector in `src/core/detect.ts` is a port of the lab's Igor detection, tested against Igor's own output
(`docs/parity.md`). Most of the cells in hand were detected in Igor: on 2026-11-13, 164 of the 176 spike files in
the shared folder came from Igor experiments. Results from the two must stay comparable.

Reopening a saved cell with its review restored is planned to work by detecting again with the saved settings and
comparing with the saved times. That only works if the same settings give the same events later.

Tony, 2026-11-13: "we ported a battle tested detector from Igor. I will be/should be resistant to revisions to how
the detector runs until we are free of the igor based detection data".

## Decision

- How the detector runs is not changed while Igor-based detection data is in use: nothing that could change which
  events come out for given settings, or their times.
- Work around it is not restricted: speed, displays, review, files.
- A proposal to change it is put to Tony as a question, with the reason, and is not built first.

## Consequences

- A review can be rebuilt from a spike file by detecting again (`src/core/reload.ts`); the file's counts of
  rejected and added events are the check that it came out the same.
- A fault found in the port, where it differs from Igor, is still a question for Tony before it is fixed: fixing
  it changes what earlier saves rebuild to. The spike file records the commit that wrote it (`provenance.commit`).
- "Free of the Igor-based data" is not defined here. It is Tony's to say when that is so.

## Amendments

2026-12-04: The condition is met and the freeze is lifted. Tony, 2026-12-04: "We no longer use the igor data except in cases to compare with historical detection. The new cerebro app covers all that igor provided for detection and is the only tool for continued dev". That day the last 9 focus cells still holding Igor-detected lists were detected again in the app and reviewed by Tony (20240813b, 20240814b, 20241122b, 20250912c, 20250926a, 20260115a, 20260226c, 20260303a as 20260303as1, 20260303c). The newest spike file of each of the 77 focus cells (`docs/pairing/focus.tsv`) now comes from cerebro's own detection: none from an Igor experiment, no series holding a saved list. The Igor lists stay only as a record to compare with.

2026-12-04: What still holds after the freeze. A change to how the detector runs is still put to Tony first, with the reason. "Continue review" rebuilds a saved review by detecting again (`src/core/reload.ts`), so a file saved before a change to the detector may rebuild differently; each file records the commit that wrote it (`provenance.commit`), `scripts/reload-check.ts` says whether a rebuild agrees, and a change to the detector says how it treats those files.

2026-12-04: The first change to consider is a remeasure of amplitude and timing. Tony found a spike measured at -20.8 pA (20240813b, 2056.8556 s) because the 2 ms peak search ended before its trough; 2 such kept events in 20240813b r5, 7 in 20240814b r7. Tony: "let's finish the 9, then consider a simple remeasure of amplitude across all detected events to refine event timing and amp".

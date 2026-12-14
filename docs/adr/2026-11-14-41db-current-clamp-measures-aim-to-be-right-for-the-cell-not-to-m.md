# ADR 2026-11-14-41db: Current-clamp measures aim to be right for the cell, not to match Igor

Status: Accepted, 2026-11-14

## Context

cerebro began as a port of the lab's Igor procedures, with Igor's output as the test (AGENTS.md). The current-clamp
page (ADRs 0b3c, c89e, 7770) followed that rule. By 2026-11-14 the 2nd-derivative threshold and every AP measure
agreed with `APpropV2_2` on 368 APs, and the 1st-derivative threshold agreed with the old `ap()` macro on 261. But
the current `ap2way` has no saved run anywhere, and no Igor current-clamp QC routine left stored output in 43 lab
experiments (docs/parity.md).

The page's use has also changed. Tony will use it in the LatchBio take-home to set ground-truth AP thresholds on
public NWB files from other labs. There, being right for the cell is what counts. Agreement with the lab's older
macros counts for nothing.

Tony, 2026-11-14: "i'm not concern with matching igor any more. lets make this the best it can be (not match igor)".

## Decision

- **Scope.** This covers current-clamp analysis: AP threshold and the other AP measures, sweep choice, QC (Rin, τ, C,
  sag) and the cc page. Loose-patch event detection is outside it. Detection still must agree with Igor, because the
  senktide/TTX study and the cohorts in docs/PRIORITIES.md rest on Igor's results.
- **The aim.** A current-clamp measure should give the right answer for the cell, by the field's definitions, be
  robust to noise, sampling rate and files from other labs, and say plainly when it cannot be trusted. Igor's
  choices (windows in samples, the search ending at the step onset, a fixed cutoff, which sweep counts as rheobase) may
  be changed when a better choice exists. The reason goes in the code or an ADR.
- **What is kept.**
  - The Igor checks (`apQc.oracle.test.ts`) stay as regression tests for the Igor-compatible settings: as long as those
    settings exist, they must keep giving Igor's numbers.
  - The defaults need not be Igor's. Where a default departs from Igor, `igorStatus` and the copied provenance say so.
  - No silent defaults (ADR aec6) and no silent correction of the source (ADR 0b3c) still hold.
- **The test instead of Igor.**
  - Model cells with known answers (`scripts/synthetic-cc.ts`), including noise, different rates and filtering.
  - Agreement between independent methods on real cells, and the disagreements looked at by eye.
  - The field's published definitions, cited where they are used.

## Consequences

- docs/parity.md keeps its record of what agrees with Igor. For current clamp, that record is history, not a goal.
- Settings named after Igor ("Igor, for every AP") remain so a result can still be compared with the lab's older ones.
- ADR c89e's open questions that ask what Igor did no longer block anything. Its questions about what is right for
  each cell type still stand.

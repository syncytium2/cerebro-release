# ADR 2026-11-15-ba39: The inspector's rheobase counts square steps only, with an AP within a stated window of a step at least that long

Status: Accepted, 2026-11-15

## Context

The AP inspector's **R** key, and the sweep it opens a record on, went to the first evoked AP of the smallest positive
step with one (spikeClass.ts `rheobaseAp`, readiness additions to ADR e12c). On DANDI 001893 (20 cells, one file per
subject) that rule chose:

- **a ramp in 6 of 20 cells** (`X7RAMP`). stepOf takes a ramp's mean current as its step size, about half the current at
  which the cell fired, and Allen stops each ramp soon after the first AP, so the ramps' lengths vary (1.6 to 4.7 s);
- **between square steps of different lengths**, 500 ms `X2LP_Search` and 1 s `X3LP_Rheo`, as equals. The longer step
  gives the cell more time to fire: first APs came up to 960 ms after onset.

Tony, 2026-11-15: "maybe we need to set a window for fair assessment?"

## Decision

- **Square steps only.** A step is square when the mean current over its last quarter is within 20% of the step size of
  the mean over its first quarter (`isSquare`). Others never set rheobase, and the sweep menu calls them "mean, not
  square".
- **A window, W ms.** Only steps at least W long count (a 0.1 ms slack for whole-sample edges), and only when the first
  evoked AP's rising crossing of the AP level is within W of the onset.
- **The rule is on the page and in every copied row.** Both are settings next to the rheobase button: "square steps
  only" (on) and "window ms" (500; blank for any length). The page states the rule in words, the sweep chosen, and how
  many sweeps with an evoked AP were left out and why. Each copied row carries `step_shape`, `rheobase_sweep` and
  `rheobase_rule`.
- **500 ms is a starting value, not a finding.** It is the shortest long step in 001893, and the model cells' steps
  (600 ms) and 000292's (600 ms, 1 s) are longer. A person sets W for the data in front of them.

## Consequences

- On 001893 no ramp is chosen. At W = 500 ms, 5 more cells move off a 1 s step whose first AP came after 500 ms: 4 to
  a larger current (by 8 to 12 pA), 1 to a repeat of the same 20 pA step whose first AP came at 316 ms. On 000292 and the model cells, every choice is unchanged.
- The page's Analyse table chooses its rheobase sweep in `apQc.ts` (`analyseCell`) by its own rule. That code is held by
  the QC agent's claim and is not changed here; the two can disagree until that branch is reviewed.

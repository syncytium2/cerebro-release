# ADR 2026-11-12-0bed: Burst intervals default to double precision, the lab's current rule, with single precision as a setting

Status: Accepted, 2026-11-12

Tony, 2026-11-12, shown the two rules and what each costs: "Yeah make it toggle. Default to lab current".

## Context

A spike joins a burst when its interval from the previous spike is shorter than the burst window (`<`). The lab's
two Igor routines hold that interval at different precision. The AGG VBW panel (2024, coding-project `97e5561`)
computes it in double precision (`calculateIntervals`). The smart-concatenate panel's older routine,
`backwardsBanalysis`, keeps it in a single-precision wave (`ts_JPintervalsFromTime`).

The two agree unless an interval equals the window to within rounding. Cell `20240827a` has two intervals of
0.31 s. At the 0.31 s window the subtraction lands 5e-14 s under the window in double precision, which is a burst,
and rounds to 2e-9 s over it in single, which is not. Of the 91 windows Igor ran for that cell this is the only one
that differs: 923 single spikes against the stored 925, with 149 bursts either way. Neither outcome is a decision
about ties. Both are accidents of rounding, and another pair of times could reverse them.

The burst output already stored in the lab's experiments was written by the older routine. The code the lab runs
for bursts now is the AGG panel.

## Decision

The interval precision is a setting, `IntervalPrecision` in `src/core/burst.ts`: `"double"` or `"single"`.
`variableBurstWindow` takes it, defaults to `"double"` (`DEFAULT_INTERVAL_PRECISION`, the AGG panel's rule), and
records the value used in its result. `detectBursts` takes the intervals themselves, from
`backwardsIntervals(times, precision)`.

This is a stated default, unlike detection, which has none ([ADR 2026-11-11-aec6](2026-11-11-aec6-detection-has-no-default-settings-and-results-carry-the-sett.md)). The reason detection has none is
that a default would run on the wrong kind of recording. Here both values are right for every recording and differ
only at ties.

Not chosen: settling ties on purpose, for example by comparing at the recording's time resolution. It would match
neither Igor routine in every case.

## Consequences

- By default a rerun of a cell analysed through the smart-concatenate panel can differ from its stored numbers by a
  spike or two at a window that ties an interval. `"single"` reproduces the stored numbers.
- Anything that writes burst results to a file, or offers the choice on a page, has to carry `intervalPrecision`
  with the results. Neither exists yet.
- `"single"` is validated against Igor's stored output. `"double"` at a tie rests on hand tests, because no AGG
  panel output has been found (`docs/parity.md`, "Burst analysis").

## Enforced by

`src/core/burst.test.ts`, "interval precision": the default is `"double"`, the result names the rule, and a tie goes
each way. `src/core/burst.oracle.test.ts`: `"single"` reproduces Igor's stored single-spike counts at 91 windows,
and the default differs from them at one.

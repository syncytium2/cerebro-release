# ADR 2026-11-11-8a2c: Numeric code keeps Igor's float32 precision

Status: Accepted, 2026-09-18

Recorded 2026-11-11 from `AGENTS.md` and [docs/parity.md](../parity.md). The decision has been in force since commit `fb58827` (2026-09-18), the
session that started the port. Tony approved starting the port in that session ("need to start somewhere. go for
it", after the port evaluation, as that session's memory note records). No record shows him ruling on this point separately, so if it is wrong, supersede it.

## Context

PatchMaster sweeps live in Igor as float32 waves, and Igor rounds every stored intermediate to float32. JavaScript
numbers are float64. A float64 pipeline gives slightly different smoothed values, and so slightly different
threshold-crossing times.

## Decision

The port keeps Igor's precision. `readTraceAsIgorWave` returns the trace as Igor holds it, and every operation in
`src/core/igorOps.ts` that is given a `Float32Array` returns a `Float32Array`.

Bit-exact agreement of the smoothed derivative is not required. Igor's box average lands on a different float32
than every summation order tried, in about 57% of points. The difference is five orders of magnitude below the
detection threshold and moves no event.

## Consequences

- The reader matches Igor exactly: all 51 million samples of the oracle cell are equal.
- Derivative values agree to 2.1e-13 A/s against a threshold of 2e-8 A/s; crossing times agree within 1.4e-8 s.
- If bit-exactness is ever needed, it takes a new oracle from Igor with the smoothed intermediate saved.

## Enforced by

`src/core/heka.oracle.test.ts` and `src/core/igorOps.oracle.test.ts`, with the tolerances above.

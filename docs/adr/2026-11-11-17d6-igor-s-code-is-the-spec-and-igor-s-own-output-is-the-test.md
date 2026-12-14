# ADR 2026-11-11-17d6: Igor's code is the spec and Igor's own output is the test

Status: Accepted, 2026-09-18

Recorded 2026-11-11 from `AGENTS.md` and `README.md`. The decision has been in force since commit `fb58827` (2026-09-18), the
session that started the port. Tony approved starting the port in that session ("need to start somewhere. go for
it", after the port evaluation, as that session's memory note records). No record shows him ruling on this point separately, so if it is wrong, supersede it.

## Context

The lab analyzes electrophysiology recordings with Igor Pro procedures kept in the `coding-project` repository. Years
of results rest on what that code computes, including behaviors nobody wrote down: how `WaveStats /R` rounds the
ends of a range, that the detection loop is a do-while, and where float32 rounding lands. A port that is merely
reasonable would give different events on the same recording, and nobody could tell which answer was right.

## Decision

The Igor code is the specification. A claim that the port matches Igor needs a test against Igor's own output on a
real recording (an "oracle" test). [docs/parity.md](../parity.md) lists what is validated, how closely, and what is
not, and is updated whenever that changes. Each oracle names the git commit of the Igor code that produced it.

## Consequences

- Features are ported in the order oracles exist for them, not the order they are wanted.
- A `.pxp` experiment file is an oracle only once the code version behind it is known
  ([docs/oracle-data.md](../oracle-data.md) says how to tell).
- Where Igor has a bug, the port either keeps the behavior or records the departure in parity.md. One departure is
  recorded there so far.
- OCVM has no Igor output anywhere, so it cannot be ported under this rule until Igor is run once.

## Enforced by

The `*.oracle.test.ts` suites under `src/core/`. They skip when `data/oracle/` is absent, so a green run on a fresh
clone does not show parity. That parity.md is kept current is unenforced.

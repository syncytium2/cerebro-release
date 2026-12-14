# ADR 2026-11-11-f51d: The detector ported is the current derivDetectP2, not the 2020 one

Status: Accepted, 2026-09-18

Recorded 2026-11-11 from [docs/parity.md](../parity.md). The decision has been in force since commit `fb58827` (2026-09-18), the
session that started the port. Tony approved starting the port in that session ("need to start somewhere. go for
it", after the port evaluation, as that session's memory note records). No record shows him ruling on this point separately, so if it is wrong, supersede it.

## Context

Event detection in `coding-project` was rewritten in December 2023 (Amanda Gibson, `AGG_vcEvents/3_detection/`).
The older `derivDetectP2` in `detection_routines_v4_0.ipf` (git `458d443`) produced the results in every experiment
file analyzed before then, including the first oracle cell, 20200724a. The two share the derivative, the level
crossings and the peak, rise and fall searches. They differ in how the peak is smoothed, one amplitude test, the
area window, and what `_t50r` means.

## Decision

The port follows the current detector, because that is what the lab runs today. The 2020 results are used as an
oracle only for the parts the two versions share.

## Consequences

- On 20200724a the port finds the same 1,610 events in series 8, and all 183 of Igor's plus 2 more in series 9.
- Area, rise time and the average-list codes are not compared against that cell, so the current detector is not
  yet validated end to end.
- Closing that gap needs an experiment detected with the current code. [docs/oracle-data.md](../oracle-data.md)
  names two: `20220126a` for loose patch and `td jenn psc analysis v3` for PSCs.
- Results the port gives will differ slightly from pre-2024 experiment files, by design.

## Enforced by

`src/core/detect.oracle.test.ts` pins the shared measurements and the two extra events. Nothing yet tests the parts
that changed in 2023.

## Amendments

2026-11-21: The Context's "(Amanda Gibson, ...)" reads as authorship. Tony DeFazio wrote derivDetectP2; Amanda Gibson restructured and extended it, 2023-12 to 2024-06 (Tony confirmed this wording on 2026-11-21; her commits are in `coding-project` `AGG_vcEvents/3_detection/`). The decision is unchanged.

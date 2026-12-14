# ADR 2026-11-11-aec6: Detection has no default settings, and results carry the settings that made them

Status: Accepted, 2026-09-18

Recorded 2026-11-11 from `AGENTS.md` and `README.md`. The decision has been in force since commit `fb58827` (2026-09-18), the
session that started the port. Tony approved starting the port in that session ("need to start somewhere. go for
it", after the port evaluation, as that session's memory note records). No record shows him ruling on this point separately, so if it is wrong, supersede it.

## Context

Detection settings decide which events are found. The lab keeps its settings as BlastPanel `.ibt` files, different
for loose-patch action currents, PSCs and current-clamp PSPs. A built-in default would run without complaint on the
wrong kind of recording and give a plausible, wrong event list.

## Decision

There is no default preset. `scripts/detect.ts` refuses to run without `--preset`, and any `--set` override is
explicit. Every results file carries the settings that produced it, in `#` header lines above the rows.

## Consequences

- The lab's nine `.ibt` files are committed in `presets/` and read by `src/core/presets.ts`.
- A results CSV can be traced to its settings without the command that made it.
- The review interface, when built, has to make the user choose settings and has to save them with the result.

## Enforced by

The check in `scripts/detect.ts`. No test covers it.

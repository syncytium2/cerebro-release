# ADR 2026-11-11-5c72: Lab recordings and everything derived from them are never committed

Status: Accepted, 2026-09-18

Recorded 2026-11-11 from `.gitignore`, `AGENTS.md` and `README.md`. The decision has been in force since commit `fb58827` (2026-09-18), the
session that started the port. Tony approved starting the port in that session ("need to start somewhere. go for
it", after the port evaluation, as that session's memory note records). No record shows him ruling on this point separately, so if it is wrong, supersede it.

## Context

The oracle tests need real recordings and the Igor experiment files analyzed from them. Those belong to the lab,
some are other people's unpublished work, and they are large (the loose-patch experiments alone are 58 GB).

## Decision

`data/oracle/` and every `.pxp`, `.dat` and `.abf` file are gitignored and are never committed. The oracle data
stay in the lab's Dropbox; [docs/oracle-data.md](../oracle-data.md) maps what is there, and the README says how to
rebuild `data/oracle/` for the reference cell.

## Consequences

- On a fresh clone the oracle suites skip. A green `npm test` there covers only the hand-checkable tests.
- A new machine needs Dropbox access and the README's steps before parity can be checked.
- The committed docs name Dropbox paths and lab members, and `presets/` holds the lab's settings files. That is
  fine for a private repository and needs a review before the repository is ever made public.

## Enforced by

`.gitignore`. Checked 2026-11-11: none of the 34 tracked files is a recording or an experiment file.

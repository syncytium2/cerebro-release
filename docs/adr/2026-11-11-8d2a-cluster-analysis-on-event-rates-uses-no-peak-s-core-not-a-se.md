# ADR 2026-11-11-8d2a: Cluster analysis on event rates uses no_peak's core, not a second port

Status: Accepted, 2026-09-18

Recorded 2026-11-11 from `README.md` and the coding-project memory note "Cluster ported to no_peak". The decision has been in force since commit `fb58827` (2026-09-18), the
session that started the port. Tony approved starting the port in that session ("need to start somewhere. go for
it", after the port evaluation, as that session's memory note records). No record shows him ruling on this point separately, so if it is wrong, supersede it.

## Context

The Igor workflow runs cluster analysis on event rates to find episodes of increased firing. CLUSTER has already
been ported and validated against Igor and Fortran output in `no_peak` (`src/core/`, both variants).

## Decision

When the port reaches event-rate episodes, it uses `no_peak`'s CLUSTER core. It does not port
`ClusterMasterV4-1.ipf` a second time.

## Consequences

- Not started. How the core is brought in (a package dependency or a vendored copy with a source stamp) is not
  decided.
- A fix to CLUSTER is made in `no_peak` and flows here, not the other way.

## Enforced by

Unenforced.

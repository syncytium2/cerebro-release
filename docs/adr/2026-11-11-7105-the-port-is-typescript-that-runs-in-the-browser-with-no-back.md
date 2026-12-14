# ADR 2026-11-11-7105: The port is TypeScript that runs in the browser with no backend, built like no_peak

Status: Accepted, 2026-09-18

Recorded 2026-11-11 from `README.md`, `package.json` and the coding-project memory note "no_peak as port template". The decision has been in force since commit `fb58827` (2026-09-18), the
session that started the port. Tony approved starting the port in that session ("need to start somewhere. go for
it", after the port evaluation, as that session's memory note records). No record shows him ruling on this point separately, so if it is wrong, supersede it.

## Context

The lab's recordings should not leave the machine they are on, and the people who will use the port should not have
to install anything. `no_peak`, the lab's port of CLUSTER, already works this way: TypeScript, everything computed
in the browser, no server, with a command line over the same core and oracle tests against Igor.

## Decision

The port is TypeScript. The analysis code lives in `src/core/` and runs unchanged in the browser and under plain
`node`. There is no backend: a recording is read in the page and is never uploaded. The repository follows
`no_peak`'s layout and tooling (vite, vitest, oracle suites).

Python appears only in `tools/`, to pull Igor's results out of `.pxp` files with `igor2` when building an oracle.

## Consequences

- Code in `src/core/` uses only erasable TypeScript syntax and `.ts` import extensions, so `node` can run the
  scripts by stripping types.
- Large `.dat` files are read one trace at a time, because a browser cannot hold a whole bundle.
- No Python scientific library is available to the analysis; Igor's numeric operations are reimplemented in
  `src/core/igorOps.ts`.
- As of 2026-11-11 only the core and the command line exist. No page has been built yet.

## Enforced by

`tsc` with `erasableSyntaxOnly` (`npx tsc -b`). That nothing is uploaded is unenforced; there is no network code to
check yet.

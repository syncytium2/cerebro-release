# ADR 2026-12-14-fce0: cerebro is cited through a public release mirror archived on Zenodo, and the working repository stays private

Status: Accepted, 2026-12-14. Tony, 2026-12-14. One question is still open: whether the lab's recording names and
paths may be in a release (below).

## Context

Tony, 2026-12-14: "cerebro will be cited in the manuscript. that's the tool we used for detection in the loose patch
recordings." A citation needs an archived copy of the exact code behind the results, with a DOI: a Zenodo record of a
tagged release. Zenodo archives GitHub releases automatically, but only for a public repository.

This repository is private and is where the lab works every day. Its history holds things that are not part of the
tool:
- the lab's project tables (`docs/pairing/`, the imaging pairing tables in `docs/handoffs/`), which ADR fd7b already
  keeps out of the public build;
- working records (`docs/handoffs/`, `CLAIMS.md`, `AGENTS.md`);
- paths in the lab's Dropbox.

Making it public would mean rewriting its history to remove them, and that would break the worktrees of every session
working in it. Tony: "public is fine, advise if there's reason for a separate public repo."

## Decision

**A public mirror repository holds the releases.** It gets one commit per release, made by
`tools/release_mirror.py` from a commit of `da-core`, and tagged `v<N>` with the version of that commit. Zenodo is
connected to the mirror only, so each GitHub release made from a tag gets a DOI. The manuscript cites the DOI of the
release behind its results. This repository stays private, and nothing in how the lab works here changes.

**A release holds** the code, the settings files, the licences, the decisions (`docs/adr/`), the evidence of agreement
with Igor (`docs/parity.md`, `docs/oracle-data.md`), and the user documents. It leaves out:
- the lab's project tables;
- the working records;
- the lab's own steps: deploying its site, pairing loose patch with imaging, surveys of its own data.

The two modules that carry the lab's tables are replaced by the public build's empty ones. The tree must type-check,
pass its tests and build on its own before it is published.

**Authors** (Zenodo creators, `CITATION.cff`, `.zenodo.json`), Tony, 2026-12-14:
- Tony DeFazio: the procedures cerebro ports, and the port.
- Caroline Adams, Amanda Gibson and Jonathon Penix: they modified the burst analysis. Amanda Gibson also restructured
  and extended the event detector (ADR f51d), and Jonathon Penix wrote smart concatenate.

Claude is not an author. The release metadata say the code was developed with the assistance of Anthropic's Claude
models, and that every event used in the lab's results was reviewed by a person.

**Open, for Tony.** The build checks every file for the lab's recording and slice names (the 498 names that
`scripts/public-build-check.mjs` looks for) and for Dropbox paths. On 2026-12-14, 45 of the release's files held one.
Most are tests and `docs/parity.md` naming the Igor experiments they were checked against. The build stops on a hit
unless `--allow-lab-references` is given, and nothing is pushed to the mirror until Tony decides between two options:
- allow them, since names and paths are not data;
- change the files first.

## Consequences

- The public repository shows releases, not day-to-day history; each release names the commit it came from
  (`RELEASE.json`).
- A change that makes code depend on an excluded file shows up as a release that fails to build or test. The release
  steps (`docs/release.md`) run both.
- The mirror's name, and when it is made public, are Tony's. It was made private first.
- Zenodo is connected by Tony, from his own Zenodo account.

## Amendments

2026-12-14: Lab names and paths are released. Tony: "option A, leave out oracle-data.md". They are listed in
`RELEASE.json`: they are names, not data, and they are what makes the checks against Igor checkable.
`docs/oracle-data.md`, a survey of the lab's Dropbox and its members' folders, is left out. Only an e-mail address stops
the build; `--allow-lab-references` is gone.

2026-12-14: The first author is Richard Anthony DeFazio, ORCID 0000-0001-7302-7528 (Zenodo already lists five forms of
his name). The spelling is Jonathon Penix.

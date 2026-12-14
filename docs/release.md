# Releasing cerebro, for citation

How a release of cerebro is made, published and archived with a DOI
([ADR 2026-12-14-fce0](adr/2026-12-14-fce0-cerebro-is-cited-through-a-public-release-mirror-archived-on.md)).

## How to cite cerebro

Cite the DOI of the release you used, shown on its Zenodo record. `CITATION.cff` says the same, and GitHub shows it as
"Cite this repository". The version a result was made with is in every file cerebro writes (`v<N>`, its date and the
born-on date), and that version is the release's tag.

## What is in a release

The code, the settings files (`presets/`), the licences, the decisions (`docs/adr/`), the evidence for agreement with
Igor (`docs/parity.md`), and the user documents. `docs/oracle-data.md`, a survey of the lab's Dropbox, is left out. `tools/release_mirror.py` lists them (`INCLUDE`,
`EXCLUDE`). The lab's project tables, its working records and its own steps (deploying its site, pairing loose patch with
imaging) stay in the lab's repository. The app in a release starts with no pairing table and no priority list, as the
public build does.

`RELEASE.json` in the release records:
- the commit it was made from, and that commit's version and date;
- the version of the tool that made it;
- what was left out, and every file the checks found a lab name or path in.

## Making a release

1. Pick the commit: the one behind the results to be cited. Its version is `git rev-list --count COMMIT`.
2. Build it into an empty folder, which also runs the checks:
   `python tools/release_mirror.py build OUTDIR --commit COMMIT`.
   The lab's recording and slice names and its Dropbox paths, in tests and docs that name the Igor experiments they
   were checked against, are released and listed in `RELEASE.json` (Tony, 2026-12-14). An e-mail address stops the build.
3. Check that the tree stands on its own. In `OUTDIR`, run `npm ci`, `npx tsc -b`, `npx vitest run` and `npm run build`.
   All four must pass.
4. Put it in the mirror: `python tools/release_mirror.py publish OUTDIR --mirror MIRROR_CLONE`. That commits and tags
   `v<N>` and leaves it unpushed. Look at the commit, then run it again with `--push`. (A rerun refuses the tag it just
   made: delete the local tag first, or push by hand with `git push origin HEAD v<N>`.)
5. On GitHub, make a release from the tag. Zenodo archives it and gives it a DOI. The concept DOI always points to the
   newest release.

## Zenodo

Tony connects Zenodo to the mirror repository (`syncytium2/cerebro-release`) once, from his Zenodo account (Settings,
GitHub, switch the repository on). Zenodo lists only public repositories, and a repository of an organization only after
the organization lets Zenodo see it: on GitHub, Settings, Applications, Authorized OAuth Apps, Zenodo, then "Grant" (or
"Request") beside syncytium2, accepted by an owner of syncytium2. Then "Sync now" on Zenodo's GitHub page. The record's metadata come from `.zenodo.json`: title, authors, licence, description and keywords. Each author's
ORCID belongs there and in `CITATION.cff` once known.

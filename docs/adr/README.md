# Architecture decision records

One decision per file: what was decided, when, why, and what enforces it. `AGENTS.md` keeps the working rules for an
agent; the reason behind each rule is here.

Files are written with `python3 tools/adr/adr.py new "The decision as a sentence"` and checked with
`python3 tools/adr/adr.py check` (vendored from armory's ADR kit; its `tools/adr/README.md` lists the rules). IDs are
a date and four random hex characters, never a sequence number. An accepted ADR does not change: a later decision is
a new ADR that supersedes it. Cite an ADR by a link to its file.

The first seven were written on 2026-11-11, after the fact, from the README, `AGENTS.md`, `docs/parity.md` and the
code. Each says where it was recorded from and what is known about who decided.

- [Igor's code is the spec and Igor's own output is the test](2026-11-11-17d6-igor-s-code-is-the-spec-and-igor-s-own-output-is-the-test.md) — Accepted, 2026-09-18
- [The port is TypeScript that runs in the browser with no backend, built like no_peak](2026-11-11-7105-the-port-is-typescript-that-runs-in-the-browser-with-no-back.md) — Accepted, 2026-09-18
- [The detector ported is the current derivDetectP2, not the 2020 one](2026-11-11-f51d-the-detector-ported-is-the-current-derivdetectp2-not-the-202.md) — Accepted, 2026-09-18
- [Numeric code keeps Igor's float32 precision](2026-11-11-8a2c-numeric-code-keeps-igor-s-float32-precision.md) — Accepted, 2026-09-18
- [Detection has no default settings, and results carry the settings that made them](2026-11-11-aec6-detection-has-no-default-settings-and-results-carry-the-sett.md) — Accepted, 2026-09-18
- [Lab recordings and everything derived from them are never committed](2026-11-11-5c72-lab-recordings-and-everything-derived-from-them-are-never-co.md) — Accepted, 2026-09-18
- [Cluster analysis on event rates uses no_peak's core, not a second port](2026-11-11-8d2a-cluster-analysis-on-event-rates-uses-no-peak-s-core-not-a-se.md) — Accepted, 2026-09-18
- [The repository is named cerebro](2026-11-11-a254-the-repository-is-named-cerebro.md) — Accepted, 2026-11-11
- [Event times leave cerebro as one JSON file per cell, carrying its own integrity check and time zero](2026-11-11-9b28-event-times-leave-cerebro-as-one-json-file-per-cell-carrying.md) — Proposed, 2026-11-11
- [Burst intervals default to double precision, the lab's current rule, with single precision as a setting](2026-11-12-0bed-burst-intervals-default-to-double-precision-the-lab-s-curren.md) — Proposed, 2026-11-12
- [The app starts with lp3 chosen and td as the reviewer, and the command lines still demand a preset](2026-11-12-973e-the-app-starts-with-lp3-chosen-and-td-as-the-reviewer-and-th.md) — Accepted, 2026-11-12
- [The app starts dark, with pages on a bar and settings in a left column](2026-11-12-3b2c-the-app-starts-dark-with-pages-on-a-bar-and-settings-in-a-le.md) — Proposed, 2026-11-12
- [The detector is not revised while Igor-based detection data is in use](2026-11-13-f90a-the-detector-is-not-revised-while-igor-based-detection-data.md) — Deprecated, 2026-12-04 (the Igor data is no longer in use)
- [A saved review is taken up again by detecting again with the saved settings](2026-11-13-35a9-a-saved-review-is-taken-up-again-by-detecting-again-with-the.md) — Proposed, 2026-11-13
- [The cell list marks priority cells and does not say why](2026-11-13-2cb2-the-cell-list-marks-priority-cells-and-does-not-say-why.md) — Proposed, 2026-11-13
- [A person can set the settings every cell starts from; the choice is kept in the data folder and shown](2026-11-13-171b-a-person-can-set-the-settings-every-cell-starts-from-the-cho.md) — Proposed, 2026-11-13
- [AP threshold by the first derivative and by the second derivative are two tools, each for its own kind of stimulus](2026-11-14-c89e-ap-threshold-by-the-first-derivative-and-by-the-second-deriv.md) — Proposed, 2026-11-14
- [Current clamp enters cerebro through one sweep format, read without correcting the source](2026-11-14-0b3c-current-clamp-enters-cerebro-through-one-sweep-format-read-w.md) — Proposed, 2026-11-14
- [AP thresholds are read one AP at a time in an inspector that uses the page's threshold code and shows every setting](2026-11-14-7770-ap-thresholds-are-read-one-ap-at-a-time-in-an-inspector-that.md) — Proposed, 2026-11-14
- [Current-clamp measures aim to be right for the cell, not to match Igor](2026-11-14-41db-current-clamp-measures-aim-to-be-right-for-the-cell-not-to-m.md) — Proposed, 2026-11-14
- [AP threshold can also be found as IPFX finds it, as its own method with IPFX's own settings, off by default](2026-11-14-368f-ap-threshold-can-also-be-found-as-ipfx-finds-it-as-its-own-m.md) — Proposed, 2026-11-14
- [The AP inspector keeps its list by file SHA-256 in the browser and in a file as it grows, and steps by key to the APs that need a person](2026-11-14-e12c-the-ap-inspector-keeps-its-list-by-file-sha-256-in-the-brows.md) — Proposed, 2026-11-14
- [The inspector's rheobase counts square steps only, with an AP within a stated window of a step at least that long](2026-11-15-ba39-the-inspector-s-rheobase-counts-square-steps-only-with-an-ap.md) — Proposed, 2026-11-15
- [Each series in a spike file carries its own settings and review record](2026-11-16-68a3-each-series-in-a-spike-file-carries-its-own-settings-and-rev.md) — Proposed, 2026-11-16
- [A slice's series start from the settings set on one of them, and a confirmed series' settings are locked](2026-11-16-fe59-a-slice-s-series-start-from-the-settings-set-on-one-of-them.md) — Proposed, 2026-11-16
- [The priority list is read from the data folder, and the cell list reminds when the tables are out of date](2026-11-16-705a-the-priority-list-is-read-from-the-data-folder-and-the-cell.md) — Proposed, 2026-11-16
- [A PatchMaster recording broken by a crash is recovered into a new bundle with the lost series added, never repaired in place](2026-12-03-44e8-a-patchmaster-recording-broken-by-a-crash-is-recovered-into.md) — Accepted, 2026-12-03
- [A loose-patch window counts only between the cell's first and last action potential](2026-12-03-fec4-a-loose-patch-window-counts-only-between-the-cell-s-first-an.md) — Accepted, 2026-12-03
- [A public build leaves the lab's project tables out, and the lab's build is unchanged](2026-12-05-fd7b-a-public-build-leaves-the-lab-s-project-tables-out-and-the-l.md) — Proposed, 2026-12-05
- [Pairing is optional and comes from a table the person supplies](2026-12-05-98fb-pairing-is-optional-and-comes-from-a-table-the-person-suppli.md) — Proposed, 2026-12-05
- [The public site is deployed the way Tony's other sites are, to Cloudflare, by a script that checks and records](2026-12-06-f828-the-public-site-is-deployed-the-way-tony-s-other-sites-are-t.md) — Proposed, 2026-12-06
- [cerebro is under the BSD 3-Clause license, and the IPFX port stays under the Allen Institute's](2026-12-06-d084-cerebro-is-under-the-bsd-3-clause-license-and-the-ipfx-port.md) — Proposed, 2026-12-06
- [Calcium is drawn beside the loose-patch trace and events on the join page, from interface2's lab file, only when it was made from the cell shown](2026-12-06-636b-calcium-is-drawn-beside-the-loose-patch-trace-and-events-on.md) — Proposed, 2026-12-06
- [A newcomer with a folder of .dat files gets a working page in the house style of Tony's other sites](2026-12-08-37ed-a-newcomer-with-a-folder-of-dat-files-gets-a-working-page-in.md) — Proposed, 2026-12-08
- [The public site opens on an optional intro page with a click-through tour made from simulated data](2026-12-13-42bc-the-public-site-opens-on-an-optional-intro-page-with-a-click.md) — Accepted, 2026-12-13
- [cerebro is cited through a public release mirror archived on Zenodo, and the working repository stays private](2026-12-14-fce0-cerebro-is-cited-through-a-public-release-mirror-archived-on.md) — Accepted, 2026-12-14

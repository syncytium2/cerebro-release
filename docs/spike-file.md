# The spike file: how event times leave cerebro

One JSON file per cell, written by cerebro and read directly by whatever uses the times (interface2 first). It
replaces the old route: Igor, then a CSV, then a paste into an open `.mat` file. The decision and its reasons are in
[the ADR](adr/2026-11-11-9b28-event-times-leave-cerebro-as-one-json-file-per-cell-carrying.md). This page is the
contract: what a reader can rely on.

Code: [`src/core/spikeFile.ts`](../src/core/spikeFile.ts). Sample to test a reader on:
[`fixtures/spike-file/20990101a.r1.spikes.json`](../fixtures/spike-file/20990101a.r1.spikes.json) (made up, no lab
data). Reference MATLAB reader: [`reference/read_cerebro_spikes.m`](../reference/read_cerebro_spikes.m).

## What a reader can rely on

1. **Nothing is rounded.** Each time is a double written as the shortest decimal that reads back as the same
   double. A JSON parser that converts decimals correctly returns the identical value.
2. **The file proves it.** `sha256` is the SHA-256 of `times` as little-endian float64 bytes, and `n` is the
   count. A reader recomputes both and refuses the file if either differs.
3. **`t = 0` is stated.** `timeZero` names the series the times count from, its PatchMaster time stamp, and the
   acquisition computer's local time at that moment. PatchMaster is started by a TTL pulse from the imaging
   software, so when that series is the triggered one, `t = 0` here is `t = 0` of the imaging recording. Which
   series that is, is a person's choice (after a movement restart it is not the first), and `timeZero.chosenBy`
   says how it was made. A reader that knows the imaging start time should compare it with `timeZero.localClock`
   before using the times.
4. **Empty means empty.** A cell with no events still gets a file, with `"times": []` and `n` 0. No file means the
   cell was not exported.
5. **`review.reviewed` says whether a person looked.** `false` is raw detection.
6. **A file is never changed.** Exporting a cell again writes the next revision, `<cell>.r<N>.spikes.json`. The
   highest `N` in the folder is current.

## How spike times reach other tools (agreement, Tony, 2026-12-03)

Tony, 2026-12-03: interface2, jsMLspike and Colonel Kernel agree on one way to take cerebro's spike times, and
anything any of them held from cerebro before this is stale. Each was asked what it does today, and its answer is
the starting point here (065 sessions, 2026-12-03). fireflies and bugarach read no loose-patch spikes today; fireflies
may later plot them (before/after, pairs5), and then it is a consumer like the others.

**1. One writer, one reader.**

| Who | Does | Never |
|---|---|---|
| cerebro | Writes `data/spikes/<cell>.r<N>.spikes.json`. Publishes the settled lists into `data/tables/` (rule 3). | Changes a written file. |
| interface2, `if2_spikes` | The only reader of `data/spikes`. Exports to everyone else: Kernel's `.klab.json` and xlsx, jsMLspike's calls, fireflies when it starts. | Keeps a copy of the times or the lists. |
| Kernel, jsMLspike, fireflies | Take spikes only from interface2's reader or its exports. | Open `data/spikes`. |

**2. Everything is read fresh at each export.** No cache, no earlier export, no table made from spike files is an
input. Each time interface2 exports, it reads again:

- the cell's current spike file: the highest `r<N>`, under the name the superseded list gives;
- **db4's timing for the slice, from `indiegroups_db4.xlsx` as it is that moment**: `lp_dat_file`, `lp_pair_dat_file`,
  `lp_pair_series`, `spike_cell`, `spike_offset_s`, and the imaging start interface2 derives;
- the newest `data/tables/superseded.r<N>.json` and `data/tables/no-ephys.r<N>.tsv`;
- Tony's clock exceptions (interface2 `docs/spike_clock_exceptions.tsv`, his decisions, not a copy of anything).

**3. The checks, all before any time is used.** A failure stops that slice and names it. It is a question for Tony,
not something code settles.

- `format` and `version` known; `n` and `sha256` recomputed and equal.
- The file has a `timeZero.imaging` entry for the slice. Its `triggeredSeries` and `offset_s` equal db4's
  `lp_pair_series` and `spike_offset_s` (to 1e-3 s).
- `|clockDifference_s| <= 6` s, or the difference is one Tony accepted.
- db4 is never corrected to make a check pass (Tony's rule for db4: blanks may be filled, a column added, nothing changed).
  When a new revision moves `t = 0`, the disagreement goes to Tony.

**4. Settled slices are reported, not failed.** A slice in `no-ephys` comes out as "no ephys: reason (who, when)",
never as an error, an empty cell or NaN. A superseded cell is read under the name that replaces it.

**5. Every output says what it was made from.** Every export, and every result made from one (figures, tables,
fits), records:

- the spike file: `cell`, `revision`, `file`, `sha256`;
- db4: the file's sha256 and last-modified time;
- the `r<N>` of the `data/tables/` lists;
- the interface2 commit that read them.

Kernel's xlsx contract v1.0 has no field for this; adding one is for Kernel and interface2 to agree.

**6. Stale means the record no longer matches.** An output is stale when its recorded spike `sha256` is not the
current file's, or its db4 sha256 or tables `r<N>` is not the newest. A consumer refuses a stale export rather than
use it. Everything made before this agreement is stale.

Kernel also holds calcium traces (dF/F0) that Tony called stale. Those are interface2's and outside this file. A fresh
interface2 export refreshes both.

**7. Retired copies.**

- interface2's hand copy `docs/spike_cell_superseded.tsv` is replaced by `data/tables/superseded.r<N>.json`.
- Census snapshots made from spike files (`docs/exports/*spike*`) are history, not inputs.
- jsMLspike's 431 `_aps.csv`, `_ap_gaps.csv` and the results scored against them are stale and not reused (its own
  answer).

**8. Changing this section.** A change is agreed with interface2 first and announced to every consumer named in rule 1.

## Fields

| Field | Meaning |
|---|---|
| `format`, `version` | `"cerebro-spikes"`, `1`. A reader refuses any other version. |
| `cell` | Loose-patch date code (`20260121a`). When one `.dat` holds several cells, the date code plus `s` and the cell's first series (`20250826as3`). |
| `revision` | Counts up per cell. |
| `source` | `kind` (`patchmaster`, or `igor-experiment` for times taken from a `.pxp`), `file`, `bytes`, `version`, `precision` (`float64`, or `float32` where Igor held the times in single precision), `note`, and from 2026-11-16 `sha256` (of the whole recording file, lower-case hex; absent in earlier files and in files made from Igor experiments). |
| `timeZero` | `series`, `wave`, `patchmasterTime` (s, raw stamp), `localClock` (`YYYY-MM-DDTHH:MM:SS.sss`, no zone), `chosenBy`. The first four are `null` when Igor left no way to tell; `chosenBy` then says so. |
| `timeZero.imaging` | Optional. A list, one entry per imaging recording known to have started with one of the file's series: `recording` (the imaging recording's name), `start` (its start on the acquisition computer's clock, to the second), `triggeredSeries`, `offset_s`, `clockDifference_s`, `source`. See "The imaging pairing" below. Absent when no settled pairing is known, which is not the same as "there was no imaging". |
| `units` | `"s"`. |
| `times` | Event times from `t = 0`. |
| `n`, `sha256` | Count and hash of `times`. |
| `duration_s`, `recorded_s` | From `t = 0` to the end of the last series; and the part of that actually recorded. |
| `gaps` | `{start_s, end_s}` for each stretch with no recording. No events can fall there. |
| `series` | Per series in `times`: `series`, `wave`, `label`, `offset_s`, `duration_s`, `sampleInterval_s`, `events`, and from 2026-11-13 `confirmed` (a person confirmed this series' review; absent in earlier files). Empty when the series joined are not known. When the cell's series were not all detected with the same settings, each also has `preset` and `settings`, and `detection.settings` is `null`. A series whose events were merged from several detection runs has `runs` (each run's `name` and `events`) in place of `settings`: no one set of settings made that list. |
| `series[].record` | From 2026-11-16, on every series the app saves (ADR 68a3): `preset`, `overrides`, `settings` (every setting the list was made with; `null` for a list merged from runs), `detected` (events in the list before review), `rejected_s` and `added_s` (peak times turned down and added, on the series' own clock, so `times` minus `offset_s`), `settingsChecked` (`{by, at, note}` when a person said the settings are right for the series, else `null`), and `detections` (each whole-series detection run on it during the review: `at`, `preset`, `overrides`, `events`; the last made the list), and `basis` (`slice` or `own`: detected with the slice's settings or with settings of its own, ADR fe59) with `matchesSlice` (whether its settings are the slice's as saved). Absent in earlier files: their turned-down events are recovered by detecting again (`scripts/reload-check.ts`). |
| `excluded` | Series of the same cell that are not in `times`, each with a `reason`. |
| `detection` | `preset`, `overrides`, and the full `settings` used. `null` where unknown (times taken from Igor). From 2026-11-16 also `slice` (ADR fe59): the settings the cell's series start from, `preset`, `overrides`, `settings`, the `from` cell and series they were set on, and `at`. |
| `review` | `reviewed` (`true`, `false`, or `null` for not recorded), `by`, `at`, and how many events were `rejected` and `added` by hand. `reviewed` is `true` only when a person confirmed every series of the cell; a cell reviewed in part is `false`, with the counts and the name still given. Rejected events are not in `times`; added ones are. |
| `average` | Optional. The events tagged for the average event: `times` (a subset of `times` above, from `t = 0`), the `rule` in words, and `byHand` (`in`, `out`: how many a person put in or took out against the rule). An event is in when no other event falls within the event trace length either side of it in its series; a rejected event is never in. Absent for times taken from Igor. |
| `note` | Optional, from 2026-11-13. A person's note on the cell, as typed on the cells page or the join and save page. Absent when there is none. |
| `provenance` | `tool`, cerebro `commit`, `created` (UTC). From 2026-11-13 also `version` (`v<N>`: N commits up to the one that ran), `versionDate` (that commit's date) and `born` (the date of cerebro's first commit); absent in earlier files. Files the app saved before then may name a commit older than the code that wrote them: the dev server fixed it when it started. |

`localClock` uses HEKA's Windows conversion. Igor's printout of the same stamp is 6 h 28 min 16 s earlier; see
[parity.md](parity.md).

## What has been checked

- **JavaScript round trip:** `src/core/spikeFile.test.ts`, including times that are awkward as decimals, an
  altered value, a dropped value and a wrong version.
- **MATLAB R2025b, 2026-11-11, by hand:** the reference reader loaded the sample and a real 3,894-event export
  with the hash matching, read an empty cell as a 0-by-1 list, and refused a file with one value rounded. It also
  read the 68 files made from Igor experiments. This is not in the test suite; rerun it when the format changes.

## Files made from Igor experiments

`python tools/pxp_sct.py FILE.pxp --spikes OUTDIR` writes the same file for cells already analysed in Igor, from
the `_sct` wave stored in the experiment (`source.kind` is `igor-experiment`). What Igor never recorded is `null`
or empty, never guessed:

- **Settings and review** are always `null`: the experiment does not say which settings made the events or
  whether they were confirmed by eye.
- **`timeZero` and `series`** are filled in one of two ways, and `timeZero.chosenBy` says which:
  1. from the experiment, when the series beside the result reproduce it exactly (the inference the smart conc
     test uses);
  2. from the PatchMaster recording, when the experiment no longer says. Give the tool the recordings' series
     (`node scripts/dat-series.ts series.json FOLDER`, then `--dat-series series.json`). The answer is the only set
     of the recording's series whose lengths and gaps equal the stored result's and that contains every event time.

  If neither works they are `null` and empty, `duration_s`, `recorded_s` and `gaps` come from Igor's wave note at 5
  significant digits, and `source.note` says so. Either way this is the series **Igor counted from**. Whether it was
  the series triggered with the imaging is a separate question; see below.
- **A cell stored differently in several experiments is not written.** The tool lists the versions; a person picks
  the experiment.
- **A cell is written again only if something changed**, as the next revision.

The recording tried first is the one named for the cell. When none fits, the other recordings of the same day are
tried, because a second cell patched that day is often a later series of the first cell's file. On 2026-11-12 that
settled `20250826b`, `20250912c` and `20260130c`: each is series 3 onward of the day's earlier recording, which is
also what the imaging clock says.

Run on 2026-11-11 over the 30 experiments in `data/lp/` and `data/backup pxp/`, into `data/spikes/`: 68 cells,
116,131 events, 23 in single precision. `t = 0` is known for 66: 21 from the experiment (revision 1), 42 more
from the recordings (revision 2), and 3 from a sibling recording (2026-11-12, revision 3). The other 2:
`s345_20220714b` has no recording in `data/lp/`, and for `20241004b` no set of series of that day's recordings
fits. Four cells were held back for disagreeing versions (`20220126a`, `20220126b`,
`20220209b`, `20220714b`); Tony picked the experiment for each on 2026-11-12 and they were written then, each from
that one experiment (MILESTONES.md has which). Every file reads back with count and hash matching.

## Checking `t = 0` against the imaging clock

Done once, by hand, on 2026-11-11, with the imaging start times interface2 gathered for the 66 senktide/TTX
recordings (`interface2: docs/exports/2026-11-11_senk_ttx_imaging_start.tsv`, cellSens' creation stamp minus the
recording's length). For each recording with a `.dat` on this machine (45 of 66), the series whose start is
closest to the imaging start was looked for.

- **The clock correction holds.** 39 of 45 pair with a series to within a few seconds once one regular effect is
  allowed for: the derived imaging start runs late by an amount that grows with the recording's length, about
  1.4e-6 x length squared (13 s at 3000 s, 25 s at 4200 s). With that fitted on the 39, the leftovers run from
  -4.3 to +1.6 s, median -0.6 s. Igor's reading of the PatchMaster clock would be 6.5 hours out on every one.
  Why the lateness grows that way is not known; the fit is empirical.
- **The triggered series is not the first in 9 of the 39.**
- **6 did not pair:** `20241211_127` (11 s off), `20260303_290` (28 s; frames were dropped from this imaging file),
  `20250826_190`, `20260122_259`, `20260130_270`, `20260226_285` (11 to 46 minutes off).
- **Against the stored results:** for 28 cells both the series Igor counted from and the imaging pairing are
  known. They agree in 25. They disagree in 3: `20240814a` (Igor: series 1; imaging: series 4), `20250808b` (Igor:
  series 1; imaging: series 2) and `20250827a` (Igor: series 2; imaging: series 1). For those three the stored
  times do not count from the imaging start.

This check is not in the code: the spike file records what `t = 0` is, and a reader with the imaging start time
does the comparing.

## The imaging pairing

Added 2026-11-12 (Tony's decision). `timeZero.imaging` records which imaging recording started with which of the
file's series, so a reader does not have to compare clocks itself.

- **`times` minus `offset_s` are seconds from the start of that imaging recording.** `offset_s` is the triggered
  series' own start on the file's time axis, copied from `series[].offset_s`, so it is exact. It is 0 when the file
  already counts from the imaging start. It is positive when the file's `t = 0` is an earlier series (`20250808b`:
  97.565 s); events before it have negative imaging times and came before the imaging began.
- **An entry is written only when two things hold:** the pairing table calls the pairing settled (one series within
  6 s of the imaging start by wall clock, no other within 30 s), and the file holds that series. A cell whose
  triggered series is not among its series gets no entry.
- **`clockDifference_s` is a check, not a correction.** It is what is left between the two wall clocks after the
  length correction (see the next section). The imaging start is known only to the second.
- **It is a list** because two imaging recordings can be made on one cell.
- The field is optional and additive, so the version is still 1: a reader that does not know it ignores it. The
  times, count and hash are untouched; a file that gains a pairing is written as the next revision.

Written by `tools/pxp_sct.py --pairing TABLE.tsv` and `scripts/lp.ts --pairing TABLE.tsv`, from the table
`scripts/pair-imaging.ts` makes. The app writes it too since 2026-11-12, from the newest pairing table in
`docs/handoffs/`, which is built into the app; its smart-concatenate page says, for each cell, which imaging
recording the file will name, and flags a cell whose triggered series is not among the series joined. That is
covered by a unit test (`src/core/exportCell.test.ts`), and was seen in a file saved from a browser by
`scripts/browser-check.mjs` for `20260121a` (2026-11-12).

On 2026-11-12, 30 of the 68 cells from Igor experiments gained an entry (revision 3; `20260115a` revision 2). 29
have `offset_s` 0. `20250808b` has 97.565: its stored times count from series 1 and the imaging started with series
2.

## Not in version 1

Per-event measurements (amplitude, which series) and the cut-out event traces. A change that a version-1 reader
would misread gets a new `version`.

## Writing one

```sh
node scripts/lp.ts FILE.dat --preset presets/lp3.ibt --spikes OUTDIR
```

The first series given for a cell sets `t = 0`. To start from a later series, name the series: `--series 2,3`.

The app writes the same file from its smart-concatenate page, into the data folder's `spikes/` when a data folder
is open (otherwise into a folder the user picks), as the next revision; a cell saved again with nothing changed
keeps its revision and nothing is written. It is written with `t = 0` as
confirmed on the Collector page and the series ticked there; a series left out is listed in `excluded` with the
reason. Checked 2026-11-11 with `scripts/browser-check.mjs` on `20260121a`, `lp3` with peak threshold
20 pA: the file saved from Chrome and the one from the command line carry the same 3,894 times and the same hash.

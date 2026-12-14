# Firing properties of the three cohorts, in the imaging windows

Written for whoever runs or reads the loose-patch firing analysis beside the calcium-imaging results.

## What it is

`scripts/firing.ts` runs Igor's vary-burst-window tool on each cell's reviewed spike file. It scores the same
stretch of each recording that interface2 scores in the calcium imaging. Tony's rulings of 2026-12-03:

- **Cohorts.** These are the recordings of interface2's reports, and the counts must match them:
  - **Senktide/TTX:** the 66 of bugarach's senktide/TTX set, split by first treatment (db4 `treat1_name`): 29
    senktide, 37 TTX.
  - **APV+CNQX then +gabazine:** DI 7 and male 6, the slices of the fireflies pairs5 exports.
    - `20260917_415` and `20261023_448` are out for technical artifacts.
    - `20261020_439` is out of pairs5 as incomplete: its 40-min recording has no `t1_last5` or `t2_first5`.
- **Windows.**
  - **Senktide/TTX:** baseline and treat1 only, in both of interface2's regimes: 20 min (`long_window_20`) and 5 min
    (`short_window_5`, the one in the published work; Tony, 2026-12-04).
  - **APV+CNQX then +GZ:** pairs5, both pairs.
- **Bursts.** Igor's vary-burst-window tool, ported.

## The windows

`src/core/timingWindows.ts` ports interface2's `if2_region_windows` and `if2_pair_windows` (interface2 `b3b60dc7`).
The spec is interface2's `docs/timing_convention.md`.

interface2's `docs/EXPORT_TIMING.md` is one page on all its export timing: period vs window, the rules, and which
file each export writes timing to. It is on branch `export-timing-sign`, PR #29, not merged as of 2026-12-03.
`bash tools/export_timing_index.sh [filter]` lists the shipped timing files. The fireflies 20-min and 5-min CSVs give
only each window's duration, so those windows must be recomputed from db4; bugarach `regions.csv` and the pairs5 rows
give the bounds in seconds, and this tool uses those. Times are on the imaging clock, and a spike file's t = 0 is the
same moment.

| Regime | Window | Rule |
|---|---|---|
| 20 min | baseline | last min(length, 20 min) before baseline ends |
| | treat1 | from treat1's start + 2 min (wash-in) for at most 20 min, never past its end |
| 5 min (`short_window_5`, senktide/TTX) | base_last5, t1_first5 | as pairs5's two below; the durations agree with the published 2026-05-23 export for all 29 senktide slices |
| pairs5 | base_last5 | last 5 min of baseline |
| | t1_first5 | treat1 start + 2 min, 5 min |
| | t1_last5 | last 5 min of treat1, never starting before its start + 2 min |
| | t2_first5 | treat2 start + 2 min, 5 min |

Pair 1 is base_last5 to t1_first5, and pair 2 is t1_last5 to t2_first5. The periods come from db4 `exp_timing` (`--db4`), as interface2's own do. interface2's `regions.csv` gives the imaging
end, where an open end closes. The tool computes the windows and checks them against the windows interface2 shipped:

- Where db4's periods equal the export's, any difference in the windows stops the run.
- Where db4 has changed since the export, db4's periods are used and every row of that slice says how the export
  differs. That was `20260630_325` and `20240930_65` on 2026-12-03 and -04, which Tony corrected in db4 before
  interface2 had re-exported. interface2 then shipped the senktide/TTX windows rebuilt from db4 (branch
  `cerebro-senk-ttx-timing` @ `d2ebf6fa`, `docs/exports/2026-12-04_senk_ttx_regions.csv`); every window agrees with
  this tool's, and it is the file to give `--senk-ttx` from 2026-12-04 on.
- A db4 period that starts at or after the imaging end is left out, as interface2 leaves it out (`20260702_338`'s
  second TTX).
`src/core/timingWindows.oracle.test.ts` makes the same check on every window of the three region files and the
pairs5 exports, and all of them agree.

## Loose patch: first AP to last AP

Imaging sees a cell whether it fires or not. A loose-patch recording does not: a silent cell and a lost recording look
the same. So each window is cut to the stretch from the cell's first action potential to its last, taken over the
whole recording; the last AP may be in high K+ ([ADR 2026-12-03-fec4](adr/2026-12-03-fec4-a-loose-patch-window-counts-only-between-the-cell-s-first-an.md)).

- Inside that stretch, a window with no AP is 0 Hz.
- A window wholly outside it, or a cell with no AP or a single AP, is not measurable: no rate, not 0. The row says
  which case applies.
- `slices.csv` gives each slice's first and last AP, the period each falls in, and whether high K+ exists and has
  APs.

## The burst analysis

- **Per cell:** `src/core/burst.ts` does detection at each burst window, the summaries over a region, and the window
  with the most bursts. Detection agrees with Igor on 20240827a (parity.md).
- **Per group:** `src/core/burstGroup.ts` gives each group two burst windows:
  - "by cell maximum": the mean of the cells' windows with the most bursts;
  - "by average burst frequency": the peak of the group's mean burst-frequency curve.

  It also gives every cell's values at one chosen window, and the region-by-cell table behind the panel's region
  plot. These rest on hand-worked tests only; no Igor group output has been found to test against.
- **Groups and regions:** a group is a cohort, and a region is a window name.

## Running it

```
node scripts/firing.ts --db4 <data>/indiegroups_db4.xlsx --focus docs/pairing/focus.tsv --no-ephys docs/pairing/no-ephys.tsv --spikes <data>/spikes \
  --senk-ttx 2026-12-04_senk_ttx_regions.csv \
  --apv "DI=<data>/f0_rebuild_20261202/exports/bugarach_eval/pilot-20260917_..._di_thr4x_rigid_blanked_20261202_v2/regions.csv,<data>/2R/di_cohort_tracked_v2_20261202_PAIRS5_r3_BLANKED_DEADROI/3x_sigma_est/di_cohort_tracked_v2_ROI_COMBINED_pairs5_20261202_clean.csv" \
  --apv "male=<...male regions.csv>,<...male pairs5 CSV>" \
  --bw-min 0.01 --bw-step 0.01 --bw-count 100 --rate-over window|recorded [--selected-bw 0.30] -o OUTDIR
```

**The before/after page.** `python tools/firing_before_after.py OUTDIR OUT.pdf` draws one portrait page from a run's
`OUTDIR`: APV+CNQX then +GZ in pairs5, then senktide and TTX at 5 min, then at 20 min; columns DI, OVX, MALE, ORX.
It needs a Python with matplotlib. Tony's choices, 2026-12-04:
- linear axes, with a fine dashed line at 0;
- 0 Hz drawn in red: filled for a measured 0, open with a dashed line for an inferred 0 (the window ends before the
  cell's first AP);
- an asterisk and a footnote for a recording whose only APs are in high K+;
- "imaging: n=" as each panel's title, and "ephys n=X, with APs n=Y" under it.

Name the PDF with armory's `artifact_name.py` (`--source patch --type before-after`) when it goes to the darkroom.

**Settings.** Tony chose `--rate-over recorded` and burst windows of 0.01–1.00 s by 0.01 as the starting point
(2026-12-04). The burst windows and `--rate-over` have no default. Igor's panel uses 0.01, 0.01 and 100, and divides
by the window's length unless "use recorded duration" is set. `--rate-over recorded` divides by the time the
loose-patch recording actually covers inside the window: gaps between series, and any part after the recording
ended, are left out.

**Output.** Every CSV carries the cerebro version, its date and the born-on date. `run.json` adds the settings, each
input's SHA-256, and each roster with the slices not analysed and why.

| File | What |
|---|---|
| `windows.csv` | one row per slice and window: the period, the imaging window, the window cut to the AP span, the time recorded in it, events, rate, spike file, status (measured, not measurable and why, not analysed and why), flags |
| `slices.csv` | one row per slice: events, first and last AP and their periods, the loose-patch and imaging ends, whether high K+ exists and its APs |
| `cells_by_burst_window.csv` | per cell and window, at every burst window: the panel's bn, mbd, spb, bf, ssn, ssf, tf, inter, intra, bFlags, ssFlags |
| `cells_max_burst_window.csv` | each cell's window with the most bursts |
| `groups_max_burst_window.csv` | per cohort and window: cells on the roster, analysed, with bursts; both group burst windows; `any_bursts` |
| `groups_mean_burst_frequency.csv` | the group mean burst-frequency curve |
| `cells_at_selected_burst_window.csv`, `regions_<cohort>.csv` | with `--selected-bw`: the panel's group table and region tables |

## What a reader must know

- **Unanalysed slices stay in the rosters.** A slice with no loose-patch recording is a row in `windows.csv` that
  says why, using the reason in `docs/pairing/no-ephys.tsv`. In the 2026-12-03 run that was 3 senktide and 3 TTX
  slices.
- **Windows the recording does not cover.** Many windows are only partly covered by the loose-patch recording,
  because of gaps between series. `windows.csv` flags each one, and the choice of `--rate-over` matters most for
  these. In the run of 2026-12-03:
  - `20260303_296` treat1 had no recorded time at all, so it is not analysed;
  - `20241212_131`, `20241002_72`, `20250808_183` and `20250925_231` had well under the window recorded in treat1.
- **A group with no bursts.** Igor still reports a "by average burst frequency" window for it: the first one.
  `any_bursts` is then false.

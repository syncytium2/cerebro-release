# Parity with Igor

What the port reproduces of the Igor procedures in `coding-project`, how
closely, and the evidence. Every claim here is backed by a test named below;
the oracle tests need `data/oracle/` (see the README) and skip without it.

The page Methods & validation (`/methods.html`, ADR 37ed) says this to a person outside the lab, from
`src/app/methods/validation.ts`. When a section here changes, change its entry there.

## The oracle cell: 20200724a

A loose-patch recording (series label "Extracellular"), 9 series of one sweep
each, int16 at 10 kHz, PatchMaster v2x90.3. Source:
`MED-MoenterLabDropbox/Jenn Jaime/Moenter Lab/Data Analysis Moenter Lab/Practice Data Analysis - Amanda's cells/`,
both `20200724a.dat` and `20200724a analysis.pxp`, checked against Dropbox's
content hashes when downloaded.

The experiment was detected in 2020 with BlastPanel's `derivDetectP2` from
`detection_routines_v4_0.ipf` (git `458d443`), with the settings saved as root
globals: pre-smooth 11, derivative smooth 1, threshold 20 pA/ms, min width
0.5 ms, window search 2 ms, sign -1, peak threshold 25 pA, peak smooth 3, area
threshold 1 pA·ms, baseline offset 2 ms and duration 5 ms, trace 25 ms with
10 ms offset. Series 8 (1610 events) and 9 (183) carry full results. Series 9
was the sweep open in Cerebro when the file was saved.

That 2020 detector is **not** the one being ported. The port follows the
current `derivDetectP2` (written by Tony DeFazio; restructured and extended by Amanda Gibson, 2023-12 to 2024-06, `AGG_vcEvents/3_detection/`).
The two share the derivative, the level crossings, the derivative-peak and
peak searches and the rise/fall searches, and differ in how the peak is
smoothed, one amplitude test, the area window, and what `_t50r` means.

## PatchMaster reader: exact

`src/core/heka.oracle.test.ts`. All 9 sweeps, 51 million samples: every
sample equals Igor's float32 value exactly. Series labels, time stamps (to
1e-6 s) and wall-clock times agree.

Igor's wave note prints the time to a tenth of a second, rounding the tenths
without carrying into the seconds: 50.998 s prints as "50.9". The test allows
0.1 s for that.

## PatchMaster stimulus tree: checked against the recordings, not against Igor

Added 2026-12-08 (`src/core/hekaStim.ts`; [ADR 37ed](adr/2026-12-08-37ed-a-newcomer-with-a-folder-of-dat-files-gets-a-working-page-in.md)). The `.pgf` tree is read at the offsets of HEKA's
`StimFile_v9.txt`, and each sweep's stimulus is built by the rules written at the top of `sweepStimulus()`, each with
its source (the PatchMaster manual, v2x92, June 2023).

**Igor is not the oracle here.** `readHEKAfiles_v9_0.ipf` and `the_collector v2_4.ipf` read the same records but
build the waveform differently from PatchMaster: they match stimulations to series by position, not by `SwStimCount`;
they give sweep 1 the first increment already added (`(isweep+1)*segVoltageInc`); and they only flag durations that
change from sweep to sweep. No Igor experiment stores the waves they built. The oracle is the recordings:

- **Structure, on every recording on 065** (`scripts/heka-stim-check.ts`, 2026-12-08: the Dropbox `data/` folder and
  `darkroom/RTC timing/`, 133 files, 436 series, 1,411 sweeps, 1,701 traces): every
  `SwStimCount` names a stimulation in the tree, and counted from 1 its name is the series' label in every series;
  no series has more sweeps than its stimulation asks for; and every trace's length equals the stored segments' total
  to within one sample, but for one trace that is shorter than its template: `20220209b` series 4, 5,000,000 points of a 300.01 s template (where a recording was stopped early, PatchMaster stored the shorter duration, as in that file's series 2; here it did not, and why is not known). One file was not read: `lp-broken/20250925a`, the unbundled recording of a crash, which opens with its `.pul`. The 10 sweeps refused are the square segments of the `RTC timing` files; their lengths agreed when the stored durations were added directly, in a first run (all 1,731 traces).
- **Values, on the OCVM series of `20220729a`** (`src/core/hekaStim.data.test.ts`, voltage clamp, 0 mV, +100 mV, a
  ramp to −200 mV, twice): in all 50 sweeps the recorded V-mon follows the command built from the tree to within
  1.5 mV away from the edges (the clamp's offset is about 0.6 mV at +100 mV). This checks constant segments, ramps
  starting at the level before them, and levels not relative to the holding.
- **The holding** in the stimulus tree equals the trace's `TrHolding` in all 507 sweeps compared (four recordings).

- **Current clamp and step families, on 13 of Jenn's GnRH recordings** (`src/core/hekaStim.data.test.ts`, added later on
  2026-12-08; `data/oracle/cc-dat`, from Dropbox `jenn thresh`, 2021–22 and 2024): every current-clamp sweep that
  records its current monitor, 1,477 sweeps, delivers the built stimulus to within 1.5 pA + 1% of the level (the
  monitor reads about 0.5% low; the worst is 1.2 pA at a small level), but for 27 segments of three series in two
  cells where the template asks for more than −1.01 nA: there the monitor sits at −1,014 to −1,017 pA, the amplifier's
  limit. The levels are relative to 1 nA, as the manual says, and so is the holding (`TrHolding` stores it in amperes,
  e.g. 9.40e-10 A for a stored 0.94). Steps that change from sweep to sweep (increment mode "inc", factor 1) are
  checked: "0 to 50pA" is 0, 5, ... 50 pA above the holding in its 11 sweeps, sweep 1 at the base level, not Igor's
  base plus one step. The structure check is clean on these files too (224 series, 9,247 sweeps, 10,442 traces).
  **What it means for analysis:** where a current monitor was recorded, it, not the template, says what current a
  cell received; the template overstates it where the amplifier clipped.

- **Voltage clamp and durations that change, on the lab's Kv studies** (`src/core/hekaStim.data.test.ts`, added later
  on 2026-12-08; `data/oracle/kv-dat`: 8 recordings of 2020 from Dropbox `defazio PNA data`, 8 of 2018 from
  `jenn thresh`, all PatchMaster v2x90.1, the same bundle format as the later files; hashes checked). The structure
  check is clean (292 series, 12,117 sweeps, 14,981 traces; 45 traces shorter, each the last sweep of a series stopped
  part-way). The recovery and inactivation protocols (`VCK_rec-*`, `VCK_inact-*`, 194 sweeps) lengthen a gap by a log
  increase from 0, increment 2 ms, factor 2, which HEKA does not document: the trace lengths give 0, 2, 4, 8 ... 512 ms,
  sweep 1 at 0 and sweep k at increment × factor^(k−2), and that is how such a segment is now built. From a base
  other than 0 two readings part and none on hand tells them apart, so it is still refused. In every voltage-clamp
  sweep that records V-mon (1,013 sweeps, 5,453 segments; with the six added, 1,506 sweeps, 8,005 segments, the same
  402 short and nothing else off) V-mon follows the command to within 1.5 mV, but for 402
  segments at the far ends of the steps (−90 to −110 mV, +80 mV), where it stops short, toward the holding: at −110 mV
  it reads exactly −102.57 mV in every 2020 cell and about −107.1 mV in the 2018 cells, whatever the protocol. That is
  a limit reached at the amplifier (whether the command or the monitor stopped, the file does not say), not a misread
  template. **What it means for analysis:** a Kv I–V or a conditioning step at −110 mV may not have reached −110 mV;
  where V-mon was recorded, it says.

**Not checked on a recording, because none on hand uses it:** the decrease and alternate orders, segments not stored
and a data start segment other than the first. **Refused, with the reason given:** a factor other than 1 and the log
modes when they change a value (HEKA does not say which formula each mode code uses, and the published readers
disagree), but the log increase from 0 read from the Kv recordings; the interleaved orders (not documented beyond one
example), PGF parameters p1–p10 as a source, and sine, square and chirp segments.

## Voltage-clamp kinetics (masterKinetics): validated against Igor's 2020 Kv analysis

`src/core/kinetics.ts` (fits by `src/core/levmar.ts`), tested by `kinetics.test.ts` and `kinetics.oracle.test.ts`
(2026-12-08). The analyses of Igor's masterKinetics panel without the panel: activation (the transient's peak, raw
minus the subtraction series, and the sustained current at the end of the step), steady-state inactivation, and
onset of and recovery from inactivation (SIRI). Ported from coding-project at `e58cd6f` (2020-04-15), the code that
made the oracle; the files and functions are listed in the module's header.

**The oracle:** the lab's Igor experiment `fast mkp gnrh pna kv.pxp` (Dropbox `defazio PNA data/PNA 2020 data…/pna
kv/`), every result it stored with its settings and intermediate waves (`tools/pxp_kv_oracle.py`, to
`data/oracle/kv/cases`), measured again from the 2020 `.dat` recordings: 9 activation families (8 with their
subtraction series), 9 inactivation families, 10 SIRI series (5 onset, 5 recovery), six cells (one, 20200311d, stored
twice, once as `20000311z`). The sweeps cerebro reads equal Igor's stored waves bit for bit.

| Result | Agreement |
|---|---|
| Peak and sustained currents, their times, GHK conductance, permeability, normalised curves | to float32 rounding (largest relative difference about 5e-7; times exact) |
| Inactivation: the subtracted sweep | the one of those the experiment kept (`subSw<k>`) that gives Igor's currents; exactly one does in each family |
| SIRI: aligned sweeps, currents, times, normalised, intervals | aligned sweeps identical; the rest to float32 rounding, intervals exact |
| Boltzmann fits (V1/2, slope) | V1/2 within 0.1 mV (within about 0.02 mV in practice), and a residual no larger than Igor's coefficients leave on the same points: Igor stops at a loose tolerance, cerebro goes on |

**The 2018 experiments: validated against the code of January 2018.** `20180123 PNA.pxp` and `20180124 CON.pxp`
(Dropbox `jenn thresh/…/sue gnrh pna kv/`; with the six recordings of theirs not yet on hand, `20180123d,e,g` and
`20180124c,d,e`, copied 2026-12-08, hashes checked) hold 10 activation, 10 inactivation and 12 SIRI results, made in
January 2018. The code that made them is coding-project's first commit, `8a65e8b` (2018-03-18): its masterKinetics,
actinact and actinactPanel are byte for byte the files of the backup `td analysis Igor7 20180226.zip` (lab server,
`AllUsers/tdAnalysisVersions/old`; its masterKinetics dated 2017-05-11, unchanged since the July 2017 backup).
`kinetics.ts` follows it with `code: "8a65e8b"`, and every 2018 result agrees as the 2020 ones do (table above), fits
included. What that code did differently, all of it read from the code and confirmed by the agreement: K+
concentrations (145 and 3.5 mM) in the GHK conductance and permeability, not the activities used from 2018-12-05;
measurePeak's noise factor 25 and 5 ms minimum width; negative peak currents kept; the conductance from +10 mV on set to
its maximum; the sustained current on the default axis; inactivation of the sweeps up to the subtracted one only (so 8
or 9 points ending at −40 mV); the fits with all three coefficients free. Their axes start at −110 mV, read from
sweeps 1 and 2, where V-mon at −110 mV reads about −107 mV and rounds right; they equal the protocol's, so the 2018
V1/2 stand as stored. One thing the experiments do not keep: the settings of each result (only the panel's last).
Two cells' sustained currents (`20180123c`, `20180123d`) were measured with region 1 ending at 0.18 s, not the 0.21 s
stored; a search over end times finds 0.18 s, and only it, giving Igor's values, and the test uses it for those two.

**Not ported:** the panel, its graphs and tables, the QuB export, offline leak subtraction and baseline correction
(off in this experiment), the lag analysis (off in the code), and the decay tau (`_tau`): Igor's values sit on a
1/6000 s grid, which looks like the fit's starting guess, and no oracle says what Igor made of it.

**Igor's voltage axis in 2020 is one step late.** masterKinetics reads each family's first step and increment from
V-mon (`stepStartInt`). From `e58cd6f` to `b677bdd` (2020-04-15 to 2020-09-22) it read sweeps 2 and 3, not 1 and 2,
so every 2020 curve starts at −100 mV where the protocol starts at −110 mV, as the stimulus tree says
(`stepAxisFromStimulus`). Measured again on the protocol's axis, the same currents give inactivation V1/2 exactly
10 mV more negative (slopes unchanged) and activation V1/2 11 to 13 mV more negative, with steeper slopes, the GHK
conductance depending on the voltage too. Reading sweeps 1 and 2, as the code did before and has since, does not mend it on
these recordings: at −110 mV V-mon stops at −102.57 mV ("PatchMaster stimulus tree" above), so the start still
rounds to −100 mV and the increment to 0; the experiment's command history shows exactly that before the change
("autoV: start and delta (mV): -0.1 0"), and the change of 2020-04-15 made the increment right, not the start.
Tony recalls the change as deliberate. The Prism file `20200326 Kv pna vs con p21 and adult UPDATE.pzfx` holds this
experiment's fits for seven cells unchanged (MILESTONES, "Flagged for Tony's review"). `stepAxisAsIgor` gives Igor's axis, for the oracle; analysis should use the
stimulus tree's. The axis is the only thing the two differ in: the currents are the same.

## Igor operations

`src/core/igorOps.ts`, tested by `igorOps.test.ts` (hand-checkable cases) and
`igorOps.oracle.test.ts` (real data).

| Operation | Agreement | Evidence |
|---|---|---|
| `Smooth /B` then `Differentiate` then `Smooth /B` | Max error 2.1e-13 A/s; the threshold is 2e-8 A/s | Igor's `-deriv` waves, series 8 and 9, all 6,000,100 points |
| `FindLevels` | Same count (6656, 816); times within 1.4e-8 s | `_lev` |
| `WaveStats /R` minimum and its location | Locations exact; values within float32 rounding | `_dtb`, `_der`, `_ptb`, `_pk2` for all 1793 events |
| `Smooth /B` bounce ends on a short piece | Exact locations | the 2020 per-event chunk smoothing, same events |
| `FindLevel` forwards and backwards, interpolated | Within 1e-6 relative | FWHM and 10–90 decay of all 1793 shared events |
| `area` | Hand cases only | the area window changed since 2020, so no oracle yet |

**Why the derivative is not bit-exact.** The derivative subtracts nearly equal
neighbouring smoothed values, which magnifies any last-bit difference in the
box average about a hundredfold. Igor's box average lands on a different float32
in about 57% of points than every summation tried:

- double sum then divide, and double sum times 1/n;
- float32 accumulation;
- running sums in double and in float32;
- per-sample weights in double and in float32;
- centre-out and reverse summation order;
- Kahan summation;
- and for the difference: /(2dx), ×(0.5/dx), /dx/2, and a float32 dx.

No variant got past 44% exact. The residual is five orders of magnitude below
the threshold and moves crossings by less than 1e-7 s, so it changes no event.
If bit-exactness is ever needed, a fresh oracle from Igor with the smoothed
intermediate saved would settle it.

**Range rule.** `WaveStats /R=(x1,x2)` and `Duplicate /R` round each end to
the nearest point and include both. This is not in Igor's reference text; the
per-event checks above establish it.

## Detector

`src/core/detect.oracle.test.ts`, current detector against the 2020 results:

- **Events.** Series 8: the same 1610 events. Series 9: all 183 of Igor's plus
  2 more, at 21.3156 s and 41.8795 s. Both pass the 2020 criteria when those
  are recomputed, and one is a -317 pA action current, so they were most likely
  deleted by hand in Cerebro. Unproven; pinned in the test.
- **Shared measurements.** Derivative peak and its time, peak and its time,
  amplitude, FWHM and 10–90 decay agree for every shared event.
- **Changed on purpose since 2020, not compared.**
  - Area: the window is now the raw 50% rise to the smoothed 50% fall. The two
    versions give answers about 2% apart.
  - `_t50r`: in 2020 it stored where the 50% crossing fell in a trace already
    aligned on that crossing, a near-zero leftover. It is now peak time minus
    the 50% rise crossing.

**Not yet validated against Igor:** the current detector end to end,
including area, rise time and the average-list codes. This cell cannot show
that, because it was detected by the 2020 code.

It does not need an Igor run. The lab's Dropbox holds experiments detected with
today's code, and [oracle-data.md](oracle-data.md) lists them: `20220126a` for
loose patch (with its raw `.dat`) and `td jenn psc analysis v3` for PSCs. Two
cautions for those files, both from oracle-data.md: they come from the AGG
Events panel, which stores a second set of settings per confirmation step, so
the settings behind each series have to be established rather than assumed; and
events may have been added or deleted by hand.

Also not yet validated, and with candidate data now identified: passive
properties, AP analysis, voltage-clamp kinetics. OCVM has raw data but no Igor
output anywhere, so it is the one feature that still needs Igor to be run once.

## Smart concatenate: exact

`src/core/smartConc.ts` ports `smartConc` (`JP_smart_conc_vAGG.ipf:28`): event times, gap outline, durations and
gap lists. `src/core/smartConc.oracle.test.ts` runs it against Igor's own `_sct` waves, taken from the lab's
experiment files by `tools/pxp_sct.py --oracle` (cases go in `data/oracle/smartconc/`, never committed).

Measured 2026-11-11 over the 30 experiment files in `data/lp/` and `data/backup pxp/`:

- 57 cases, 79 series, 15,133 events, 22 gaps between series, 5 series without events. 6 cases join several
  series; the largest is `20260115a`, 5 series and 4,987 events.
- **Event times: every value identical to Igor's**, as float64, or as float32 in the 47 cases from older
  experiments where Igor's `_sct` took that type from its first `_ptb`.
- **Total, recorded and gap durations, and each gap's start and end:** equal to the wave note, which holds 5
  significant digits (`num2str`).

What is inferred rather than read: **which series Igor concatenated.** Igor does not store the selection. The
tool takes the series whose shifted peak times are all in `_sct`, and settles series without events by the
note's recorded duration. So membership is not an independent check, and neither is the recorded duration in the
5 cases with event-less series. The offsets, the order, every time, the total duration and the gaps are.

Not covered: 49 of the 106 `_sct` waves found have no usable inputs beside them (the `_ptb` copies in
`root:SCIW` are missing or were changed after the concatenation), so they make no case. 

### The cut-out events and the histogram: not validated

`src/core/concView.ts`, used by the app's smart-concatenate page. Written from the Igor code, tested by hand
(`concView.test.ts`), with no Igor output to compare with.

- **Cut-outs** follow `smartConc`: the trace from "before" to "after" the peak, minus the mean of its first 0.5 ms.
  Igor blanks each cut-out's first point so its graph does not join the events; here every point is kept.
- **Bins** follow the panel's `Histogram /B={0, binsize, ceil(duration/binsize)}`, 120 s by default. The panel
  highlights bins that intersect a gap; here a bin is marked when part of it was not recorded, and the time recorded
  in each bin is worked out as well. Igor's exact rule for which bins it highlights was not ported line by line.
- The stored `_scx` and `_scy` waves in the lab's experiments could serve as an oracle for the cut-outs. Not done.

## The loose-patch pipeline: compared by hand, no test yet

`scripts/lp.ts` chains the reader, the detector and smart conc. One comparison against the lab's own output was
run on 2026-11-11, at `2d5b37f` plus the uncommitted pipeline. It is a measurement, not a test in the suite, and
it does not establish that the detector reproduces the lab's detection:

- Data: `20260121a.dat` and `20260121b.dat` (20 kHz, label "LP 60min"), against the lab's `data/lp/20260121.csv`
  (columns `20260121a_sct`, `20260121b_sct`).
- That CSV holds 6 significant digits, so a time past 1000 s is known to 5 ms only. A match means "within that
  rounding".
- With `lp3.ibt` unchanged: 2,159 and 139 events; the lab has 3,853 and 10,279. Every one of the 2,159 is in the
  lab's list at the same time, across the 372 s offset between series 1 and 2.
- With `lp3.ibt`, peak threshold 20 pA and derivative threshold 10 pA/ms: 3,840 of the lab's 3,853 and 10,261 of
  its 10,279 are found (99.7% and 99.8%), with 112 and 1,016 further events the lab does not have.

What this shows: the detector at 20 kHz finds the lab's events at the lab's times. What it does not show: the
settings the lab used (the two overrides were found by trying four combinations, not read from the experiment),
which series the lab included, or which events were removed by eye. The experiment files hold per-series `_ptb`
waves and the stored settings; a detector oracle at 20 kHz should be built from those.

## The lab's exported CSVs are rounded

Every loose-patch CSV in `data/lp/` (24 files) was saved from Igor with 6 significant digits. Measured on
`20260115a` against the `_sct` wave in `20260115.pxp` (4,987 events in both): largest error 0.05 ms below 100 s,
0.5 ms from 100 to 1000 s, and 5.0 ms past 1000 s (3,288 events, mean 2.5 ms). Intervals past 1000 s are off by
up to 9.75 ms. `tools/pxp_sct.py FILE.pxp -o out.csv` writes the stored wave with every digit. Of the 56 `_sct`
columns in those CSVs, 51 have a wave in an experiment file that rounds to exactly the CSV; 4 were superseded by
a revised export; 1 (`20240814a`, 2,805 events) is no longer in its experiment file (586 there now).

## Known Igor behaviours kept, and one not kept

Kept, because results depend on them:

- The first threshold crossing is always examined (Igor's loop is do-while).
- The spacing rule updates its reference time for every event that passes the
  feature tests, including the ones it then drops for spacing.
- An event with no 50% rise crossing has NaN area and fails any non-zero area
  threshold.

Not kept: **Igor's clock.** Igor prints each sweep's time of day 6 h 28 min 16 s early (23,296 s): it applies the
MacOS recipe from HEKA's `TimeFormat.txt` to files written by Windows PatchMaster. `wallClock()` still reproduces
Igor's printout, because the `TIME` wave note is its oracle. `acquisitionClock()` follows HEKA's Windows recipe and
is what the pipeline reports. Evidence, 2026-11-11: in `20260121a`, `20260225a` and `20250826a` the last series
ends 2, 9 and 0.5 minutes before the file's modification time by the Windows recipe, and 6.5 hours before it by
Igor's. Checked against the imaging clock on 2026-11-11: 39 of 45 senktide/TTX recordings pair with a loose-patch series to
within a few seconds by the Windows recipe ([spike-file.md](spike-file.md), "Checking `t = 0` against the imaging clock"). Times between series
are unaffected: only the absolute time of day moves.

Also not kept: when the last crossing is skipped over, Igor wrote decision 7 one past
the end of its decisions wave. Igor clamps that write onto the last crossing,
which overwrote a real decision. Only the per-crossing decision summary is
affected.

## The average event: Igor's validated; the viewer's, Igor's when aligned on the max rise

`igorAverageEvent` (`src/core/average.ts`) is `recalculateAverages5` read from the Igor code (`psnsnav3_2maxrise.ipf`,
`addEventToAvg` as revised 2024-05-18): each event with an average-list code above 0 is cut from 20 ms before to
100 ms after its derivative peak, re-aligned on the extreme of that cut's own derivative (differentiated, box 3,
within one window search), cut again, its mean raw baseline taken off, and the cuts summed point by point and divided
by their number. It agrees with Igor on five PSC series ("The current detector on PSCs" below). The 9 % miss of 2026-11-13 on `20260303a`
came from aligning on the peak; that series has not been tried again.

The viewer's average (`averageEvent`) lines events up on a choice of three (Tony, 2026-12-10): the peak, the 50%
rise crossing, or the max rise. The max rise is Igor's alignment and baseline, through the same function
(`igorRealign`) that `igorAverageEvent` uses, and a hand test shows it equal to `igorAverageEvent` when the window is
the trace offset and duration. Two differences remain, neither checked against Igor: the viewer averages over the
review grid's window, and in float64 where Igor rounds to float32. The peak and 50% rise alignments are not Igor's,
and the panel's title says so.

## Adding an event by hand: validated

`src/core/addEvent.ts`, a port of `addEvent` (`1_AGG_derivDetectOuterProcs.ipf:263`, coding-project `97e5561`).
Checked against nine events added by hand in Cerebro on Jenn's PSCs (`detect.psc.oracle.test.ts`, "The current detector on PSCs" below):
for each, a click in the window search after its derivative peak gives Igor's event, all 21 measurements agreeing.
`addEvent.test.ts` keeps its hand-worked cases. For an event detection also finds, every measurement but the derivative
value is identical to detection's; the derivative value differs by about 5e-13 relative, because Igor reads it as
`deriv(dPeak_time)` at a time rounded to the sample grid in floating point.

## Review: turning events down, the fixed y scale, adding on a stretch of trace: not Igor's

`src/core/review.ts`. Turning an event down leaves the same list Igor's delete would, but keeps the event so it can
be restored; there is nothing of Igor's to compare with. The fixed y scale (95th percentile of the series'
amplitudes) is new and has no Igor counterpart.

In the app a missed event is measured by `addEventInSeries`, which runs `addEventAt` on about a second of trace
either side of the click instead of the whole series. `review.test.ts` checks it against `addEventAt` on a whole
synthetic 20 s trace: peak time, derivative time, baseline window, peak, baseline, amplitude and derivative value
are identical to the bit; the interpolated crossing times agree within 1e-11 s. Only the peak time reaches the
spike file. This is agreement with the port, not with Igor; the section above still applies.

## Following the trough past the peak search window (lp4): not Igor's

`followTrough` in `src/core/detect.ts` (the setting `followTrough_ms`; `presets/lp4.json` is lp3 with it at 1 ms;
Tony, 2026-12-04). A measurement, not a detection: the events and every decision are Igor's. Igor takes an event's
peak as the extreme of the smoothed trace within one peak search window of the derivative peak. When the trace is
still going deeper at the window's end, this walks on until it stops getting deeper, at most the setting's length
further and never past the next event's derivative peak, and takes that point if it is deeper than the window's
extreme. (Applied inside detection instead, it let crossings pass the peak threshold that Igor's search turns down:
7 new events in 4 series of the focus cells, one of them a second event on one spike.) Nothing of Igor's to compare
with. With the setting at 0 or
absent (every .ibt, every file saved before it existed) the detector is Igor's and the tests above still hold:
`followTrough.test.ts` checks the walk on hand cases and a synthetic spike whose trough lies past the window (lp3
-120 pA at the window's end, lp4 -147 pA at the trough). `scripts/remeasure-trough.ts` checks, series by series,
that lp4 gives the same events as lp3 (same derivative peaks) before it writes anything; on the 77 focus cells it did. The setting cannot be written to an .ibt.
`scripts/remeasure-trough.ts` moves saved cells' events to the peak it finds, keeping the same events and review.

## The current detector, end to end, at 20 kHz: validated

`src/core/detect.20khz.oracle.test.ts`, against cell `20260115a` in `/Richard DeFazio/data/lp/20260115.pxp`
(1.2 GB, Dropbox content hash `658b6401…`, saved 2026-01-16). Five "LP 60min" series, s2 to s6, 57 million
samples at 20 kHz, 4,987 events as Igor stored them. The raw sweeps are the float32 waves inside the experiment,
so this checks the detector and not the PatchMaster reader. Igor's detection code was last changed on 2025-10-13
(coding-project `fe51f12`), before the experiment was saved. This is the check the "Detector" section says was
missing: area, rise time and the average-list codes are now compared.

| What | Agreement |
|---|---|
| Threshold crossings (`_lev`) | Same count in every series (1204, 5260, 6800, 42, 6610); times within 1e-7 s |
| Events | All 4,987 of Igor's are found, matched on peak time |
| Derivative peak time (`_dtb`) | Identical for 4,982. One sample (50 µs) apart for 5: a near-tie between two derivative samples breaks the other way, because the box average is not bit-exact |
| Peak time, baseline and its window | Identical |
| Derivative peak, peak, amplitude, p10/p50/p90, **area** | Within 1e-5 relative (worst 2.7e-6, the derivative peak; area 3.7e-7) |
| **Rise time** (`_t50r`), every crossing time, FWHM, 10–90 decay | Within 1e-9 s (worst 5.7e-10 s) |
| Intervals (`_ptb_backInt`, `_ptb_forInt`) from Igor's own event list | Identical |
| **Average-list codes** (`_avel`) | Identical; every code in this cell is automatic (0 or 1), so the hand-set codes are not exercised |

**The settings had to be established, and one differs from the file.** The experiment keeps DetectPanel0's settings
as root variables, which hold what the panel showed at saving. The file says the derivative threshold is 50 pA/ms.
Igor's stored derivative, read at Igor's stored crossing times, is -7.5e-8 A/s in all five series, and at 75 pA/ms
the port finds exactly Igor's crossings; at 50 it finds 2 to 10 times as many. So detection ran at 75. Pre-smooth 5,
derivative smooth 1 and peak smooth 3 are confirmed by the stored `-deriv` and `-smth` waves. Window search 2 ms,
baseline offset 2 ms and duration 5 ms and trace duration 20 ms are taken from the file and borne out by the
measurements. Peak threshold 25 pA and area threshold 0 are taken from the file and are not established.

**171 events the port finds and Igor's lists do not hold** (20, 77, 51, 2 and 21 per series, 3.3%): events deleted
in review. An experiment keeps no record of deleted events, so every reviewed recording would show some; this one is
listed only because it is the oracle. They look like what a reviewer deletes (2026-12-10): half as wide as the events
kept (median 0.15 ms at half amplitude against 0.25 ms), mostly single sharp downward spikes without the upswing that
follows a kept event, some artifacts in both directions, one saturated. Pinned in the test so any change shows.

PSCs and a non-zero area threshold: the next section. Outward events: "The detector on outward events".

## The current detector on PSCs, events added by hand and the average event: validated

`src/core/detect.psc.oracle.test.ts`, against `td jenn psc analysis v3.pxp` (Dropbox `/Richard DeFazio/data/backup
pxp/jenn pscs/`, 239,433,854 bytes, content hash `38b0dc31…`, saved 2025-08-18): Jenn's voltage-clamp PSCs, five
3-minute series at 20 kHz (`20221004i` s6, s8, s10; `20220719e` s7, s9), 224 events as Igor stored them, the raw
sweeps the float32 waves inside the experiment. Settings as the file's DetectPanel0 keeps them, borne out by the
results: pre-smooth 11, derivative threshold 20 pA/ms, peak threshold 15 pA, **area threshold 10 pA·ms**, trace
duration 100 ms and offset 20 ms. Igor's code at the save: the detection files of coding-project `6a852fd` (branch
`tdHastyFixes`, 2025-08-15). They differ from `master` (`65e61e9`) in the peak test, which there also asks that the
peak lie beyond the baseline; with a threshold of 0 or more that follows from the first condition, so both give
these results. `fe51f12` (2025-10-13) only stops a crash when there are no crossings.

| What | Agreement |
|---|---|
| Threshold crossings (`_lev`) | Same count in every series (154,812, 139,358, 143,998, 243,938, 245,838); times within 1e-7 s |
| Events found by detection | All 215 of Igor's that detection makes, matched on peak time |
| **Events added by hand** in Cerebro | 9. Each is what `addEventAt` gives for some click within the window search after its derivative peak. Detection turned down every crossing before each one: 8 fail its peak or area threshold (one is −11 pA), and one (`20221004i` s8, event 21) is a second event 2.7 ms into the tail of the one before, turned down as too close to it |
| Every stored measurement, both kinds (21 waves) | Values within 1e-5 relative (worst: the derivative peak, 4.7e-6; area 7.4e-6); crossing times within 2e-8 s (worst: a 50 % fall crossing on a slow decay, 1.3e-8 s, 1/4000 of a sample; the rest under 1e-9 s) |
| Intervals (`_ptb_backInt`, `_ptb_forInt`) from Igor's own list | Identical |
| Average-list codes (`_avel`) | The automatic ones (0, 1) identical; **hand-set codes** counted: 3 accepted by hand (2), 42 rejected by hand (−2) |
| **Average event** (`_ave`, `_nave`), from Igor's derivative times and codes | Within 2.4e-7 of the average's peak (float32 rounding, not bit-exact) in all five series, 9 to 33 events each, hand-set codes included |

**Seven events the port finds that Igor's list does not hold**, pinned in the test: most likely deleted by hand in
review. Three are a burst within 12 ms at 136.14 s in `20220719e` s9, one there is 0.2 ms wide, and two in
`20221004i` s10 sit at the peak threshold (−15.3 and −19.8 pA).

**Flagged: an event whose baseline lies before the recording.** The seventh, at 0.85 ms in `20221004i` s10: the
recording's first sample jumps (−26 then −48 pA), the derivative crosses at 0.6 ms, and the baseline window
(−6.4 to −1.4 ms) lies wholly before the trace, so its baseline is the first sample alone. Igor reads a range before
a wave's start as its first point, so Igor would very likely have measured it the same way and passed it; whether it
did cannot be told, because it is not in the list. Not changed: a detector change goes to Tony first.

## The detector on outward events: validated against the 2017 code

`src/core/detect.outward.oracle.test.ts`, against `20170810b gaba.pxp` (lab share `R:/Physiology-Moenter_Lab/defazio/td backup 20180226/td backup 20180226 google drive folder mac pro/current manuscripts/gaba glu interaction/`,
59,906,406 bytes, saved 2017-09-18): GABA-A PSCs of cell `20170810b` recorded where they are outward, detected with
sign +1. Four series of 120 s at 10 kHz (s6, s10, s12, s16), 806 events, the raw sweeps the float32 waves inside the
experiment. Settings from the file's root globals: pre-smooth 11, derivative smooth 1, threshold 10 pA/ms, min width
0.5 ms, window search 2 ms, peak threshold 5 pA, peak smooth 3, area threshold 1 pA·ms, baseline offset 2 ms and
duration 5 ms, trace 100 ms with 10 ms offset.

**Igor's code.** The detection file is the same in the snapshots `20170705b` and `20180226` (coding-project branch
`pre-git/td-analysis-igor7`, `2add66c` and `9356f46`), which bracket the save, and differs from the 2020 code of
"The oracle cell" (`458d443`) only in comments and a debug print. So this checks the outward handling against the
2017/2020 detector, as "Detector" does for inward events, and what is compared is what that code shares with today's.
What is particular to outward events is the sign: which extreme of the derivative and of the trace is taken and
which way each threshold is passed. Today's code has not been run on outward events in Igor; inward events are
validated against it end to end, and the sign enters both versions in the same places.

| What | Agreement |
|---|---|
| Threshold crossings (`_lev`) | Same count in every series (1418, 1034, 970, 1022); times within 1e-7 s |
| Events | All 806 of Igor's found, matched on derivative peak time; 8 one or four samples away, where the two derivative samples are equal or within 5e-7 and the last bits pick the other (pinned) |
| Derivative peak (`_der`) | Within 2e-6 relative |
| Peak time, peak, amplitude (`_ptb`, `_pk2`, `_pks`), found the 2017 way | Identical for every event, but one exact tie of two samples in s12 (pinned) |
| The same, found today's way | 30 of 806 peaks move (9, 5, 9, 7): see below |

**Why today's peak differs on 30 events.** The 2017 code cut a 2 ms chunk out of the raw trace from the derivative
peak and box-smoothed the chunk; today's code smooths the whole trace and then searches it. At the chunk's ends the
two smoothings differ, and on these small noisy events (5 to 20 pA) the highest point of the window is often its
first sample. On the 2020 inward events this never happened. A change between versions, not about the sign. Today's way is kept and the 2017 way is
deliberately not offered as an option (Tony, 2026-12-10): smoothing a cut-out chunk gives its first and last samples
values made from points outside the chunk that the smoothing does not see, so the peak depends on where the chunk was
cut and not on the trace. An edge effect in the old code that the newer code fixed, not a choice of method.

**Not compared:** width, 10–90 decay, area, `_t50r`. In 2017 the width was measured on a separate 100 ms cut aligned on
the 50% rise, about a peak searched for in the first 2 ms after that rise, not about the detection peak, and the area
was integrated over that width; today's code measures both from the detection peak. Where the two peaks coincide the
widths agree for 94% of events.

**Events the port keeps that Igor's lists lack:** 36, 35, 39 and 29, pinned. Some fail 2017's area test, which is
not today's; others were deleted in review, which an experiment keeps no record of. Not sorted out: neither bears on
the sign. One of Igor's events (s12, 36.16 s) fails today's peak threshold because of the smoothing above.

## Burst analysis: the detection validated, the AGG panel's own additions not

`src/core/burst.ts`, a port of the AGG VBW panel's detection and analysis (coding-project `97e5561`):
`AGG_getIntervalsInRelationToGaps`, `AGG_burstDetection`, `AGG_vbwDetection`, `AGG_burstAnalysisForBW`,
`analyzeBurstsForCellRegion` and `makeBurstWindowsWave`.

`src/core/burst.oracle.test.ts` checks it against cell `20240827a` in
`/Richard DeFazio/data/lp/20240827/20240827sct.pxp` (2.9 GB, Dropbox content hash `bcb3ff7a…`), under `root:SCIW`:
1,300 events over 70 minutes with one 27 s gap, and a stored sweep of 91 burst windows, 0.10 to 1.00 s.

**The oracle was written by the other Igor routine.** Two Igor routines do this job. The AGG VBW panel (2024) is
what the port follows. The stored output is from `backwardsBanalysis` in `banalysis vAGG.ipf`, which the
smart-concatenate panel's VBW tab runs. Their detection loops are the same, line for line, so the stored output
checks the loop; it cannot check what only the AGG panel does.

| What | Agreement |
|---|---|
| Each event's time to the gap before, to the gap after, and the gap inside its interval (3 waves, 1,300 points) | Identical |
| Bursts, single spikes, flagged bursts, flagged single spikes, at all 91 windows | Identical |
| Mean burst duration, spikes per burst, the three frequencies, mean interval within and between bursts, at all 91 windows | To the 5 significant digits Igor kept (`num2str`) |
| The duration of every burst at every window (`_bds`, 91 waves) | Within 1e-5 s (Igor accumulated in single precision) |
| At the 1.00 s window, the last run: which events start bursts, spikes per burst, which events are in bursts and which are single, every flag, every interval in both lists | Identical |

To reproduce that routine the test gives the port three of its habits as inputs: the gap times and duration as it
held them (the wave note's 5 significant digits, in single-precision waves), its intervals in single precision, and
rates divided by the recorded duration.

**The two Igor routines disagree at one window, and the port follows the AGG one.** The older routine holds its
intervals in single precision (`ts_JPintervalsFromTime`); the AGG panel computes them in double
(`calculateIntervals`). An interval that equals the burst window falls on different sides: this cell has two
intervals of 0.31 s, which are bursts at the 0.31 s window in double precision and are not in single (923 single
spikes against the stored 925). The test pins that this is the only window of the 91 where it matters.
`detectBursts` takes the intervals as an optional argument, as Igor's function does, so either can be reproduced.

Which rule is used is a setting, `intervalPrecision`: `"double"` by default, the AGG panel's and the lab's current
rule; `"single"` reproduces the stored output ([ADR 2026-11-12-0bed](adr/2026-11-12-0bed-burst-intervals-default-to-double-precision-the-lab-s-curren.md), Tony's ruling of 2026-11-12). The test checks
both through `variableBurstWindow`: `"single"` gives the stored single-spike counts at all 91 windows, and the
default differs from them at that one window.

**Not validated**, because only the AGG panel does them and no AGG panel output has been found: summaries over a
region, rates over the region's length, `eventMinBurstWin`, and the window with the most bursts. Those rest on
`burst.test.ts` (28 hand-worked cases). 142 experiments in `data/lp/` and `data/backup pxp/` were scanned by wave
name on 2026-11-11 (by the session on 065); two hold burst output, both from the smart-concatenate panel:
this one and `data/lp/20250723-4/20250724b_24a_23a.pxp`, which has not been used.

Known to differ from Igor on purpose: fed straight from `smartConc`, the port uses the gap times and duration at
full precision, where both Igor routines read them back from the wave note at 5 significant digits. An event
whose distance to a gap is within that rounding of a burst window could be flagged differently.

## Burst analysis, group half, and the imaging windows: the windows validated against interface2, the group half not

`src/core/burstGroup.ts` ports the AGG VBW panel's group outputs (coding-project `97e5561`): `getMaxBW` (each
group's mean of the cells' windows with the most bursts, and the peak of its mean burst-frequency curve),
`updateOutputBurstParamsWaves` (every cell at one window) and `makeOutputRegionsWave` (the region table). They rest
on `burstGroup.test.ts`, hand-worked cases. No Igor experiment holding the panel's group output has been found.

`src/core/timingWindows.ts` ports interface2's `if2_region_windows` and `if2_pair_windows` (`b3b60dc7`), the
analysis windows of the calcium-imaging analysis. `timingWindows.oracle.test.ts` checks them against interface2's
shipped output, copied on 2026-12-03 into `data/oracle/timing-windows/`, and every window agrees to 1e-6 s:

| Shipped file | Windows |
|---|---|
| bugarach senktide/TTX `regions.csv` (2026-09-23, 66 recordings), 20 min | 194 |
| bugarach_eval APV+CNQX then GZ DI and male `regions.csv` (2026-12-02), 20 min | 53 |
| fireflies pairs5 exports, DI 7 and male 6 (interface2 `88aede2b`) | 52 |

`scripts/firing.ts` makes the same check on every run, and stops at a difference.

## Current clamp: AP properties validated for the 2nd-derivative method and the 1st on unsmoothed dV/dt; QC not validated

Added 2026-11-14: `src/core/apQc.ts`, on the page `cc.html`. The list below was written before any Igor oracle; the
oracles that followed are the two "AP properties against Igor" parts further down. Every row of its table says how
far its settings are checked (`igorStatus`).

- **What it is tested against.** Synthetic sweeps with closed-form answers (`src/core/apQc.test.ts`), and model cells
  checked in Chrome (`scripts/synthetic-cc.ts`, `scripts/cc-check.mjs`):
  - R, τ and C are recovered to within 0.1%;
  - a 10 MΩ unbalanced bridge reads 9.6–9.9 MΩ;
  - the rheobase step is exact.
- **The two lab threshold methods** (1st- and 2nd-derivative cutoff) follow `APpropV2_2` step by step, on the Igor ops
  validated above:
  - box2way smoothing;
  - the dV/dt peak taken from the unsmoothed derivative;
  - a backward `FindLevel` to the step onset.

  This makes Igor agreement likely, but it has not been shown. What would show it is Igor's `alldata` tables for a
  cell, with the method that made them known (ADR c89e says why that is hard).
- **Not Igor's methods.** The other three threshold methods (fraction of peak dV/dt, peak of d2, peak of d3) are not
  Igor's. The QC measures are cerebro's own definitions; Igor has current-clamp counterparts that define them
  differently, and none has stored output to check against (see "QC against Igor" below).
- **PatchMaster `.dat` on the page** (`src/core/hekaSweeps.ts`, 2026-12-10). Each current-clamp series of a bundle is
  a record; its sweeps' voltages are the samples `readTraceAsIgorWave` gives (the float32 volts Igor held, the reading
  the detector's Igor oracles check), and each sweep's stimulus is the command built from the stimulus tree, which the
  current monitor checks above ("Current clamp and step families"). `src/core/hekaSweeps.data.test.ts`, on the 13
  `cc-dat` recordings: 81 records, 1,093 sweeps, every command built, no sweep flagged; the voltages and commands are
  those of the reader and the tree, sample for sample; "0 to 50pA" gives the analysis steps of 5 ... 50 pA. Not
  checked against Igor's AP tables: none of these recordings has an Igor experiment, and none of the AP oracle's
  cells has its `.dat` in Dropbox. Not read: the amplifier's stored settings (the bundle's `.amp` tree).
- **The NWB reader is exact.** It agrees exactly with `tools/nwb_icephys.py` on all 11 DANDI 000292 files: metadata,
  flags and every sample (`src/core/nwbSweeps.data.test.ts`). It is a reading check only.
- **The NWB reader agrees with pynwb on four more sets, 2026-11-14.** On every file of 000293 (121), 001261 (152),
  001510 (the 15 downloaded) and 001893 (74), cerebro's page reader gives the same series, sweep numbers, pairing,
  type, unit, conversion, offset, rate, starting time, length and samples (SHA-256 of the float32 values) as pynwb
  4.2.0: 362 files, no disagreement. On a sample of 37 files (all 11 of 000292 and 26 across the four sets) it also
  agrees exactly with `tools/nwb_icephys.py`, flags and notes included. What each set does wrong, and how the page
  shows it: [`2026-11-14-dandi-nwb-quirks.md`](2026-11-14-dandi-nwb-quirks.md). This is a reading check; nothing
  measured on these sets has an oracle.

**NWB reading against pynwb, 2026-11-14.** On all 11 DANDI 000292 files, cerebro's values match pynwb's own
`get_data_in_units()` in all 310 series, with zero difference. Implausible voltages in that set are therefore in the
files themselves, not introduced by cerebro's import.

The four files whose comments give an RMP disagree with their own recordings:

| File | Comment RMP | Recorded level before the step | Stored `gain` field |
|---|---|---|---|
| 18118024 | −59.4 mV | −72.0 mV | 100 |
| 18130014 | −75.2 mV | −106.3 mV | 2000 |
| 18208024 | −63.2 mV | −54.6 mV | 2000 |
| 2018-02-08-0001 | −62.6 mV | −85.0 mV | 2000 |

There is no single scale and no single offset that explains all four. The `gain` field is informational in NWB, and
neither pynwb nor cerebro applies it. The page flags such records ("Checks" in both tables) and corrects nothing.

**AP properties against Igor, 2026-11-14: validated for the 2nd-derivative threshold.**
- **The cases.** The 25 `AP reanalysis files` (Dropbox `data/backup pxp/Jenn data/`, Jenn's cells 2023–24) are
  copied to `data/oracle/ap/`. `tools/pxp_ap_oracle.py` takes from each experiment's command history every AP macro
  run, the sweeps it printed, and the table it wrote (`<first wave>_alldata7`). That makes 45 runs, every one
  `ap2ndDer(10000,0.5,7)`: the 2nd derivative, 10,000 V/s², step onset 0.5 s, box2way 7.
- **The comparison.** `src/core/apQc.oracle.test.ts` (and `node scripts/ap-oracle.ts data/oracle/ap/cases`) measures
  each sweep's first AP with those settings and compares it with Igor's row: 368 APs. The largest differences:

  | Measure | Largest difference |
  |---|---|
  | Threshold | < 1e-6 mV |
  | Threshold time | < 2e-7 ms |
  | AP peak and its time | 0 |
  | Amplitude | < 1e-6 mV |
  | Half-width | < 1e-8 ms |
  | AHP amplitude | < 1e-6 mV |
  | AHP time | 0 |
  | Max dV/dt | 3e-5 V/s, one float32 step |

  This is float rounding, not method.
- **Settled by this.**
  - Igor's `FindLevel /EDGE=1` on the backward search judges "rising" along x, as `igorOps.findLevel` does.
  - `box2way` with an even half (Smooth/B 4, raised to 5) is reproduced.
- **Still not validated.**
  - The 1st-derivative threshold on box2way-smoothed dV/dt, as the current `ap2way` runs it: see the next part.
  - The fraction-of-peak, d2-peak and d3-peak methods: not Igor's.
  - Every QC measure.
  - APs after the first in a sweep, as the AP inspector reads them (ADR
    [7770](adr/2026-11-14-7770-ap-thresholds-are-read-one-ap-at-a-time-in-an-inspector-that.md)). They go through the
    same `apAt` as the first AP, the loop `APpropV2_2` runs over every AP, but the Igor tables in the oracle hold only
    first APs. The inspector's other search starts (the trough after the previous AP, a fixed time before the dV/dt
    peak) and its clip at neighbouring APs are not Igor's.

**AP properties against Igor, 2026-11-14 (later): the 1st-derivative threshold validated on unsmoothed dV/dt; its
smoothed wave validated on its own.** No Igor run of the current 1st-derivative macro `ap2way` exists in any
experiment looked at (below), so the current method is checked in its two parts, not whole.

- **Which code.** `ap_analysis_v1_5.ipf`, `APpropV2_2`. Two generations made the lab's tables:
  - *Old* (`ap()` macro): the computation is the same from coding-project `e1a4d7f` (2021-02-24) through `d117a88`
    (2022-12-13; `git log -L` on the function) to `71f9a78` (2024-06-11). dV/dt is not smoothed (`ap()` passes
    smoothing = 1, and `FindLevel /B=1` averages nothing). The search runs back from the unsmoothed dV/dt peak to
    x = 0. The window about each level crossing is 5 ms before and 10 ms after. The table has 12 columns and no
    threshold time.
  - *Current* (`ap2way`, `ap2ndDer` and the list macros, from `26e000e`, 2024-06-25; the same at `65e61e9` and
    `97e5561`): dV/dt smoothed by box2way(`dsmooth`), the search back to the step onset (`delay`), windows of 10 and
    20 ms. cerebro follows this one.
- **The 1st-derivative cases.** Jenn's original analyses of the reanalysed cells, `Jenn data/<cell>.pxp` in
  Dropbox. 21 hold `ap()` runs (saved 2023-12-07 to 2024-06-05). Three (`20240607a`, `20240607b`, `20240617e`) hold
  none, `20240518a` has no original, and 9 other files looked at in that folder hold none either. All are copied to
  `data/oracle/ap-d1/Jenn data/` and made into cases by `tools/pxp_ap_oracle.py` (47 tables). Each
  run asked for its cutoff and delay in dialogs, so both are read from what the run printed: 1 V/s in every run;
  delay 0.5 s in all but three (0.505, 0.51, 0.6 s). Igor's threshold time is the table's exact peak time plus the
  printed `threshold_time - APloc` (6 significant digits).
- **The comparison.** `node scripts/ap-oracle.ts data/oracle/ap-d1/cases`, and the second suite of
  `src/core/apQc.oracle.test.ts`, measure each sweep's first AP with each run's settings (d1, 1 V/s, box2way 1,
  windows 5 and 10 ms, and the search to the wave's start, as the old code did): **261 APs in 21 experiments**.

  | Measure | Largest difference | Tolerance in the test |
  |---|---|---|
  | Threshold | 1.4e-14 mV | 1e-8 V |
  | Threshold time | 5e-9 s (the printed rounding) | 1e-8 s |
  | AP peak time, half-width, AHP time | 0 | 1e-12, 1e-10, 1e-12 s |
  | Amplitude, AHP amplitude | 1.4e-14 mV | 1e-8 V |
  | Max dV/dt | 3e-5 V/s, one float32 step | 1e-4 V/s |

- **The smoothed dV/dt.** The current code stores `minThreshold`: the minimum of box2way(dV/dt, 7) from the delay +
  0.5 ms to the dV/dt peak. cerebro's same minimum agrees on all 368 APs of the 2nd-derivative cases, within
  1e-6 V/s (float32 rounding of the box average); its time is the same sample in 364 and one sample (50 µs) off in
  4, where two smoothed samples tie to rounding.
- **What is validated, then.** The backward `FindLevel` on dV/dt at 1 V/s, the threshold Vm by interpolation, and
  every measure built on it (1st derivative, unsmoothed); and, separately, the box2way-smoothed dV/dt that the
  current method searches. **Not validated:** a crossing found on the smoothed wave, as `ap2way` with `dsmooth` > 1
  makes it; cutoffs other than 1 V/s. Both would be settled by one `ap2way` run in Igor, saved.
- **The search's end matters for these cells.** Under the old code, 25 of the 246 first APs that come after the
  delay have their crossing *before* the step onset (5 to 60 µs; dV/dt stays above 1 V/s from the onset to the AP).
  The current code, searching only to the onset, finds no crossing for them and aborts; cerebro reports "no
  crossing". The other 15 first APs are before the delay as Jenn set it. With box2way 7, the current setting, the
  minimum smoothed dV/dt between onset + 0.5 ms and the dV/dt peak is above 1 V/s for 254 of the 368 first APs, in
  Igor's own `minThreshold` (above 2 V/s: 167). Every one of these experiments ran `createdataFoldersDCProtocols`,
  so they are most likely dynamic-clamp sweeps, where ADR c89e expects the 1st derivative to fail.
- **Development code, not used.** `jenn3.pxp` and `jenn4.pxp` (Dropbox `jenn thresh/`, 2024-06-11 and 12) hold
  `ap2sweeplist(5,0.5,7 or 1,…)` runs made between `71f9a78` and `2950596`, when that macro ran the 1st derivative
  with `FindLevel /B=10` on the box2way wave. Checked once by hand (not a test): with the extra average taken as
  Smooth/B 11, as the code's comment says, the 6 thresholds of the first series agree with Igor to 1e-9 s at
  `dsmooth` 7 and 1. The tool skips such runs. Also looked at and holding no 1st-derivative run: `xi aps/xi ap.pxp`
  (2024-06-27, all `ap2ndDer`), `jenn thresh/dcpsp vs cc aps.pxp`, `jenn2`, `jenn5`, `test2wayBox` (development
  macros), and the 25 `AP reanalysis files`.

### QC against Igor, 2026-11-14: no oracle exists in the candidates

Rin, τ, C and sag (`passiveQc`) are **not validated**. The candidates named in the earlier handoff do not hold what
they were taken to hold.

- **The `_Rinput` and `_capa` waves are voltage clamp.** They come from `panalSuperFly` (`get_passive_v4_1.ipf`,
  unchanged in substance since `2fa22f7`, 2022-09-08, so current for every experiment below). That routine measures
  each "passive" series: a -5 mV, 20 ms step, averaged over the series (`<series>sw1t1_avl`, 1,200 points at 20 kHz,
  in amperes).
  - `inputresistanceX` gives Rin as -5 mV over the change in holding current. The means are over 10 ms before the
    step and the last 10 ms of it. A t-test failure rounds Rin to the nearest 100 MΩ.
  - `capacitance` is the area of the transient over 7 ms from the current minimum, less the steady state, over -5 mV.
  - These are different measurements from cerebro's current-clamp QC, so they cannot check it. They are an oracle
    for a voltage-clamp passive port if one is ever made: the inputs (`_avl`) and outputs sit side by side.
- **Igor's current-clamp counterparts, none of which left output in the experiments.**
  - `CCcap` (`ap_analysis_v1_5.ipf`, last changed `2c778ed`, 2020-04-24; its runner macro is commented out). Its
    windows are fixed: baseline 0–10 ms, then `exp_XOffset` fitted from 10 to 510 ms on the baseline-subtracted sweep.
    ΔI comes from trace 2. Rin is the fit's asymptote over ΔI; a second Rin is the voltage at 510 ms over ΔI;
    C = τ/Rin. The fit runs over the whole step, sag included. It stores nothing, and prints one line per sweep.
  - `eventM` with `m_rin=1` (`event_analysis v0-2.ipf`), for a -5 pA pulse from 10 to 110 ms inside PSP sweeps. Rin
    is the last 5 ms less the first 5 ms, over -5 pA. τ is the **mean** of the charging fit and the recovery fit
    (`exp_XOffset`, the step and an equal stretch after it).
  - `ccpass` (`psp_measure v3_0.ipf`): Rin only, as above with 20 ms means.
  - `JJ_hyperpolAnalysis.ipf` (`46b5cc5`, 2022-03-15). Raw levels only, no sag ratio:
    - the baseline, the mean of 0.49–0.50 s;
    - the sag peak, the minimum of Smooth/B 9 over 0.50–0.65 s;
    - the steady state, the mean of 0.98995–0.99995 s;
    - the rebound peak, the maximum over 1.0–1.2 s.
  - `returnSag` (`buttfirstprocs.ipf`) is entirely commented out.
- **What was searched.** `tools/pxp_qc_scan.py` reads wave names and the command history. It was run on 43 experiments
  from Dropbox `data/backup pxp/Jenn data/`:
  - the three named candidates, `20231108a`, `20240206h` and `20240416i`;
  - 15 more of the 84 cell files, the smallest;
  - the 25 `AP reanalysis files`.

  The 43 hold the voltage-clamp passive tables of 20 cells, and no output of any routine above: no `pspRin`,
  `pspMemTau`, `ccpassrin`, `sagPeaks` or `hyperpolWaves`, no `CCcap` line printed, and no such call. Their
  histories show only the panel's passive button, the AP macros and Jenn's own dcPSP functions (`analyzeallWaves`,
  `masterdynamicClampPSP_DecayTimeConstant8020`, which are not in coding-project). Copies are in `data/oracle/qc/`,
  never committed.
- **cerebro's definitions differ from every Igor routine above.**
  - The baseline is the last 100 ms before the onset and the steady state the last 100 ms of the step, both found
    from the stimulus, not at fixed times.
  - τ is one exponential from 0.3 ms after the onset to the minimum of a 1 ms box-smoothed trace, so the sag is left
    out (ADR 0b3c). The recovery τ is reported apart, not averaged in.
  - C is τ over Rin from the means, not from the fit.
  - Sag is (steady − minimum)/(baseline − minimum).

  None of this was changed. ADR 0b3c records the τ window as a decision. No Igor routine with stored results defines
  these measures, so there is no spec to correct towards. If Tony wants `CCcap`'s or `eventM`'s definitions, either
  can be added as a named method; neither can be validated until Igor output of it is found or made.
- **Where an oracle could come from.**
  - The other 66 cell files in `Jenn data/`, screened with `tools/pxp_qc_scan.py`.
  - The 2019–2020 data the `CCcap` commits were written for.
  - Running `CCcap` once in Igor on a cell whose sweeps are kept.

## IPFX's threshold: the port matches IPFX 2.1.2 exactly

Added 2026-11-14 (ADR 368f). The `ipfx` method (`src/core/ipfx.ts`) is the Allen Institute's IPFX 2.1.2 rule, not
Igor's. It is checked against IPFX itself:

- **`src/core/ipfx.test.ts`** replays `src/core/ipfx.fixture.json`, which `tools/ipfx_fixture.py` made by running IPFX
  2.1.2 (scipy 1.17.1) on a Hodgkin-Huxley model cell. It covers 3 traces (a step and a dcPSP at 20 kHz, the step at
  10 kHz) under 7 settings:
  - every threshold, peak and upstroke index is the same;
  - each IPFX `ValueError` is raised with the same text;
  - scipy's Bessel coefficients agree to 1e-13, and `filtfilt` to 1e-12.
- **On recordings** (`tools/ipfx_cases.py`, then `scripts/ipfx-compare.ts`), every threshold and peak index of every
  spike was the same in every sweep:
  - the 482 sweeps of the 25 `AP reanalysis files` (`data/oracle/ap/cases`), with filters none and 5 kHz. The 10 kHz
    default raised the same error in all 482.
  - the rheobase sweeps of the 11 000292 cells, at filters none, 4, 5 and 10 kHz. The filters at or above Nyquist
    raised the same error in all 14 runs.

  The first AP's `ipfx` threshold falls on IPFX's sample in all 736 and 30 cases.
- **NaN-padded sweeps** (added later on 2026-11-14). Allen-style files pad each sweep with NaN after the recording ends.
  IPFX given such arrays as they stand loses spikes:
  - with a filter, filtfilt carries the NaN through the whole trace;
  - without one, numpy's argmax takes a NaN as the maximum.

  On 30 step sweeps from 5 DANDI 001893 files (50 kHz), IPFX on the padded arrays found 51 (no filter) and 19
  (10 kHz) of the 74 spikes it finds on the same sweeps cut at their last finite sample. Allen's pipeline reads a sweep
  only to the end of its recording, so the port now does the same by default (`recordedOnly`).
  - Checked against IPFX on the cut sweeps (`tools/ipfx_cases.py`, then `scripts/ipfx-compare.ts`): every threshold
    and peak index is the same in all 60 runs.
  - With `recordedOnly: false`, the port reproduces IPFX on the raw padded arrays: two padded model traces, added to
    the fixture.


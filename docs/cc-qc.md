# Current-clamp checks: what cerebro checks, and where

Every check built for current clamp, for the AP inspector and the take-home (2026-11-15). Keep this up to date when a
check is added, changed or merged. Limits are the preset's (`apQc.ts`, `common.check`) unless a person changes them.

Last brought up to date: 2026-11-15, da-core 844c049.

## On the page (merged)

### 1. When a file is opened

Code: `ccSweeps.ts` `flagsFor`, `nwbSweeps.ts`, `apQc.ts` `importChecks` and `importNotes`.

- **The file contradicts itself.** Voltage stored in mV under "volts", or current in pA under "amperes", judged from the
  sample sizes. The record is named in red until a person chooses how to read it ("as stored mV, pA" and others). Nothing
  is corrected silently (ADR 0b3c).
- **Units and conversion.** A current-clamp response whose unit is not volts; a conversion that does not scale to volts
  or amperes; a stimulus whose unit is not amperes.
- **Pairing a response with its stimulus.**
  - no stimulus with this sweep number;
  - several stimuli sharing one sweep number (none paired);
  - a stimulus paired with no response;
  - a stimulus of the wrong type;
  - stimulus and response differing in sample count or rate.
- **Timing.** No sampling rate; a starting time of NaN.
- **Series that are not current clamp.** Listed, never drawn or measured.
- **NaN or infinite samples.** Counted, drawn as gaps.
- **Voltage out of range.**
  - beyond ±200 mV anywhere;
  - a peak above +60 mV;
  - the level before the step outside −100 to −30 mV;
  - that level more than 10 mV from an RMP written in the file's comments.
- **Nothing to measure.** No current-clamp sweep, or no stimulus on any.

### 2. After Analyse

Code: `apQc.ts` `passiveQc`, `plausibility`; `apQcTable.ts`.

- **Passive QC.** Baseline, steady state, minimum, Rin, τ (and a second τ from the recovery), C, sag ratio, fit R², and
  the bridge at each edge with its own flag.
- **Flags on the analysed AP.**
  - AP peak above +60 mV;
  - amplitude above 150 mV;
  - threshold above −10 mV;
  - a "spike" rising slower than 10 V/s (not an AP);
  - the rheobase sweep's level before its step out of range.
- **Known fault.** On sweeps that end during their step (DANDI 001893: 295 of 1,484 stepped sweeps in 20 cells), the
  step's end is taken as the recording's end, and the recovery τ can read 0.02 ms (7 of 20 cells). Ignore tauOff there.
  The fix belongs to the QC branch below.

### 3. The AP inspector, per AP

Code: `apInspect.ts` `inspectAp`, `ApInspector.tsx` `attentionOf`.

- **Where the AP sits** (`spikeClass.ts`): evoked, after step (rebound), before step (spontaneous), during a negative
  step, or no step. Only evoked APs count for rheobase.
- **Flags on the AP.**
  - peak above a level the person sets (+60 mV to start);
  - threshold above −10 mV;
  - a threshold inside the onset guard, so the stimulus edge may be what was found;
  - no step in the stimulus, so the whole sweep was searched;
  - the method's own note (found nothing, or fell on its window's edge).
- **Needs attention (N).** The methods spread wider than a tolerance (2 mV to start); a method finding no threshold; a
  method with low confidence; any flag above.

### 4. Bridge and series resistance

Code: `bridge.ts`, `BridgeView.tsx`; ADR e12c (addendum).

- **The jump at each edge** of every spike-free hyperpolarising step: mean of 0.08–0.2 ms after the edge minus the mean
  of 0.2 ms before, over the current, in MΩ, with medians. It reads about 1 MΩ high on the model cell (membrane
  charging inside the window).
- **The bridge view (B).** −5 to +20 ms around each edge, so the balance is judged by eye. No verdict is drawn.
- **Rs.** The median onset jump, or a value typed by hand, with its source stated. Threshold and peak are also given
  with I·Rs removed (I at the threshold time).
- **Peak against current.** The first evoked peak per step and its slope in mV/nA. A slope near Rs means the high peaks
  are the bridge.

### 5. The rheobase sweep

Code: `spikeClass.ts` `rheobaseAp`, `isSquare`; ADR ba39.

- **Square steps only.** The last quarter's mean current must be within 20% of the step size of the first quarter's, so
  ramps are left out.
- **A window W** (500 ms to start). Only steps at least W long count, and only an AP within W of the onset.
- **What is recorded.** The page says which sweeps were left out and why. Each copied row carries `step_shape`,
  `rheobase_sweep` and `rheobase_rule`.
- **On 001893** the old rule chose a ramp in 6 of 20 cells; now none.

### 6. The amplifier's own bridge and compensation settings (shown on import for review)

Tony, 2026-11-15: most native ephys formats store the bridge balance and the compensation in current clamp
(PatchMaster `.dat`, Axon `.abf` through the MultiClamp telegraphs, Igor experiments). The NWB `CurrentClampSeries`
holds the same as `bridge_balance`, `capacitance_compensation` and `bias_current`.

Code: `ampSettings.ts`, `nwbSweeps.ts` (`cellFromNwb`), `AmpReview.tsx`.

- **Read on import** from every current-clamp series of an NWB file opened in the page, as stored. An export
  (`.cc.json`) does not carry them, and says so.
- **Shown for review** in the record view and beside Rs in the inspector, with a **reviewed** box kept per file
  (SHA-256) in the browser. The record list marks each file **amp?** until it is reviewed, **amp ✓** after.
- **Each setting is stated:**
  - not stored;
  - not recorded (NaN);
  - its value or range, and how many sweeps;
  - read in MΩ, pF or pA.
- **A value that cannot be in its labelled unit** is said to look like another (e.g. "MΩ stored under ohms"), never
  corrected.
- **The stored bridge balance** is set beside the edge jump measured with it in place (what the balance left).
- **Every copied row** carries `amp_bridge_balance_stored`, `amp_capacitance_compensation_stored`,
  `amp_bias_current_stored` and `amp_settings_reviewed`.
- **Not read yet:** native formats (PatchMaster, ABF) and the Python exporter `tools/nwb_icephys.py`.

What the cleared DANDI sets store (current-clamp series, 2026-11-15):

| Set | bridge_balance | capacitance_compensation | bias_current |
|---|---|---|---|
| 000292 (2018-02-08-0001) | NaN | NaN | NaN |
| 001261 (one file) | 2e7 (20 MΩ, SI) on all 12 | 1e-12 (1 pF) | 1e-11 (10 pA): constant, so perhaps placeholders |
| 001510 (two files) | NaN | NaN | NaN |
| 001893 (one file) | 12.27 on all 44 | 0.20 | −83 to −89 |

001893's values look like MΩ, pF and pA stored under SI units, and are flagged so. On that file the edge jump measured
with the stored 12.27 MΩ balance in place is 0.3 MΩ: the recording was balanced.

## Built, not merged

Both branches wait for review after the take-home.

- **Sweep choice and QC** (`worktree-agent-aa558c9924afccba6`; its decision record, `2026-11-14-6549-current-clamp-sweeps-are-chosen-by-their-stimulus-waveform-a.md`, is on that branch only):
  - **stimulus kind from the waveform:** long or short square, ramp, chirp, noise, hold, test pulse, cut short by NaN;
  - **rheobase from long squares,** with flags for:
    - a late first AP;
    - a coarse increment;
    - an upper bound only;
    - non-monotonic firing;
    - unrepeated APs;
  - **Rin** from the V–I slope over three or more currents;
  - **τ** from 10% of the peak deflection (IPFX), with a τ-ratio flag and a two-exponential check for an electrode artifact;
  - IPFX's sag, and rebound;
  - **a bridge flag** only two uncertainties above the limit;
  - **"ok"** in the table only when every measure was made and passed;
  - model cells with known answers, and a survey over whole DANDI sets.
- **Threshold methods** (`worktree-agent-a63e6f200ba77c5d9`):
  - a noise-adaptive cutoff;
  - confidence grades for each method;
  - smoothing in ms;
  - the eFEL and phase methods.

**Overlap to reconcile:** the bridge measure (`bridge.ts` against the QC branch) and the rheobase rule (`spikeClass.ts`
against the QC branch's `qcChoice.ts` and `apQc.ts` `analyseCell`).

## Checks of the tool itself, not of cells

- **Model NWB files with known answers** (`tools/make_quirky_nwb.py`): true threshold, Rs, rheobase, rebound and
  spontaneous APs, in the storage layout task2 described (`data/fixtures-cc/`, untracked).
- **Synthetic cells** (`scripts/synthetic-cc.ts`) and the browser checks (`scripts/ap-inspect-check.mjs`,
  `scripts/cc-check.mjs`, `scripts/cc-nwb-check.mjs`).
- **IPFX against IPFX itself,** including NaN-padded sweeps (ADR 368f; handoff 2026-11-14-ipfx-nan-padding).
- **NaN padding** (2026-11-15). Each 001893 sweep was read as stored and cut at its last recorded sample: in 20 cells,
  thresholds were identical on all 3,113 APs. The script was a one-off in a session scratchpad, not in the repo.
- **The Igor oracles,** kept as regressions for Igor-compatible settings (ADR 41db): 368 APs on the 2nd-derivative
  method (`APpropV2_2`), 261 on the 1st (`ap()`). See `docs/parity.md`.

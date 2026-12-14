# ADR 2026-11-14-c89e: AP threshold by the first derivative and by the second derivative are two tools, each for its own kind of stimulus

Status: Proposed, 2026-11-14

## Context

The lab's Igor code finds action-potential threshold in two ways. Both are in `APpropV2_2`, `ap_analysis_v1_5.ipf`,
coding-project `master` at `65e61e9` (the 2nd-derivative code arrived in `718bd3c`, 2024-06-14, and `26e000e`,
2024-06-25; every branch updated since carries the same file). A fresh clone of coding-project checks out an old
feature branch whose `ap_analysis_v1_5.ipf` predates both; read `master`.

**First derivative** (the default; macro `ap2way`). dV/dt by `Differentiate`, smoothed by `box2way` (two boxcars in
opposite directions, `dsmooth` = 7 samples in the macros). From the peak of the unsmoothed dV/dt, `FindLevel` searches
backwards to the stimulus onset (`delay`) for the smoothed dV/dt crossing the cutoff; threshold is Vm at that time
(line 808). The cutoff is 1 V/s for GnRH neurons and 2 V/s for others (the macros' prompt text). The same run stores
the minimum smoothed dV/dt between onset + 0.5 ms and the dV/dt peak, with its time and Vm.

**Second derivative** (`use2ndDer=1`; macros `ap2ndDer`, `ap2serieslist`, `ap2sweeplist`). The 2nd derivative is the
derivative of the *unsmoothed* dV/dt, then smoothed once by `box2way`. The same backwards search, rising crossings only
(`/EDGE=1`), at a cutoff of 10,000 V/s² (line 817). This is the method published in Jaime, DeFazio and Moenter 2026
(doi:10.1111/jne.70144); the methods quote and a step-by-step reading of the code are in
[the second-derivative handoff](../handoffs/2026-11-14-ap-threshold-second-derivative.md). Its recordings were
acquired at 20 kHz and filtered at 10 kHz, so 10,000 V/s² was used at 20 kHz. The paper (CC BY) is in Dropbox
`/Richard DeFazio/01-lit/lit/`.

**Sampling rate.** `dsmooth` counts samples, not time: 7 samples is 0.35 ms at 20 kHz and 0.7 ms at 10 kHz. Neither
cutoff was stated for any other rate, and the 2nd derivative, taken from unsmoothed dV/dt, is the more sensitive to
the rate.

**Third derivative.** Computed and drawn (the red "3rd der" axis) but never used for a threshold. Its peak time is
computed and unused, and aligning cut-out APs on it is a commented-out option (line 900). `secondThresher` (line 1784)
cites "BUZSACKI THIRD DERIVATIVE! Neuroscience Vol. 105, No. 1, pp. 121, 2001"; its 3rd-derivative search (line 1868)
searches the 2nd derivative by a copy-paste slip, and its result is unused.

**Why the second method exists.** In dynamic clamp, a dcPSP drives Vm up fast enough that dV/dt stays above 1 V/s from
the dcPSP onset to the AP. The backwards search then finds no crossing, and Igor calls `abort`, ending the whole batch
(line 814). The 2nd derivative stays near zero through that steady rise and turns sharply up at AP onset. Tony's
demonstration, 2024-06-14, in Dropbox `/Richard DeFazio/jenn thresh/` (not synced to the laptop; reach it through the
Dropbox connector or the web):

- `cc comp.pdf` (saved 20:10 UTC): an AP during a current step and an AP during a dcPSP, aligned on detected threshold
  at t = 0, with 1st, 2nd and 3rd derivatives and the cutoffs drawn. During the dcPSP, dV/dt is 3 to 7 V/s for the 4 ms
  before the AP.
- `dcpsp vs cc aps.pxp` (240 MB, saved 20:11 UTC, ten minutes after the release commit): almost certainly the
  experiment the figure was made from. Not yet opened.
- Copies of those two files, made 2026-11-14 so they can be found:
  `/Richard DeFazio/darkroom/cerebro/2026-11-14_ap-threshold-dcpsp-1st-vs-2nd-derivative/`. The originals stay where
  they were.
- `5nS10ms.pdf`, `10ns10ms.pdf` (2024-06-12): cell `20240509f`, dcPSPs of 5 and 10 nS for 10 ms, dV/dt 2 to 4 V/s from
  onset to AP. `Layout0.pdf` is the 10 nS figure again. The recording, `20240509f.dat`, is in the same folder.
- Likely 2nd-derivative analyses: `/Richard DeFazio/data/backup pxp/Jenn data/AP reanalysis files/`, 25
  `<cell>AP.pxp` saved 2024-06-25 to 2024-07-11. Not yet opened; which method made them is unconfirmed.

**What Igor's results do not record.** The results table is named `<wave>_alldata<dsmooth>`: it records the smoothing,
not the method and not the cutoff. A table made by either method has the same columns and the same name, and a run of
the other method at the same smoothing overwrites it.

Tony, 2026-11-14: "the decision to resolve is when 1st or 2nd deriv methods are appropriate. both should be flagged for
port to cerebro, but probably as separate tools vs one function with two very different outputs and contexts".

## Decision

Proposed; the open questions below are Tony's.

- Both methods are to be ported. Each is its own tool: its own function, its own settings (with the cutoff in its own
  unit, V/s or V/s²), and results that name the method. Not one function with a switch, as in Igor.
- Where each applies:
  - **First derivative**: APs whose rise to threshold is slower than the cutoff, chiefly current steps. This is the
    lab's standard measure (1 V/s GnRH, 2 V/s others).
  - **Second derivative**: APs on a stimulus that itself drives dV/dt above the cutoff, chiefly dcPSPs in dynamic
    clamp.
  - **Spontaneous APs**: neither is chosen in advance. The person sees both assessments of the same APs side by side
    and decides which to use (Tony, 2026-11-14). `APpropV2_2` searches back to a stimulus onset, which spontaneous APs
    lack; where the backward search stops for them is still to be settled (open question 6).
- Smoothing and cutoff are set by the person for the cell type under study, for both tools. KNDy, AVPV kisspeptin
  and GnRH neurons are the common ones now, and their APs differ (Tony, 2026-11-14). Settings saved for a cell type
  are presets the person picks and sees, as detection presets are; none is applied silently.
- The test between them is the one Igor fails on: whether smoothed dV/dt falls below the cutoff between the stimulus
  onset and the dV/dt peak. The first-derivative tool reports an AP where it does not as "no crossing", per AP, and
  the run continues. It does not stop, and it does not fall back to the second derivative on its own.
- The third derivative is not a threshold method in the Igor code and is not ported as one unless Tony decides
  otherwise.
- Each tool's settings give the smoothing in samples and the sampling rate the cutoff was set for, and a result
  records the recording's rate.
- Each is ported from `master` and checked against Igor's output before any claim of agreement
  ([Igor's code is the spec](2026-11-11-17d6-igor-s-code-is-the-spec-and-igor-s-own-output-is-the-test.md)). Neither has
  an Igor oracle yet.

## Consequences

- Threshold voltages from the two methods are different measures, and comparing them across cells analysed by different
  methods needs care. A result carries its method and cutoff
  ([results carry their settings](2026-11-11-aec6-detection-has-no-default-settings-and-results-carry-the-sett.md)).
- Igor tables in Dropbox do not say which method made them, and the `dd…`/`ddd…` waves do not either: every run makes
  them, whichever method it uses (lines 726–745). To use a table as an oracle, the method must be inferred by
  recomputing both thresholds and seeing which the stored times match, from the history in the experiment's command
  log if it kept one, or by asking Tony.
- Before the second-derivative port is trusted, settle the two Igor questions listed in
  [the second-derivative handoff](../handoffs/2026-11-14-ap-threshold-second-derivative.md): what `FindLevel /EDGE=1`
  means on a backward range, and what `Smooth/B` does with an even count (the 4-point half of `box2way` at
  `dsmooth` = 7, which affects the first-derivative tool too).

Open questions for Tony:

1. Did you ever use the 3rd derivative to set threshold? If so, the code is not on coding-project `master`.
2. Is the second derivative also right for other fast stimuli (short, strong current injections, synaptic stimulation),
   or only for dcPSPs?
3. When both methods would work on an AP, is there a preferred one, or should a cell be analysed by one method
   throughout?
4. ~~Is 10,000 V/s² the cutoff for all cells?~~ Answered 2026-11-14: no; smoothing and both cutoffs are set per cell
   type (Decision).
5. When the first-derivative tool finds no crossing, should it list those APs and suggest the second-derivative tool?
6. For spontaneous APs, where should the backward search stop: the previous AP, or a fixed time before the peak?
7. Should the smoothing be set in samples (as Igor does) or in milliseconds, so that a cell type's preset means the
   same at 10 and 20 kHz?
8. What starting presets should KNDy, AVPV kisspeptin and GnRH neurons have, and from which recordings?

## Later on 2026-11-14: built

Tony asked for the tools now: open a folder, view, take the sweep with the smallest current that has an AP, and
measure AP properties with "1st deriv threshold set by human, 2nd deriv threshold set by human, others?". They were
built on `cc.html`, in `src/core/apQc.ts`. The changes to the decision above:

- **The methods are side by side in one tool.** They were planned as separate tools. They are one analysis that
  computes each method a person switches on, with the results side by side. Each table column names its method and
  cutoff. One method, chosen by the person, is the reference for amplitude, half-width, AHP and latency. None falls
  back to another.
- **Three methods beyond the lab's two**, as options. None is in the lab's Igor code:
  - a fraction of the peak dV/dt (the Allen Institute's style);
  - the peak of the 2nd derivative (Sekerli et al. 2004);
  - the peak of the 3rd derivative (Henze & Buzsáki 2001, the paper `secondThresher` cites).

  This reverses "not ported unless Tony decides otherwise": Tony asked for others.
- **Found while building: on a dcPSP the backward search usually does find a crossing.** dV/dt rises through the
  cutoff just after the stimulus starts, which gives a threshold at the stimulus onset rather than "no crossing".
  A crossing within a set time of the onset (1 ms in the presets) is now reported with a note saying so. The
  synthetic dcPSP test (`apQc.test.ts`) shows the 2nd-derivative method finding the AP on the same trace.
- **Answered by the oracle tests.** Igor's `Smooth/B` raises an even count to the next odd one
  (`igorOps.smoothBox`, from igorOps.oracle.test.ts). So `box2way` at 7 samples is 3 then 5.
- **Still open.** Whether `FindLevel /EDGE=1` judges rising in x or in the search direction: `igorOps.findLevel`
  judges it in x, as measured against Igor for the detector.

Then, the same evening, the oracle:

- **Which method made the stored tables.** All 25 `AP reanalysis files` were made by `ap2ndDer(10000,0.5,7)`, read from
  each experiment's command history, so they are 2nd-derivative analyses. This answers the question in Consequences
  without recomputing: the history says which macro ran.
- **Agreement.** cerebro's 2nd-derivative threshold and every AP measure built on it agree with Igor to float rounding
  on all 368 APs (docs/parity.md).
- **`FindLevel /EDGE=1`.** Judged along x; settled by that agreement.
- **Still without an oracle.** The 1st-derivative method (`ap2way`), and the QC measures.

Later still, a 1st-derivative oracle (docs/parity.md):

- **From the old macro.** No `ap2way` run was found in any experiment looked at. Jenn's first analyses of the same
  cells ran the old macro `ap()` (APpropV2_2 as at `d117a88`: 1 V/s, dV/dt unsmoothed, search back to x = 0).
  cerebro's 1st-derivative threshold, set to match, agrees with them to float rounding on 261 APs in 21 cells. The
  box2way-smoothed dV/dt the current method searches agrees on its own (368 APs, `minThreshold`).
- **Not yet shown.** A crossing found on the smoothed dV/dt, as `ap2way` makes it; one saved `ap2way` run would show it.
- **For the Decision.** On these cells, the current method's search, which stops at the step onset, finds nothing for
  many first APs: by Igor's own `minThreshold`, box2way-7 dV/dt stays above 1 V/s from onset + 0.5 ms to the AP in
  254 of 368. The old code's longer search found a crossing just before the onset for 25 of 246.


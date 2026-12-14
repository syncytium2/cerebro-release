# ADR 2026-11-14-7770: AP thresholds are read one AP at a time in an inspector that uses the page's threshold code and shows every setting

Status: Proposed, 2026-11-14

## Context

The current-clamp page measured only the first AP of the smallest step that has one
([ADR c89e](2026-11-14-c89e-ap-threshold-by-the-first-derivative-and-by-the-second-deriv.md)). Tony reads ground-truth
AP thresholds by eye, under time pressure (a timed take-home on public NWB files): for each AP he chooses the threshold
tool that suits it (1st derivative, 2nd derivative, others), adjusts its parameters while watching the derivatives, and
reads the threshold off. He then has to state each value in a write-up with what made it.

The 2nd-derivative threshold in `src/core/apQc.ts` agrees with Igor's `APpropV2_2` on 368 first APs
(docs/parity.md). Any second implementation would lose that.

## Decision

- **An inspector view on the cc page** ("Inspect APs, one at a time"), in its own component
  (`src/app/cc/ApInspector.tsx`) and core module (`src/core/apInspect.ts`). It works on records as soon as they are
  opened; it does not need Analyse.
- **One threshold implementation.** `firstAp` became `apAt(v, step, settings, crossings, k, options)`, and `firstAp` is
  `apAt(…, 0)` with no options, unchanged (the Igor oracle still passes to the same rounding). The inspector calls
  `apAt` for AP k. `derivatives()` makes the waves the methods search, and the inspector draws those same waves.
- **Any AP of any sweep.** APs are rising crossings of the AP level within the step, as `APpropV2_2` loops over them
  (line 763). A sweep whose stimulus has no step is searched whole, with a flag saying so.
- **What Igor does not decide is a visible setting**, in the panel above the plots:
  - *Search back to*: the step onset (Igor, for every AP; the starting choice), the trough after the previous AP, or a
    fixed time before the dV/dt peak.
  - *Clip at neighbouring APs* (starts on): the peak window (Igor's −10/+20 ms about the crossing) is kept between the
    troughs that separate the AP from its neighbours, so a taller AP within the window is not taken for this one. Igor
    does not clip; for a first AP it changes the result only when another AP lies within 20 ms after it.
  - *Flag peak above* (starts at +60 mV). The trace is never clipped: the y axis autoscales to what is in view, so a
    +200 mV peak is drawn whole, ringed in red, and flagged.
  - Every threshold setting of the page (cutoffs, fraction, box2way samples with their duration at the recording's
    rate, the d2max/d3max window, AP level, onset guard). The inspector starts from the page's settings if chosen,
    otherwise from the "Lab, other cells (2 V/s)" preset, named in the panel. Nothing is hidden.
- **Each AP is shown on one time axis**: Vm, dV/dt (raw and smoothed) with the d1 cutoff, d2V/dt2 with the d2 cutoff,
  d3V/dt3 on request, and the phase plot of the view. Every method's threshold is marked; the method being read is
  ringed and ticked. Changing a setting redraws at once and keeps the zoom; moving to another AP resets the view.
- **Copy states the value in full.** One click (or C) copies the chosen method's threshold as `field<TAB>value` lines:
  the threshold and its time, the method and every parameter it depends on, file and SHA-256, record, sweep index,
  sweep_number, series, AP index of N, peak time and voltage, step, sampling rate, the reading and the units,
  conversion and offset as stored, the other methods' values, flags, how far the method is checked against Igor,
  cerebro's version and commit, and the time read. The same record joins a list of APs examined (one row per AP and
  method; a second copy replaces the row), which copies as TSV and saves as CSV with a provenance line.
- **Keys**: ← → AP (on into the next or previous sweep with APs), ↑ ↓ sweep, [ ] record, 1–5 method, C copy,
  Z back to the AP's view. The record view keeps its own keys. (Extended by ADR e12c: N, R, S, M, D, ?; 1 to the number
  of methods.)

## Consequences

- Thresholds of APs after the first, and any read with the search start or clip changed, have no Igor oracle: the
  Igor tables in `data/oracle/ap` hold only first APs. The copied text says so (`against_igor`).
- ~~The list lives in the page (and in the tab's session storage); closing the tab without saving loses it.~~
  Superseded by [ADR e12c](2026-11-14-e12c-the-ap-inspector-keeps-its-list-by-file-sha-256-in-the-brows.md): the list is
  keyed by file SHA-256, kept in the browser's localStorage and written to a file as it grows.
- `apAt` takes a `clip` and `searchFrom`; the cell analysis and the oracle use neither, so their results are
  unchanged.

# ADR 2026-11-14-e12c: The AP inspector keeps its list by file SHA-256 in the browser and in a file as it grows, and steps by key to the APs that need a person

Status: Proposed, 2026-11-14

## Context

Tony will use the AP inspector ([ADR 7770](2026-11-14-7770-ap-thresholds-are-read-one-ap-at-a-time-in-an-inspector-that.md))
in a timed take-home: open public NWB files, step to APs, pick the threshold method that suits each by eye, adjust
it, and copy the value with its provenance into a written derivation. Time is short and a lost result is costly.
The first version had four faults:

- The list of APs examined lived only in the tab's sessionStorage. Closing the tab without "Save CSV" lost it.
- A reload carried rows from one data set into another: rows were not tied to the files they came from.
- The left panel showed the record view's keys while the inspector was open.
- The inspector stayed mounted, hidden, in the other views. It counted the APs of every sweep on every record change
  there, and its hidden canvases were the first `canvas` on the page, so `scripts/cc-check.mjs`, waiting for "a
  canvas", waited for a hidden one and timed out before its first picture.

## Decision

- **The list is keyed by content.** A row's key is the file's SHA-256, the sweep index, the AP index and the method
  (`src/app/cc/apList.ts`, `rowKey`). An export that does not carry its source's SHA-256 is keyed by the SHA-256 of the
  samples file the page opened (`opened_sha256`, `src/app/cc/identity.ts`). Rows from files not open are kept but not
  shown or copied; the list says how many there are and from which files, and offers to show or forget them.
- **The list is kept in three places.**
  - In the browser's localStorage, written on every change, so a reload or a closed tab keeps it.
  - In a file, written about 150 ms after every change: `cerebro-ap-list.csv` in the folder opened with "Open folder…"
    (Chrome and Edge, read and write), or a file picked once with "Keep the list in a file…". The file handle is
    remembered in IndexedDB; the browser asks again, once a session, before writing, and the next C or S is the click
    it needs. Before the first write to a file that already holds a list, that list is read and merged in (the later
    reading of an AP wins), so a browser whose storage was cleared never overwrites rows it does not have. This file is
    cerebro's own, and it is replaced each time; the loose-patch data folder's never-replace rule (dataFolder.ts) is
    for that folder's parts, not for this file.
  - Closing or reloading the tab while rows are in no file asks first (`beforeunload`).
  - "Load a list…" reads back any CSV the page wrote.
- **The inspector draws only when its tab is in view.** It stays mounted, so its settings, list and place survive a
  look at another view, but it counts APs and reads sweeps only while shown, and renders nothing while hidden.
- **Fewer steps from a file to a decided threshold.**
  - It opens a record on the first AP of the rheobase sweep: the page's own choice if Analyse has run, else the smallest
    positive step with an AP. R goes back there.
  - N goes to the next AP that needs a person: the methods spread wider than a set limit (2 mV unless changed), a
    method finds no threshold, the AP is flagged, or a method's confidence is below 0.5 when the threshold code gives
    one. APs already in the list are skipped. It searches on through the records after this one, for at most 4 s a
    press.
  - A zoom is kept per record and AP shape (the half-width in half-octave classes), relative to the AP's dV/dt peak and
    threshold; the next AP of that shape opens at the same zoom, and says so. Z forgets it.
- **Agreement at a glance.** Every method's threshold is a dot on Vm, dV/dt and d2V/dt2; a bracket on Vm spans the
  lowest to the highest, red when wider than the limit; the spread is stated in mV with the two methods at its ends,
  and each method's difference from the one read. Checkboxes beside the methods choose which are compared.
- **Copies ready to paste.** C copies every field (as before); S copies one sentence ("Threshold −38.20 mV by 2nd
  derivative cutoff (cutoff 10000 V/s²; box2way smoothing 7 samples (0.350 ms at 20000 Hz) …), at t = … s, AP 1 of 3 in
  sweep_number 40 … of FILE (SHA-256 …), sampled at 20000 Hz, Vm stored as volts, conversion 1 …"); both add the AP to
  the list. The list copies as TSV and CSV (every field) and as a Markdown table (M). Each record also carries
  `methods_spread_mV`, `methods_compared`, `attention`, `confidence` when given, and IPFX's parameters when read by IPFX.
- **The derivation (D, or "Export the derivation").** One text block for a ground-truth notes field: the tool and its
  version, each method used with its definition and its parameters as used (grouped, M1, M2 …), how the derivatives
  and the threshold voltage are made, each recording with its SHA-256, sampling rate and units as stored, and the list
  of APs.
- **Keys shown where they work.** The inspector's keys are on the page, in the left panel while the inspector is open,
  and in an overlay (?). ← → AP · N needs attention · ↑ ↓ sweep · [ ] record · R rheobase · 1–N method · C copy all ·
  S copy sentence · M Markdown · D derivation · Z AP view · ? help.

## Consequences

- `scripts/ap-inspect-check.mjs` drives all of this, with a stand-in for the browser's save dialog, and times the
  steps; `scripts/cc-check.mjs` waits for the record view's visible trace, not for any canvas.
- localStorage holds about 5 MB per site: some 2,000 rows. The page says so if the browser will not keep the list.
- Writing as the list grows needs Chrome or Edge. In other browsers the list is kept in the browser and saved with
  Save CSV, and the page says so.
- The derivation's method definitions are written in `apList.ts`, beside the code in `apQc.ts` that they describe. A
  change to a method there must change its definition here.

## Addendum, 2026-11-14 evening: spike classes, the bridge, I·Rs removed, peak against current

For the timed take-home, where files from other labs carry rebound APs and unbalanced bridges. Cerebro shows and
measures; the person decides. Code: `src/core/spikeClass.ts`, `src/core/bridge.ts`, `src/app/cc/BridgeView.tsx`.

- **Every AP of a sweep is found, and classed by where its peak lies** relative to the step `stepOf` finds:
  *evoked* (during a positive step), *after step* (rebound), *before step* (spontaneous), *during negative step*, or
  *no step* (a 0 pA sweep, or a response with no stimulus). The inspector's APs were the rising crossings during the
  step; they are now those anywhere in the sweep, so `ap_index` counts from the sweep's start (unchanged for a sweep
  with no AP before its step). The peak is the maximum of Vm from the AP's crossing to the next AP's crossing or
  `back_ms` after it. The class is on the readout (a coloured letter), on Vm (a coloured tick above each peak), in
  the sweep menu ("sweep 7, +90 pA, 3 evoked, 1 after"), and in every copy.
- **An AP outside the step is measured in its own stretch**: one after the step is searched back no further than the
  step's end, and the onset guard counts from the end (the offset edge makes its own dV/dt transient); one before
  the step is searched from the sweep's start. `apAt` is unchanged: it is given that stretch as its step.
- **Rheobase (R, and where a record opens) is the first evoked AP of the smallest positive step that has one**, the
  earliest sweep when two have the same step. Rebound and spontaneous APs never count. The page's own Analyse choice
  is no longer used for this, since it counts any crossing during the step.
- **The bridge (B)**: for each hyperpolarising sweep with no AP from 5 ms before its onset to 20 ms after its end
  (a later rebound does not exclude it), the jump at the onset is (mean Vm from 0.08 ms to before 0.2 ms after the
  stimulus edge − mean Vm over the 0.2 ms before it) / I, and at the end the same / −I, in MΩ. The edge is the first
  stimulus sample at the new level. The half-open window (at 20 kHz the samples 0.10 and 0.15 ms after the edge) is
  the one that gives the known answers on DANDI 000292: 2018-02-08-0001 about 127–131 MΩ, 18118024 about 16, the 2019
  cells 7.8–10.4 (read as stored mV and pA). A membrane that charges fast reads a little high: the model cells
  (150 MΩ, τ 20 ms) read Rs + 1.2 MΩ. The view overlays those sweeps −5 to +20 ms about each edge, each less its level
  before the edge (a checkbox), with each sweep's numbers and the medians. It draws no verdict and shows no limit.
- **I·Rs removed**: V − I(t)·Rs for the threshold (at the threshold time) and the peak (at the peak time). I(t) is the
  step size when t lies within the step and 0 outside it, so an AP outside the step is not changed. Rs is an editable
  field per record; it starts at the record's median onset jump, labelled with its source ("median onset jump, 6
  sweeps", or "set by hand"); with no sweep to measure it is empty and no corrected value is shown or copied.
- **Peak against current**: the first evoked AP's peak of each positive step against the step in nA, with a least
  squares line and its slope in mV/nA (= MΩ), raw or with I·Rs removed; the AP shown is marked in red.
- **New fields** in C, S, the CSV/TSV, the Markdown table and the derivation: `spike_class`, `step_end_s`,
  `current_at_threshold_pA`, `current_at_peak_pA`, `search_note`, `rs_MOhm`, `rs_source`, `threshold_corrected_mV`,
  `peak_corrected_mV`, `correction`. The derivation states the classes, the bridge measure and the correction.
- Checked by `src/core/spikeClass.test.ts`, `bridge.test.ts`, `apInspect.classes.test.ts`, `bridge.data.test.ts`
  (000292 and `data/fixtures-cc/quirky*.nwb`; skips what is absent), and in Chrome by
  `QUIRKY=… SPEED=… node scripts/ap-inspect-check.mjs x OUTDIR`.

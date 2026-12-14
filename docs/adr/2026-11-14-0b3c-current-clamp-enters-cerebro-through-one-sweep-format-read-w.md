# ADR 2026-11-14-0b3c: Current clamp enters cerebro through one sweep format, read without correcting the source

Status: Proposed, 2026-11-14

## Context

Until now cerebro has read only HEKA loose-patch recordings. Tony, 2026-11-14, set two goals: "enable CC mode viewing in
cerebro", and find out whether the UHN set (DANDI 000292, 11 mouse cortical cells) holds more than one cell type. He
also asked that the quick viewer "contributes towards cerebro, we get speed and cerebro growth". He would look at the
data before the LatchBio task 2 with "no measurements, no quantification".

What the 000292 files say, read 2026-11-14 (metadata only):

- **No cell type.** No file records a cell type or class. Four files carry an experimenter's comment that names layer 5
  (`C4, L5`, `C5, L5`, `layer 5`). The seven Clampex files carry no comment. Every cell is listed as P21D, sex unknown,
  K-gluconate internal, external with synaptic blockers. Electrode descriptions are `PLACEHOLDER`.
- **Two protocols**: `I-V curve ,-400 pA` and `long Square 1S - 220-330-40 low R`.
- **Two rates**: three files at 10 kHz, eight at 20 kHz.
- **Self-contradicting metadata in seven files** (`19o2*`).
  - The voltage has conversion 1e-12, which is a picoampere factor.
  - The stimulus is a `VoltageClampStimulusSeries` in volts with conversion 1e-3, yet it is paired with a
    `CurrentClampSeries`.
  - Read literally, the voltage is about 1e-11 V. The four other files are consistent.

## Decision

- **One format.** Intracellular sweeps enter cerebro through one format,
  [`cerebro.cc-sweeps/1`](../cc-sweeps.md): a JSON description and a float32 samples file.
  - `tools/nwb_icephys.py` writes it from NWB, reading the HDF5 directly.
  - `src/core/ccSweeps.ts` reads it.
  - A reader for another source writes the same format, rather than the app growing a reader per source.
- **The source is not corrected.** Samples are kept as stored. Each series carries its file's unit, conversion and
  type, and each contradiction becomes a flag on the sweep. Applying a file's conversion is a choice the person makes
  on the page, and the page names it on the axis. This is the
  [no silent defaults](2026-11-11-aec6-detection-has-no-default-settings-and-results-carry-the-sett.md) rule applied
  to units.
- **Pairing by sweep number.** Response and stimulus are paired by NWB `sweep_number`, never by name.
- **A viewer that draws only.** The first page is a viewer, `cc.html`, a second entry of the app. It shows each cell's
  sweeps one at a time or overlaid, the response over the stimulus on one time axis, with the file's protocol, comments
  and flags. It measures nothing. Measurements such as threshold
  ([ADR c89e](2026-11-14-c89e-ap-threshold-by-the-first-derivative-and-by-the-second-deriv.md)) come later, as their
  own tools, on this format.

## Consequences

- **Built on the existing parts.** The viewer reuses `TimeCanvas`, the theme and the version stamp.
  `scripts/sweeps-check.mjs` drives it in Chrome.
- **Python needed for NWB.** Reading NWB needs h5py and numpy, in the NWB environment. The browser does not read NWB
  itself. That would need an HDF5 library in the page, which can come later if export becomes a burden.
- **Exports stay out of git.** `data/cc/` and `*.cc.f32` are git-ignored, like the other data made from recordings.
- **Cell type must come from the traces.** On 000292, cell type cannot be read from the metadata, so it has to be
  judged from the traces, by a person. The viewer is for that.
- **Two layouts in 000292.** It holds two file layouts: `Index_0_*` names with consistent units, and Clampex `index_*`
  names with the contradictions above. Any analysis of the set has to decide what the seven flagged files' numbers
  are, and say so.

## Later on 2026-11-14: built

The page now measures as well as draws, at Tony's request. It is `cc.html`, "cerebro current clamp".

- **Import.** It opens a folder of `.nwb` files directly, through h5wasm, or of exports. `src/core/nwbSweeps.ts` is the
  same reader as the Python tool and agrees with it exactly on 000292.
- **Reading.** A record whose file contradicts itself is not measured until a person chooses how to read it. The
  choice goes into the table's Reading column.
- **What is measured.**
  - AP properties of the first AP in the smallest positive step with an AP;
  - passive QC from the smallest negative step: input resistance, τ, C = τ/R, sag, and the unbalanced bridge read at
    both step edges.

  A person can choose other sweeps; the table says who chose.
- **Output.** A table by record that copies (text and HTML) and saves as CSV, Word, and PDF by printing.
- **Zoom.** Igor's marquee zoom, and a wheel that cannot zoom the page (`TracePanel.tsx`).

The input resistance includes any unbalanced bridge. The bridge columns say how much, and with a balanced bridge they
read near zero.

Then, the same day, at Tony's request ("The user needs to be able to make a concise table"):

- **Two tables.**
  - *QC*: holding current, baseline Vm, Rin, τ, C, an empty Rs column (Rs needs voltage clamp), and the bridge.
  - *AP*: rheobase, threshold by the reference method, shape, AHP and latency.

  Each has a column picker with Concise (the default), All and None. Each has its own Copy, CSV, Word and PDF
  (landscape). Settings, readings, version and "not checked against Igor" go with every export: below a copied
  table, as `#` lines in a CSV, as paragraphs in Word and PDF. So a concise table never loses them.
- **τ is one exponential.** It is fitted from just after the step onset to the voltage minimum. The QC fit view
  draws the fit, marks its window, and plots the residuals beside the fit's R². A fast second component (dendrites)
  would show in the residuals. A two-exponential fit is not offered yet.

Then, after Tony's review the same day:

- **Left column.** Three numbered steps that fold: 1 Open records (with the record list and any files to read), 2 Settings
  (AP and QC set apart), 3 Analyse.
- **Colour.** The bridge warning is red, and no threshold method uses red.
- **Axes.** Every trace panel has round y ticks (1, 2 or 5 × 10ⁿ) and a dashed line at zero.
- **Recovery fit.** The recovery after the QC step gets its own single exponential, so a record has a charging τ and a
  recovery τ. They are drawn superimposed from their own edges, the recovery flipped; in a passive cell they lie on
  one another.
- **Phase plot.** The rheobase sweep has a phase plot (dV/dt against Vm). The 1st-derivative cutoff is a horizontal line
  at its dV/dt level; every other method is a vertical line at its threshold voltage.
- **Summary.** A Summary view superimposes every record's QC sweep (aligned on the step onset, as ΔV if chosen), every
  first AP (aligned on the reference threshold), and their phase plots.


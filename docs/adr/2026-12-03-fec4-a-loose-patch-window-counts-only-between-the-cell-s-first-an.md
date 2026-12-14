# ADR 2026-12-03-fec4: A loose-patch window counts only between the cell's first and last action potential

Status: Accepted, 2026-12-03. Tony, 2026-12-03, during the firing analysis of the three cohorts.

## Context

The loose-patch firing analysis scores each cell in the calcium-imaging analysis windows. Those are interface2's
20-min windows for senktide/TTX and its pairs5 windows for APV+CNQX then +gabazine (`docs/firing-cohorts.md`).
Imaging sees a cell whether it fires or not. A loose-patch recording does not: a silent cell and a lost recording
look the same. Tony: "the recording could be lost or the cell is silent. the only way to know is if there is an
action potential after it."

## Decision

**The span.** A cell's observed span runs from its first action potential to its last, over the whole recording. The
last one may be in high K+ or any later period. Each analysis window is cut to that span.

**Tony's example.** One AP at 5 min in baseline (0–20 min), one at 25 min in treat1, then none until the recording
ends at 80 min in high K+. The baseline window is 5–20 min, and the treat1 window starts at treat1 start + 2 min.

**What is not changed.** The imaging window's 20-min cap stays (Tony's choice on 2026-12-03), so the two analyses
cover the same stretch.

**Measurable or not:**
- Inside the span, a window with no AP is 0 Hz. Tony, of pairs5: "if a pair5 window is sandwiched between aps, but
  has no aps in it, that is 0 Hz".
- A window wholly before the first AP or after the last is not measurable.
- A cell with no APs, or with a single AP (a span of no length), is not measurable.
- A window that is not measurable gets no rate and no 0, and its row says which case applies.

**Reporting high K+.** Whether high K+ exists, and whether it has APs, is reported for every slice. An AP there is
what makes the treatment windows before it measurable.

The rule applies to every cohort. Code: `cutToApSpan` and `apSpan` in `src/core/timingWindows.ts`, used by
`scripts/firing.ts`, which writes `slices.csv` (span, high K+ and its APs) and the span of each window in
`windows.csv`.

## Consequences

- **Fewer windows count.** A cell that stops firing in a treatment and never fires again has no measurable window
  after its last AP, unless it fires later (in high K+, say). In the first run (2026-12-03), 11 TTX and 1 senktide
  treat1 windows were after the cell's last AP. Cells with no APs at all were not measurable in any window.
- **Short windows are flagged, not dropped.** The cut can leave very little, so a window under 4 min after the cut
  is flagged. This follows interface2's practice of flagging and not dropping.
- **The span's own end APs are counted.** The window ends at the last AP and counts it, and starts at the first and
  counts that. With few APs this raises the rate slightly against a window of the same length; it is the rule as
  given.
- **Different denominators.** The imaging analysis and this one now divide by different lengths for the same named
  window. `windows.csv` gives both the imaging window and the span-cut window.

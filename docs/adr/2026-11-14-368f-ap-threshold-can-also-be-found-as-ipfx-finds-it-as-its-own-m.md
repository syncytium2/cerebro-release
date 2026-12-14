# ADR 2026-11-14-368f: AP threshold can also be found as IPFX finds it, as its own method with IPFX's own settings, off by default

Status: Proposed, 2026-11-14

## Context

The comparison of IPFX and eFEL with cerebro's threshold methods
([handoff](../handoffs/2026-11-14-ipfx-efel-threshold-comparison.md)) found that IPFX's threshold is cerebro's `frac`
idea, but not the same calculation:

- IPFX takes 5% of the *mean* upstroke of every spike in the sweep, not 5% of each AP's own peak dV/dt;
- it uses a 4-pole Bessel filter run both ways, not box2way;
- it searches back to the previous upstroke, not to the stimulus onset;
- with nothing found, it takes the start of its search interval without saying so.

On 368 lab APs, IPFX without a filter and `frac` agree to a median of 0.15 mV (worst 2.3 mV). Tony asked, on
2026-11-14, for "an option to mimick ipfx threshold", so that cerebro's numbers can be set beside Allen-style
published ones.

## Decision

- **A sixth method, `ipfx`,** follows IPFX 2.1.2 step by step (`src/core/ipfx.ts`). It does not change `frac`, and it
  is not a setting of `frac`: the two give different numbers, and each result names its method (ADR c89e).
- **Its settings are IPFX's own names and defaults**, kept in `settings.ipfx`: `thresh_frac` 0.05, `filter` 10 kHz,
  `dv_cutoff` 20 V/s, `min_height` 2 mV, `min_peak` −30 mV, `max_interval` 5 ms. They are shown when the method is on,
  and written with every result.
- **The filter default stays IPFX's 10 kHz,** although IPFX refuses it at 20 kHz (and refuses 5 kHz at 10 kHz).
  The method then reports IPFX's own `ValueError` and gives no threshold, as IPFX would. A person who wants a number
  sets the filter below Nyquist, or to 0 for none, and the table header says which. Changing the default silently
  would produce numbers IPFX itself never gives with its defaults.
- **The method is off in every preset.** A person turns it on.
- **Spikes are IPFX's.** IPFX finds the spikes in the step, and the threshold reported for an AP is IPFX's for the
  spike whose peak lies in that AP's window. Where IPFX finds no such spike, the AP has none, with a note. A threshold
  IPFX took from the start of its search interval is reported with a note. IPFX says nothing in that case.

## Consequences

- It is checked against IPFX itself, not Igor:
  - `src/core/ipfx.test.ts` replays IPFX's output on model traces (`src/core/ipfx.fixture.json`, made by
    `tools/ipfx_fixture.py`);
  - `scripts/ipfx-compare.ts` with `tools/ipfx_cases.py` compares on recordings.
  - `igorStatus` says the method is not Igor's.
- The match is to IPFX 2.1.2 with scipy 1.17. A later IPFX that changes its rule needs the fixture made again.
- `ipfx` and `frac` can now be read side by side on any cell. On the lab's dcPSP APs they differ by a median of 0.15 mV,
  and by up to 2.3 mV.

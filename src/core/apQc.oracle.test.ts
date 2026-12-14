// The AP measures against Igor's APpropV2_2 output on the lab's own experiments (docs/parity.md). Each suite skips
// without its cases, made by tools/pxp_ap_oracle.py from Dropbox experiments (docs/oracle-data.md):
// - data/oracle/ap/cases: the 25 `AP reanalysis files`, 368 APs, every run `ap2ndDer(10000,0.5,7)` (2nd-derivative
//   threshold, current code, coding-project 26e000e = 65e61e9 = 97e5561 for this file). Their minThreshold column
//   is the minimum of box2way(dV/dt, 7), the wave the current 1st-derivative method searches.
// - data/oracle/ap-d1/cases: Jenn's original analyses of the same cells (`Jenn data/<cell>.pxp`), 261 APs in 21
//   experiments, every run the old 1st-derivative macro `ap()` at 1 V/s: APpropV2_2 as at d117a88, dV/dt unsmoothed.

import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { compareCases, type Comparison } from "../../scripts/ap-oracle.ts";

const ORACLE = join(import.meta.dirname, "..", "..", "data", "oracle");
const D2 = join(ORACLE, "ap", "cases");
const D1 = join(ORACLE, "ap-d1", "cases");

// Igor works in float32 waves and stores results in float64: differences are rounding, not method
const TOL: Record<string, number> = {
  threshold: 1e-8, // V
  threshold_time_minus_delay: 1e-9, // s
  APloc_corrected: 1e-12,
  APamp: 1e-12,
  APampRel: 1e-8,
  APfwhm: 1e-10,
  dAPriseMax: 1e-4, // V/s: one float32 step near 200 V/s is 1.5e-5
  AHPamp: 1e-8,
  AHPloc: 1e-12,
};

function within(cs: Comparison[], tol: Record<string, number>) {
  for (const [k, t] of Object.entries(tol)) {
    it(`${k}: every AP within ${t}`, () => {
      const bad = cs.filter((c) => k in c.igor && (c.ours[k] == null || Math.abs((c.ours[k] as number) - c.igor[k]) > t));
      expect(bad.map((c) => `${c.experiment} ${c.wave}: Igor ${c.igor[k]}, cerebro ${c.ours[k]}`)).toEqual([]);
      expect(cs.filter((c) => k in c.igor).length).toBeGreaterThan(0);
    });
  }
}

describe.skipIf(!existsSync(D2))("AP properties against Igor (APpropV2_2, 2nd derivative)", () => {
  const cs = existsSync(D2) ? compareCases(D2) : [];
  it("has the cases", () => expect(cs.length).toBeGreaterThan(300));
  within(cs, { ...TOL, minThreshold: 2e-6 }); // V/s: float32 rounding of the box average, as for the detector
  it("minThreshold_time: every AP at the same sample, or one sample off on a tie", () => {
    // 4 of 368 land one sample away: two smoothed samples equal to float32 rounding, and the tie breaks the other way
    const off = cs.filter((c) => Math.abs((c.ours.minThreshold_time as number) - c.igor.minThreshold_time) > 1e-12);
    for (const c of off) {
      expect(Math.abs((c.ours.minThreshold_time as number) - c.igor.minThreshold_time)).toBeLessThan(5.1e-5);
      expect(Math.abs((c.ours.minThreshold as number) - c.igor.minThreshold)).toBeLessThan(2e-6);
    }
    expect(off.length).toBeLessThanOrEqual(4);
  });
});

describe.skipIf(!existsSync(D1))("AP properties against Igor (APpropV2_2, 1st derivative, old ap() macro)", () => {
  const cs = existsSync(D1) ? compareCases(D1) : [];
  it("has the cases", () => expect(cs.length).toBeGreaterThan(250));
  it("every case is the 1st-derivative method", () => expect(cs.every((c) => c.method === "d1" && c.code === "old")).toBe(true));
  // Igor's threshold time here is the table's exact peak time plus the printed (threshold_time - APloc), which has
  // 6 significant digits: about 5e-9 s at a few ms. The old table has 12 columns: no APamp (the peak is in APampRel).
  const { APamp: _none, ...tol } = TOL;
  within(cs, { ...tol, threshold_time_minus_delay: 1e-8 });
});

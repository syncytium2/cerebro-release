// The ported detector (current derivDetectP2) against Igor's 2020 detection of
// 20200724a. The 2020 code differs from the current code (see
// igorOps.oracle.test.ts for provenance), so what is asserted is what the two
// versions share, and every known difference is named here:
//
// - Same events: series 8 identically (1610); series 9 all 183 of Igor's plus 2
//   more, at 21.3156 s and 41.8795 s. Series 9 was the sweep open in Cerebro when
//   the experiment was saved; both events pass the 2020 criteria as recomputed,
//   and one is a -317 pA action current, so a manual deletion is the likely
//   explanation. Unproven: pinned here so any change shows up.
// - Same derivative peak, peak, amplitude, FWHM and 10-90 decay for every
//   shared event.
// - Not compared: area (the integration window changed, ~2% apart) and _t50r
//   (in 2020 it was the 50% crossing's position in a t50-aligned trace, not a
//   rise time).

import { describe, expect, it } from "vitest";
import { detectEvents, type DetectParams, type DetectedEvent } from "./detect.ts";
import { wave } from "./igorOps.ts";
import { oracleCell } from "../testing/oracle.ts";

const cell = oracleCell("20200724a");

describe.skipIf(!cell)("detector vs Igor 2020: 20200724a", () => {
  const c = cell!;
  const v = (cell?.variables ?? {}) as Record<string, number>; // read while registering tests, so must survive a skip
  const params: DetectParams = {
    preDerivSmooth: v.gpredsmooth, derivSmooth: v.gdsmooth, derivThreshold_pA_ms: v.gdthresh,
    derivMinWidth_ms: v.gdmin_dur, windowSearch_ms: v.gdpwin, sign: v.gdetectsign as -1 | 1,
    peakThreshold_pA: v.gpthresh, peakSmooth: v.gpsmooth, areaThreshold_pA_ms: v.gathresh,
    baseOffset_ms: v.gboffset, baseDuration_ms: v.gbdur, traceDuration_ms: v.gtdur, traceOffset_ms: v.gtoffset,
  };
  const KNOWN_EXTRA: Record<number, number[]> = { 8: [], 9: [21.3156, 41.8795] };
  const SHARED: [string, keyof DetectedEvent, "time" | "value"][] = [
    ["_der", "deriv", "value"], ["_ptb", "peakTime", "time"], ["_pk2", "peak", "value"],
    ["_pks", "relPeak", "value"], ["_fwhm", "fwhm", "value"], ["_1090d", "decay1090", "value"],
  ];

  for (const s of [8, 9]) {
    it(`s${s}: finds Igor's events, and only the known extras`, () => {
      const base = `20200724ag1s${s}sw1t1`;
      const r = detectEvents(wave(c.wave(base) as Float32Array, c.waves[base].dx!), params);
      const byTime = new Map(r.events.map((e) => [Math.fround(e.derivTime), e]));
      const dtb = c.wave(`${base}_dtb`);

      for (let k = 0; k < dtb.length; k++) expect(byTime.has(dtb[k]), `Igor event ${k} at ${dtb[k]}`).toBe(true);
      const igorTimes = new Set(dtb);
      const extras = r.events.filter((e) => !igorTimes.has(Math.fround(e.derivTime))).map((e) => +e.derivTime.toFixed(4));
      expect(extras).toEqual(KNOWN_EXTRA[s]);

      for (const [ext, key, kind] of SHARED) {
        const ig = c.wave(base + ext);
        for (let k = 0; k < dtb.length; k++) {
          const ours = byTime.get(dtb[k])![key] as number;
          if (kind === "time") expect(Math.fround(ours), `${ext}[${k}]`).toBe(ig[k]);
          else expect(Math.abs(ours - ig[k]) / Math.abs(ig[k]), `${ext}[${k}]`).toBeLessThan(1e-6);
        }
      }
    }, 60_000);
  }
});

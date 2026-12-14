// The ported detector against the CURRENT Igor detector, at 20 kHz: cell
// 20260115a, five "LP 60min" series (s2 to s6), 57 million samples, 4,987 events
// as Igor stored them in 20260115.pxp (saved 2026-01-16; detection code last
// changed 2025-10-13, coding-project fe51f12, well before that).
//
// This is the end-to-end check that 20200724a could not give, because that cell
// was detected by the 2020 code: here area, the rise time, the baseline window,
// the intervals and the average-list codes are all compared.
//
// Settings. The experiment was detected from DetectPanel0, which keeps its
// settings in root variables, and those hold whatever the panel showed when the
// file was saved. One of them is not what the series were detected with:
//
// - Derivative threshold: the file says 50 pA/ms. Igor's own _lev waves say 75:
//   the stored derivative, read at every stored crossing time, is -7.5e-8 A/s
//   in all five series, and at 75 the port finds exactly Igor's crossings
//   (1204, 5260, 6800, 42, 6610). At 50 it finds 2 to 10 times as many.
// - Pre-smooth 5, derivative smooth 1 and peak smooth 3 are confirmed by Igor's
//   stored -deriv and -smth waves, which the port reproduces.
// - The rest (window search, baseline offset and duration, trace duration, sign)
//   are taken from the file and borne out by the measurements agreeing.
// - Peak threshold 25 pA and area threshold 0 are taken from the file and are
//   NOT established: see "extras".
//
// What is asserted:
// - Every Igor event is found, matched on peak time: 4,987 of 4,987.
// - For 4,982 the derivative peak time is identical, and every stored
//   measurement agrees (21 waves).
// - For 5 the derivative peak is one sample (50 us) away. In each, the two
//   neighbouring derivative samples are equal in the port (4 cases) or 2e-7
//   apart (1 case), and differ in the last bits the other way in Igor: the box
//   average is not bit-exact (parity.md, "Why the derivative is not
//   bit-exact"), so a near-tie breaks differently. Pinned.
// - Intervals and automatic average-list codes, computed from Igor's own event
//   list, are identical.
//
// Extras. The port finds 171 events Igor's lists do not hold (20, 77, 51, 2,
// 21): events deleted in review, which an experiment keeps no record of. They
// look it: half as wide as the events kept, mostly single sharp spikes, some
// artifacts (docs/parity.md). Pinned so any change shows.

import { describe, expect, it } from "vitest";
import { AVG, detectEvents, type DetectParams, type DetectedEvent } from "./detect.ts";
import { wave } from "./igorOps.ts";
import { oracleCell } from "../testing/oracle.ts";

const cell = oracleCell("20260115a");

/** Igor's wave suffix, our field, and how closely they must agree. */
const FIELDS: [string, keyof DetectedEvent, "same" | "time" | "value"][] = [
  ["_dtb", "derivTime", "same"], ["_ptb", "peakTime", "same"],
  ["_base", "baseline", "same"], ["_baseStart", "baseStart", "same"], ["_baseEnd", "baseEnd", "same"],
  ["_der", "deriv", "value"], ["_pk2", "peak", "value"], ["_pks", "relPeak", "value"],
  ["_p50", "p50", "value"], ["_p10", "p10", "value"], ["_p90", "p90", "value"], ["_area", "area", "value"],
  ["_t50rAbsTime", "t50riseTime", "time"], ["_t50r", "t50rise", "time"], ["_rise50Time", "rise50Time", "time"],
  ["_fall50Time", "fall50Time", "time"], ["_fwhm", "fwhm", "time"], ["_fall90Time", "fall90Time", "time"],
  ["_fall10Time", "fall10Time", "time"], ["_1090d", "decay1090", "time"], ["_diffRiseSmth", "diffRiseSmooth", "time"],
];
const TIME_TOLERANCE_S = 1e-9; // worst seen 5.7e-10 s; a sample is 5e-5 s
const VALUE_TOLERANCE = 1e-5; // relative; worst seen 2.7e-6 (the derivative peak)

const EXPECT: Record<number, { igor: number; levels: number; extras: number; oneSampleApart: number }> = {
  2: { igor: 429, levels: 1204, extras: 20, oneSampleApart: 0 },
  3: { igor: 1433, levels: 5260, extras: 77, oneSampleApart: 2 },
  4: { igor: 1576, levels: 6800, extras: 51, oneSampleApart: 0 },
  5: { igor: 1, levels: 42, extras: 2, oneSampleApart: 0 },
  6: { igor: 1548, levels: 6610, extras: 21, oneSampleApart: 3 },
};

describe.skipIf(!cell)("detector vs current Igor detector at 20 kHz: 20260115a", () => {
  const c = cell!;
  const v = (cell?.variables ?? {}) as Record<string, number>;
  const params: DetectParams = {
    preDerivSmooth: v.gpredsmooth, derivSmooth: v.gdsmooth,
    derivThreshold_pA_ms: 75, // not the file's 50: see the header
    derivMinWidth_ms: v.gdmin_dur, windowSearch_ms: v.gdpwin, sign: v.gdetectsign as -1 | 1,
    peakThreshold_pA: v.gpthresh, peakSmooth: v.gpsmooth, areaThreshold_pA_ms: v.gathresh,
    baseOffset_ms: v.gboffset, baseDuration_ms: v.gbdur, traceDuration_ms: v.gtdur, traceOffset_ms: v.gtoffset,
  };

  it("the file's settings are the ones this test was worked out with", () => {
    expect(params).toEqual({
      preDerivSmooth: 5, derivSmooth: 1, derivThreshold_pA_ms: 75, derivMinWidth_ms: 0.5, windowSearch_ms: 2, sign: -1,
      peakThreshold_pA: 25, peakSmooth: 3, areaThreshold_pA_ms: 0, baseOffset_ms: 2, baseDuration_ms: 5,
      traceDuration_ms: 20, traceOffset_ms: 5,
    });
    expect(v.gdthresh).toBe(50);
  });

  for (const s of [2, 3, 4, 5, 6]) {
    it(`s${s}: every Igor event, with Igor's measurements`, () => {
      const base = `20260115ag1s${s}sw1t1`;
      const dx = c.waves[base].dx!;
      expect(dx).toBe(5e-5);
      const raw = wave(c.wave(base) as Float32Array, dx);
      const r = detectEvents(raw, params);
      const want = EXPECT[s];

      // crossings: Igor's, to well under a sample
      const lev = c.wave(`${base}_lev`);
      expect(lev.length).toBe(want.levels);
      expect(r.levels.length).toBe(want.levels);
      for (let k = 0; k < lev.length; k++) expect(Math.abs(r.levels[k] - lev[k])).toBeLessThan(1e-7);

      // events, matched on peak time
      const ptb = c.wave(`${base}_ptb`);
      const dtb = c.wave(`${base}_dtb`);
      expect(ptb.length).toBe(want.igor);
      const byPeak = new Map(r.events.map((e) => [e.peakTime, e]));
      for (let k = 0; k < ptb.length; k++) expect(byPeak.has(ptb[k]), `Igor event ${k} at ${ptb[k]} s`).toBe(true);
      const igorPeaks = new Set(ptb);
      expect(r.events.filter((e) => !igorPeaks.has(e.peakTime)).length).toBe(want.extras);

      // the near-tie cases: one sample apart, and our derivative all but equal at the two samples
      const apart: number[] = [];
      for (let k = 0; k < ptb.length; k++) if (byPeak.get(ptb[k])!.derivTime !== dtb[k]) apart.push(k);
      expect(apart.length).toBe(want.oneSampleApart);
      for (const k of apart) {
        const ours = byPeak.get(ptb[k])!.derivTime;
        expect(Math.abs(ours - dtb[k])).toBeCloseTo(dx, 9);
        const here = r.derivative.y[Math.round(ours / dx)];
        const there = r.derivative.y[Math.round(dtb[k] / dx)];
        expect(Math.abs(here - there) / Math.abs(here)).toBeLessThan(1e-6);
      }
      const tied = new Set(apart);

      // every stored measurement
      for (const [ext, key, kind] of FIELDS) {
        const ig = c.wave(base + ext);
        expect(ig.length).toBe(ptb.length);
        for (let k = 0; k < ptb.length; k++) {
          if (tied.has(k)) continue;
          const ours = byPeak.get(ptb[k])![key] as number;
          const theirs = ig[k];
          if (Number.isNaN(theirs) || Number.isNaN(ours)) {
            expect(Number.isNaN(ours), `${ext}[${k}]`).toBe(Number.isNaN(theirs));
          } else if (kind === "same") {
            expect(ours, `${ext}[${k}]`).toBe(theirs);
          } else if (kind === "time") {
            expect(Math.abs(ours - theirs), `${ext}[${k}]`).toBeLessThan(TIME_TOLERANCE_S);
          } else {
            expect(Math.abs(ours - theirs) / Math.abs(theirs), `${ext}[${k}]`).toBeLessThan(VALUE_TOLERANCE);
          }
        }
      }

      // calculateIntervals and calculateAverageList, on Igor's own list of events
      const backInt = c.wave(`${base}_ptb_backInt`);
      const forInt = c.wave(`${base}_ptb_forInt`);
      const avel = c.wave(`${base}_avel`);
      const maxTime = raw.dx * raw.y.length;
      const traceDur = params.traceDuration_ms * 1e-3;
      for (let k = 0; k < ptb.length; k++) {
        const b = ptb[k] - (k === 0 ? 0 : ptb[k - 1]);
        const f = (k === ptb.length - 1 ? maxTime : ptb[k + 1]) - ptb[k];
        expect(b, `backInt[${k}]`).toBe(backInt[k]);
        expect(f, `forInt[${k}]`).toBe(forInt[k]);
        // no hand-set codes in this cell: every one is automatic
        expect(avel[k], `_avel[${k}]`).toBe(b > traceDur && f > traceDur ? AVG.autoAccept : AVG.autoReject);
      }
    }, 300_000);
  }
});

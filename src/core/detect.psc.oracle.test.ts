// The ported detector against the CURRENT Igor detector on PSCs: Jenn's voltage-clamp recordings, five 3-minute
// series at 20 kHz (20221004i s6, s8, s10; 20220719e s7, s9), as Igor stored them in "td jenn psc analysis v3.pxp"
// (Dropbox /Richard DeFazio/data/backup pxp/jenn pscs/, saved 2025-08-18, content hash 38b0dc31...). Extracted with
// tools/pxp_extract.py into data/oracle/jennpsc/. The raw sweeps are the float32 waves inside the experiment.
//
// What this adds to detect.20khz.oracle.test.ts (loose patch, area threshold 0): PSCs, a pre-smooth of 11, a
// NON-ZERO area threshold (10 pA*ms), events added by hand in Cerebro, hand-set average-list codes, and Igor's
// average event (recalculateAverages5).
//
// Settings. The file's DetectPanel0 root variables are taken as they stand, and they are borne out: with them the
// port finds Igor's threshold crossings, every one, in all five series (154,812 in s6), and the detected events and
// their measurements agree. The panel shows the last series detected, s8 (root:levelDecisions has s8's length), so
// this shows the five were detected alike.
//
// What is asserted, per series:
// - Igor's crossings (_lev), same count, times within 1e-7 s.
// - Each Igor event is either found by detection, matched on peak time, or (9 events, listed in HAND_ADDED) is one
//   Cerebro's addEvent made: the port's addEventAt, clicked at some time after the derivative peak, gives the same
//   event. Detection turned down every crossing before each of them: 8 fail its peak or area threshold (one is
//   -11 pA), and one (20221004i s8, Igor event 21) is a second event 2.7 ms into the tail of the one before,
//   turned down as too close to it. For both kinds, all 21 stored measurements agree; crossing times within 2e-8 s
//   (on these slow decays a rounding difference in the smoothed value moves a 50% fall crossing up to 1.3e-8 s),
//   values within 1e-5 relative.
// - The events the port finds that Igor's list does not hold (7, listed in EXTRAS) are pinned. Most likely deleted
//   by hand in review: three are a burst of artifacts within 12 ms (136.14 s in 20220719e s9), one is 0.2 ms wide,
//   and two are at the peak threshold. The seventh, at 0.85 ms in 20221004i s10, is an oddity: its baseline window
//   (-6.4 to -1.4 ms) lies before the recording, so its baseline is the first sample alone; flagged in parity.md.
// - Intervals from Igor's own list; the automatic average-list codes (0 or 1) follow calculateAverageList's rule;
//   the hand-set ones (2, -2) are counted.
// - Igor's average event and its normalised form, from Igor's own derivative times and codes, within 1e-6 of the
//   average's peak (worst seen 2.4e-7: float32 rounding, not bit-exact).

import { describe, expect, it } from "vitest";
import { addEventAt } from "./addEvent.ts";
import { igorAverageEvent } from "./average.ts";
import { AVG, detectEvents, type DetectedEvent, type DetectParams } from "./detect.ts";
import { wave } from "./igorOps.ts";
import { oracleCell } from "../testing/oracle.ts";

const cell = oracleCell("jennpsc");

/** Igor's wave suffix, our field, and how closely they must agree (as in detect.20khz.oracle.test.ts). */
const FIELDS: [string, keyof DetectedEvent, "same" | "time" | "value"][] = [
  ["_dtb", "derivTime", "same"], ["_ptb", "peakTime", "same"],
  ["_base", "baseline", "same"], ["_baseStart", "baseStart", "same"], ["_baseEnd", "baseEnd", "same"],
  ["_der", "deriv", "value"], ["_pk2", "peak", "value"], ["_pks", "relPeak", "value"],
  ["_p50", "p50", "value"], ["_p10", "p10", "value"], ["_p90", "p90", "value"], ["_area", "area", "value"],
  ["_t50rAbsTime", "t50riseTime", "time"], ["_t50r", "t50rise", "time"], ["_rise50Time", "rise50Time", "time"],
  ["_fall50Time", "fall50Time", "time"], ["_fwhm", "fwhm", "time"], ["_fall90Time", "fall90Time", "time"],
  ["_fall10Time", "fall10Time", "time"], ["_1090d", "decay1090", "time"], ["_diffRiseSmth", "diffRiseSmooth", "time"],
];
const TIME_TOLERANCE_S = 2e-8; // worst seen 1.27e-8 s, a 50% fall crossing on a slow decay; a sample is 5e-5 s
const VALUE_TOLERANCE = 1e-5;
const AVERAGE_TOLERANCE = 1e-6; // of the average's peak

interface Expect {
  levels: number;
  igor: number;
  /** Igor's events (index in its list) that detection does not give and addEvent does. */
  handAdded: number[];
  /** Peak times, s, of events the port detects that Igor's list does not hold. */
  extras: number[];
  /** Hand-set average-list codes: [manual accept (2), manual reject (-2)]. */
  handCodes: [number, number];
  /** Events in Igor's average. */
  averaged: number;
}
const EXPECT: Record<string, Expect> = {
  "20221004ig1s6sw1t1": { levels: 154812, igor: 67, handAdded: [43, 53, 64], extras: [], handCodes: [2, 11], averaged: 33 },
  "20221004ig1s8sw1t1": { levels: 139358, igor: 59, handAdded: [9, 21, 35], extras: [], handCodes: [0, 21], averaged: 24 },
  "20221004ig1s10sw1t1": {
    levels: 143998, igor: 26, handAdded: [], extras: [0.00085, 44.3529, 154.15685], handCodes: [1, 10], averaged: 9,
  },
  "20220719eg1s7sw1t1": { levels: 243938, igor: 39, handAdded: [7, 18], extras: [], handCodes: [0, 0], averaged: 33 },
  "20220719eg1s9sw1t1": {
    levels: 245838, igor: 33, handAdded: [15], extras: [70.70745, 136.13885, 136.141, 136.15045], handCodes: [0, 0], averaged: 29,
  },
};

describe.skipIf(!cell)("detector vs current Igor detector on PSCs: td jenn psc analysis v3", () => {
  const c = cell!;
  const v = (cell?.variables ?? {}) as Record<string, number>;
  const params: DetectParams = {
    preDerivSmooth: v.gpredsmooth, derivSmooth: v.gdsmooth, derivThreshold_pA_ms: v.gdthresh,
    derivMinWidth_ms: v.gdmin_dur, windowSearch_ms: v.gdpwin, sign: v.gdetectsign as -1 | 1,
    peakThreshold_pA: v.gpthresh, peakSmooth: v.gpsmooth, areaThreshold_pA_ms: v.gathresh,
    baseOffset_ms: v.gboffset, baseDuration_ms: v.gbdur, traceDuration_ms: v.gtdur, traceOffset_ms: v.gtoffset,
  };

  it("the file's settings are the ones this test was worked out with", () => {
    expect(params).toEqual({
      preDerivSmooth: 11, derivSmooth: 1, derivThreshold_pA_ms: 20, derivMinWidth_ms: 0.5, windowSearch_ms: 2, sign: -1,
      peakThreshold_pA: 15, peakSmooth: 3, areaThreshold_pA_ms: 10, baseOffset_ms: 2, baseDuration_ms: 5,
      traceDuration_ms: 100, traceOffset_ms: 20,
    });
  });

  for (const [base, want] of Object.entries(EXPECT)) {
    it(`${base}: Igor's crossings, events, measurements, average list and average`, () => {
      const dx = c.waves[base].dx!;
      expect(dx).toBe(5e-5);
      const raw = wave(c.wave(base) as Float32Array, dx);
      const r = detectEvents(raw, params);

      const lev = c.wave(`${base}_lev`);
      expect(lev.length).toBe(want.levels);
      expect(r.levels.length).toBe(want.levels);
      for (let k = 0; k < lev.length; k++) expect(Math.abs(r.levels[k] - lev[k])).toBeLessThan(1e-7);

      const ptb = c.wave(`${base}_ptb`);
      const dtb = c.wave(`${base}_dtb`);
      expect(ptb.length).toBe(want.igor);
      const byPeak = new Map(r.events.map((e) => [e.peakTime, e]));
      const notDetected = [...ptb.keys()].filter((k) => !byPeak.has(ptb[k]));
      expect(notDetected).toEqual(want.handAdded);
      const igorPeaks = new Set(ptb);
      const extras = r.events.filter((e) => !igorPeaks.has(e.peakTime)).map((e) => e.peakTime);
      expect(extras.length).toBe(want.extras.length);
      extras.forEach((t, i) => expect(t).toBeCloseTo(want.extras[i], 9));

      // the hand-added ones: Cerebro's addEvent, clicked somewhere in the window search after the derivative peak
      const ours = new Map<number, DetectedEvent>();
      const chunk = params.windowSearch_ms * 1e-3;
      for (const k of want.handAdded) {
        const others = [...ptb.keys()].filter((j) => j !== k).map((j) => ({ peakTime: ptb[j], derivTime: dtb[j] }) as DetectedEvent);
        let found: DetectedEvent | null = null;
        for (let i = 1; i <= Math.round(chunk / dx) && !found; i++) {
          const o = addEventAt(raw, dtb[k] + i * dx, params, others, { derivative: r.derivative, smoothed: r.smoothed });
          if (o.added && o.event.derivTime === dtb[k] && o.event.peakTime === ptb[k]) found = o.event;
        }
        expect(found, `Igor event ${k} at ${ptb[k]} s, from a click`).not.toBeNull();
        ours.set(k, found!);
        // and detection turned down every crossing in the window search before it
        const why = [...r.levels.keys()].filter((i) => r.levels[i] >= dtb[k] - chunk && r.levels[i] <= dtb[k]).map((i) => r.decisions[i]);
        expect(why.length, `Igor event ${k}: crossings before it`).toBeGreaterThan(0);
        expect(why.includes(5), `Igor event ${k}: ${why}`).toBe(false);
      }
      for (let k = 0; k < ptb.length; k++) if (!ours.has(k)) ours.set(k, byPeak.get(ptb[k])!);

      for (const [ext, key, kind] of FIELDS) {
        const ig = c.wave(base + ext);
        expect(ig.length).toBe(ptb.length);
        for (let k = 0; k < ptb.length; k++) {
          const o = ours.get(k)![key] as number;
          const t = ig[k];
          if (Number.isNaN(t) || Number.isNaN(o)) expect(Number.isNaN(o), `${ext}[${k}]`).toBe(Number.isNaN(t));
          else if (kind === "same") expect(o, `${ext}[${k}]`).toBe(t);
          else if (kind === "time") expect(Math.abs(o - t), `${ext}[${k}]`).toBeLessThan(TIME_TOLERANCE_S);
          else expect(Math.abs(o - t) / Math.abs(t), `${ext}[${k}]`).toBeLessThan(VALUE_TOLERANCE);
        }
      }

      // calculateIntervals and calculateAverageList on Igor's own list
      const backInt = c.wave(`${base}_ptb_backInt`);
      const forInt = c.wave(`${base}_ptb_forInt`);
      const avel = c.wave(`${base}_avel`);
      const maxTime = raw.dx * raw.y.length;
      const traceDur = params.traceDuration_ms * 1e-3;
      let accepted = 0, rejected = 0;
      for (let k = 0; k < ptb.length; k++) {
        const b = ptb[k] - (k === 0 ? 0 : ptb[k - 1]);
        const f = (k === ptb.length - 1 ? maxTime : ptb[k + 1]) - ptb[k];
        expect(b, `backInt[${k}]`).toBe(backInt[k]);
        expect(f, `forInt[${k}]`).toBe(forInt[k]);
        if (avel[k] === AVG.manualAccept) accepted++;
        else if (avel[k] === AVG.manualReject) rejected++;
        else expect(avel[k], `_avel[${k}]`).toBe(b > traceDur && f > traceDur ? AVG.autoAccept : AVG.autoReject);
      }
      expect([accepted, rejected]).toEqual(want.handCodes);

      // recalculateAverages5, from Igor's own derivative times and codes
      const avg = igorAverageEvent(raw, dtb, avel, {
        windowSearch_s: chunk, baseOffset_s: params.baseOffset_ms * 1e-3, baseDuration_s: params.baseDuration_ms * 1e-3,
        traceDuration_s: traceDur, traceOffset_s: params.traceOffset_ms * 1e-3, sign: params.sign,
      })!;
      expect(avg.n).toBe(want.averaged);
      const ave = c.wave(`${base}_ave`);
      const nave = c.wave(`${base}_nave`);
      expect(c.waves[`${base}_ave`].x0).toBeCloseTo(avg.ave.x0, 12);
      expect(avg.ave.y.length).toBe(ave.length);
      let peak = 0;
      for (const x of ave) peak = Math.max(peak, Math.abs(x));
      for (let i = 0; i < ave.length; i++) {
        expect(Math.abs(avg.ave.y[i] - ave[i]) / peak, `_ave[${i}]`).toBeLessThan(AVERAGE_TOLERANCE);
        expect(Math.abs(avg.nave.y[i] - nave[i]), `_nave[${i}]`).toBeLessThan(AVERAGE_TOLERANCE);
      }
    }, 300_000);
  }
});

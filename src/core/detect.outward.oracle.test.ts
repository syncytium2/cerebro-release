// The ported detector on OUTWARD events (sign +1): GABA-A PSCs of cell 20170810b,
// recorded where they are outward, as Igor detected them in "20170810b gaba.pxp"
// (R: lab share, td backup 20180226 ... current manuscripts/gaba glu interaction;
// saved 2017-09-18). Four series of 120 s at 10 kHz (s6, s10, s12, s16), 806
// events, each with every per-event measurement.
//
// Igor's code. The detection file of the snapshots 20170705b and 20180226
// (coding-project branch pre-git/td-analysis-igor7, 2add66c and 9356f46) is the
// same, and differs from the 2020 code that detect.oracle.test.ts is checked
// against (458d443) only in comments and a debug print. So this is the 2017/2020
// detector, not the current one, and what is asserted is what the versions share,
// as for 20200724a. What is particular to outward events is the sign: which
// extreme of the derivative and of the trace is taken, and which way each
// threshold is passed. All of that is exercised here.
//
// What is asserted:
// - Threshold crossings (_lev): the same count in every series, times within 1e-7 s.
// - Every Igor event is found, matched on derivative peak time, but for 8 where two
//   neighbouring derivative samples are equal or within 5e-7, so the last bits pick
//   the other one (pinned; the 20 kHz test has the same).
// - The derivative peak within 2e-6 relative.
// - The peak. The 2017 code found it on a 2 ms chunk cut out of the raw trace and
//   then box-smoothed, where today's code smooths the whole trace first. At the
//   chunk's ends the two smoothings differ, and on these small, noisy events the
//   peak often lies there. Found the 2017 way (peak2017 below), peak time, peak
//   and amplitude are Igor's for every event (one tie in s12 pinned). Found
//   today's way they agree for most events; the rest are counted.
// - Not compared: width, 10-90 decay, area and _t50r. In 2017 the width was taken
//   on a separate 100 ms cut aligned on the 50% rise, about a peak searched for
//   in the first 2 ms after it, and area was integrated over that width; today's
//   code measures from the detection peak. (_t50r: see detect.oracle.test.ts.)
// - Events the port keeps that Igor's lists lack are counted and pinned. Today's
//   area test is not 2017's, so some of them were turned down by the 2017 area
//   test; others were deleted in review. Not sorted out: neither says anything
//   about the sign.

import { describe, expect, it } from "vitest";
import { detectEvents, type DetectParams } from "./detect.ts";
import { smoothBox, wave, waveStats, x2pnt, type Wave } from "./igorOps.ts";
import { oracleCell } from "../testing/oracle.ts";

const cell = oracleCell("gaba20170810b");

const EXPECT: Record<number, {
  levels: number; igor: number;
  /** Igor's derivative peak times the port puts on a neighbouring, all but equal, sample. */
  nearTies: number[];
  /** Igor's events the port turns down, with today's peak smoothing. */
  failsToday: number[];
  /** Events the port keeps that Igor's list lacks. */
  extras: number;
  /** Igor's events whose peak time today's smoothing moves. */
  peakMoved: number;
  /** Igor's events whose peak time the 2017 way is a tie away. */
  peakTie2017: number[];
}> = {
  6: { levels: 1418, igor: 242, nearTies: [14.1577, 30.8012, 67.7787, 99.9472], failsToday: [], extras: 36, peakMoved: 9, peakTie2017: [] },
  10: { levels: 1034, igor: 187, nearTies: [], failsToday: [], extras: 35, peakMoved: 5, peakTie2017: [] },
  12: { levels: 970, igor: 192, nearTies: [55.8233, 112.1501], failsToday: [36.1602], extras: 39, peakMoved: 9, peakTie2017: [97.2884] },
  16: { levels: 1022, igor: 185, nearTies: [4.8859, 54.598], failsToday: [], extras: 29, peakMoved: 7, peakTie2017: [] },
};

describe.skipIf(!cell)("detector vs Igor 2017 on outward events: 20170810b GABA PSCs", () => {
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
      preDerivSmooth: 11, derivSmooth: 1, derivThreshold_pA_ms: 10, derivMinWidth_ms: 0.5, windowSearch_ms: 2, sign: 1,
      peakThreshold_pA: 5, peakSmooth: 3, areaThreshold_pA_ms: 1, baseOffset_ms: 2, baseDuration_ms: 5,
      traceDuration_ms: 100, traceOffset_ms: 10,
    });
  });

  /** The 2017 peak: the raw trace from the derivative peak to one window search later, duplicated, box-smoothed, its maximum. */
  const peak2017 = (raw: Wave, derivTime: number): [number, number] => {
    const p0 = x2pnt(raw, derivTime);
    const p1 = x2pnt(raw, derivTime + params.windowSearch_ms * 1e-3);
    const st = waveStats(smoothBox({ y: raw.y.slice(p0, p1 + 1), x0: raw.x0 + p0 * raw.dx, dx: raw.dx }, params.peakSmooth));
    return [st.max, st.maxLoc];
  };
  const near = (list: number[], t: number) => list.some((x) => Math.abs(x - t) < 5e-5);

  for (const s of [6, 10, 12, 16]) {
    it(`s${s}: Igor's crossings, events, derivative peaks and peaks`, () => {
      const base = `20170810bg1s${s}sw1t1`;
      const want = EXPECT[s];
      const raw = wave(c.wave(base) as Float32Array, c.waves[base].dx!);
      const r = detectEvents(raw, params);
      // with no peak or area threshold, so that Igor's events today's thresholds turn down are measured too
      const all = detectEvents(raw, { ...params, peakThreshold_pA: 0, areaThreshold_pA_ms: 0 });

      const lev = c.wave(`${base}_lev`);
      expect(lev.length).toBe(want.levels);
      expect(r.levels.length).toBe(want.levels);
      for (let k = 0; k < lev.length; k++) expect(Math.abs(r.levels[k] - lev[k])).toBeLessThan(1e-7);

      const dtb = c.wave(`${base}_dtb`);
      expect(dtb.length).toBe(want.igor);
      const kept = new Map(r.events.map((e) => [Math.fround(e.derivTime), e]));
      const byTime = new Map(all.events.map((e) => [Math.fround(e.derivTime), e]));
      const notKept: number[] = [];
      const ties: number[] = [];
      for (let k = 0; k < dtb.length; k++) {
        if (!byTime.has(dtb[k])) ties.push(+dtb[k].toFixed(4));
        else if (!kept.has(dtb[k])) notKept.push(+dtb[k].toFixed(4));
      }
      expect(ties).toEqual(want.nearTies);
      expect(notKept).toEqual(want.failsToday);
      const igorTimes = new Set(dtb);
      expect(r.events.filter((e) => !igorTimes.has(Math.fround(e.derivTime)) && !near(want.nearTies, e.derivTime)).length).toBe(want.extras);

      const [der, ptb, pk2, pks] = ["_der", "_ptb", "_pk2", "_pks"].map((x) => c.wave(base + x));
      let moved = 0;
      const tie2017: number[] = [];
      for (let k = 0; k < dtb.length; k++) {
        const e = byTime.get(dtb[k]);
        if (!e) continue;
        expect(Math.abs(e.deriv - der[k]) / der[k], `_der[${k}]`).toBeLessThan(2e-6);
        if (Math.fround(e.peakTime) !== ptb[k]) moved++;
        const [pk, pt] = peak2017(raw, e.derivTime);
        expect(Math.abs(pk - pk2[k]) / pks[k], `2017 peak [${k}]`).toBeLessThan(1e-6);
        expect(Math.abs(pk - e.baseline - pks[k]) / pks[k], `2017 amplitude [${k}]`).toBeLessThan(1e-5);
        if (Math.fround(pt) !== ptb[k]) tie2017.push(+dtb[k].toFixed(4));
      }
      expect(tie2017).toEqual(want.peakTie2017);
      expect(moved).toBe(want.peakMoved);
    }, 120_000);
  }
});

// The Igor built-ins against Igor itself, on 20200724a (loose patch, 10 kHz).
//
// Oracle: `20200724a analysis.pxp`, detected in 2020 with the BlastPanel-era
// derivDetectP2 (git 458d443, detection_routines_v4_0.ipf), settings in the
// experiment's root globals. That detector is not the one being ported, but it
// is built from the same Igor operations, so re-running its steps here tests
// each operation against Igor's own result.
//
// What is exact and what is not, and why:
// - The derivative is NOT bit-identical. Igor's box average differs from any
//   straightforward summation in the last float32 bit, and the derivative
//   (a difference of nearly equal neighbours) magnifies that. Every variant
//   tried is recorded in docs/parity.md. The error is < 3e-13 A/s against a
//   2e-8 A/s threshold, and the level crossings agree in number and to < 1e-7 s.
// - Everything located by WaveStats (derivative-peak and peak TIMES) is exact.
// - Values found by WaveStats agree to float32 rounding (the 2020 waves were float32).

import { describe, expect, it } from "vitest";
import { derivativeOf } from "./detect.ts";
import { findLevels, smoothBox, wave, waveStats, x2pnt, type Wave } from "./igorOps.ts";
import { oracleCell } from "../testing/oracle.ts";

const cell = oracleCell("20200724a");
const SERIES = [8, 9];

/** Igor duplicate/R=(a,b): nearest points, inclusive, x0 of the first point. */
const dup = (w: Wave, a: number, b: number): Wave => {
  const p0 = x2pnt(w, a);
  const p1 = x2pnt(w, b);
  return { y: w.y.slice(p0, p1 + 1), x0: w.x0 + p0 * w.dx, dx: w.dx };
};
const rel = (a: number, b: number) => Math.abs(a - b) / Math.abs(b);

describe.skipIf(!cell)("Igor ops vs Igor: 20200724a", () => {
  const c = cell!;
  const v = (cell?.variables ?? {}) as Record<string, number>; // read while registering tests, so must survive a skip
  const raw = (s: number) => wave(c.wave(`20200724ag1s${s}sw1t1`) as Float32Array, c.waves[`20200724ag1s${s}sw1t1`].dx!);

  for (const s of SERIES) {
    const base = `20200724ag1s${s}sw1t1`;

    it(`s${s}: smooth /B -> differentiate -> smooth /B matches Igor's derivative wave`, () => {
      const d = derivativeOf(raw(s), v.gpredsmooth, v.gdsmooth);
      const ig = c.wave(`${base}-deriv`);
      expect(d.y.length).toBe(ig.length);
      let maxAbs = 0;
      for (let i = 0; i < ig.length; i++) maxAbs = Math.max(maxAbs, Math.abs(d.y[i] - ig[i]));
      expect(maxAbs).toBeLessThan(3e-13); // threshold is 2e-8
    }, 60_000);

    it(`s${s}: FindLevels finds Igor's threshold crossings`, () => {
      const d = derivativeOf(raw(s), v.gpredsmooth, v.gdsmooth);
      const ours = findLevels(d, v.gdetectsign * v.gdthresh * 1e-9);
      const ig = c.wave(`${base}_lev`);
      expect(ours.length).toBe(ig.length);
      for (let i = 0; i < ig.length; i++) expect(Math.abs(ours[i] - ig[i])).toBeLessThan(1e-7);
    }, 60_000);

    it(`s${s}: WaveStats and chunk smoothing reproduce every event's derivative peak, peak and amplitude`, () => {
      const r = raw(s);
      const d = derivativeOf(r, v.gpredsmooth, v.gdsmooth);
      const lev = findLevels(d, v.gdetectsign * v.gdthresh * 1e-9);
      const chunk = v.gdpwin * 1e-3;
      const [dtb, der, ptb, pk2, pks] = ["_dtb", "_der", "_ptb", "_pk2", "_pks"].map((e) => c.wave(base + e));
      let li = 0;
      for (let k = 0; k < dtb.length; k++) {
        while (li + 1 < lev.length && lev[li + 1] <= dtb[k]) li++;
        const t0 = lev[li];
        // 2020: duplicate the derivative from the crossing, WaveStats the piece
        const ds = waveStats(dup(d, t0, t0 + chunk));
        expect(Math.fround(ds.minLoc), `event ${k} derivative peak time`).toBe(dtb[k]);
        expect(rel(ds.min, der[k]), `event ${k} derivative peak`).toBeLessThan(1e-6);
        // 2020: duplicate the raw from the derivative peak, smooth /B the piece (bounce ends)
        const T = dtb[k];
        const ps = waveStats(smoothBox(dup(r, T, T + chunk), v.gpsmooth));
        expect(Math.fround(ps.minLoc), `event ${k} peak time`).toBe(ptb[k]);
        expect(rel(ps.min, pk2[k]), `event ${k} peak`).toBeLessThan(3e-7);
        const baseline = waveStats(dup(r, T - (v.gbdur + v.gboffset) * 1e-3, T - v.gboffset * 1e-3)).avg;
        expect(rel(pk2[k] - baseline, pks[k]), `event ${k} amplitude`).toBeLessThan(1e-6);
      }
    }, 60_000);
  }
});

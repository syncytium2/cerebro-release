// The Kv kinetics (kinetics.ts) against Igor's masterKinetics on the lab's 2020 Kv experiment "fast mkp gnrh pna
// kv.pxp" (coding-project e58cd6f; docs/parity.md), and on the 2018 experiments "20180123 PNA.pxp" and
// "20180124 CON.pxp" (coding-project 8a65e8b, the code of the January 2018 analysis). Skips without the cases and the recordings:
// - data/oracle/kv/cases/<experiment>/*.json: every result Igor stored, with its settings and the intermediate waves
//   (tools/pxp_kv_oracle.py);
// - data/oracle/kv-dat/2020 and 2018/*.dat: the recordings the experiments loaded (docs/oracle-data.md).
// Igor's measurements are float32 and so are cerebro's: they agree to rounding. Its fits stop at a loose tolerance
// (V_FitTol 0.001 on chi-square): cerebro's converge further, so a fit passes when its V1/2 is within 0.1 mV of
// Igor's and its residual sum of squares is no larger than that of Igor's coefficients on the same points.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { openHeka, readTraceAsIgorWave } from "./heka.ts";
import { readStimTree, stimulationOf, sweepStimulus } from "./hekaStim.ts";
import type { Wave } from "./igorOps.ts";
import * as K from "./kinetics.ts";
import { fileSource } from "../node/fileSource.ts";

const ORACLE = [
  process.env.CEREBRO_ORACLE ?? "",
  join(import.meta.dirname, "..", "..", "data", "oracle"),
  join(homedir(), "cerebro", "data", "oracle"),
  join(homedir(), "Developer", "cerebro", "data", "oracle"),
].find((d) => d && existsSync(join(d, "kv", "cases")) && existsSync(join(d, "kv-dat", "2020")));
const CASES = ORACLE ? join(ORACLE, "kv", "cases") : "";
const DATS = ORACLE ? ["2020", "2018"].map((y) => join(ORACLE, "kv-dat", y)) : [];
// The experiment holds cell 20200311d twice, once under the datecode 20000311z (its waves are the same bytes)
const ALIAS: Record<string, string> = { "20000311z": "20200311d" };

interface Series { y: { x0: number; dx: number; y: (number | null)[] } }
interface Case {
  experiment: string;
  datecode: string;
  series: number;
  kinds: string[];
  settings: Record<string, number>;
  results: Record<string, Series["y"]>;
  subtractedSweep: number[];
}

const experiments = CASES && existsSync(CASES) ? readdirSync(CASES) : [];
const allCases: Case[] = experiments.flatMap((e) =>
  readdirSync(join(CASES, e)).filter((f) => f.endsWith(".json")).map((f) => JSON.parse(readFileSync(join(CASES, e, f), "utf8"))));

async function load(dc: string, sn: number) {
  const file = DATS.map((d) => join(d, (ALIAS[dc] ?? dc) + ".dat")).find((p) => existsSync(p))!;
  const src = await fileSource(file);
  try {
    const f = await openHeka(src);
    const s = f.groups[0].series[sn - 1];
    const current: Wave[] = [], vmon: Wave[] = [];
    for (const sw of s.sweeps) {
      current.push(await readTraceAsIgorWave(f, sw.traces[0]));
      vmon.push(await readTraceAsIgorWave(f, sw.traces[1]));
    }
    const tree = await readStimTree(f);
    const stims = s.sweeps.map((sw) => sweepStimulus(stimulationOf(tree!, sw)!, sw.index));
    return { current, vmon, stims, label: s.label };
  } finally {
    await src.close();
  }
}

const arr = (r: Series["y"]) => r.y.map((v) => (v === null ? NaN : v));
/** Largest relative difference; equal values (NaN with NaN too) count as 0. */
function maxRel(a: ArrayLike<number>, b: ArrayLike<number>): number {
  if (a.length !== b.length) return Infinity;
  let w = 0;
  for (let i = 0; i < a.length; i++) {
    if (a[i] === b[i] || (Number.isNaN(a[i]) && Number.isNaN(b[i]))) continue;
    w = Math.max(w, Math.abs(a[i] - b[i]) / Math.max(Math.abs(b[i]), 1e-30));
  }
  return w;
}
function maxAbs(a: ArrayLike<number>, b: ArrayLike<number>): number {
  if (a.length !== b.length) return Infinity;
  let w = 0;
  for (let i = 0; i < a.length; i++) w = Math.max(w, Math.abs(a[i] - b[i]));
  return w;
}
/** Residual sum of squares of the Boltzmann with coefficients `p` over the fitted range of `y`. */
function sse(y: Float32Array, axis: K.StepAxis, fit: K.BoltzmannFit, p: number[]): number {
  let s = 0;
  for (let i = 0; i < y.length; i++) {
    const x = axis.start + i * axis.step;
    if (x < fit.from - 1e-9 || x > fit.to + 1e-9 || !Number.isFinite(y[i])) continue;
    s += (y[i] - K.boltzmann.f(p, x)) ** 2;
  }
  return s;
}
function checkFit(y: Float32Array, axis: K.StepAxis, fit: K.BoltzmannFit, igor: number[]) {
  expect(fit.converged).toBe(true);
  expect(Math.abs(fit.coef[1] - igor[1])).toBeLessThan(1e-4);
  expect(sse(y, axis, fit, fit.coef)).toBeLessThanOrEqual(sse(y, axis, fit, igor) * (1 + 1e-9));
}
const region = (st: Record<string, number>, r: number) => ({
  start: st[`mkp_r${r}start`], dur: st[`mkp_r${r}dur`], end: st[`mkp_r${r}end`],
});

// Each experiment: its cases (activation, inactivation, SIRI), the code that made them and the sweeps its axis was read
// from. The 2018 experiments were analysed in January 2018 with the code of coding-project's first commit, 8a65e8b
// (the same files as the lab server's "td analysis Igor7 20180226.zip"; kinetics.ts, header).
const EXPECTED: Record<string, { act: number; inact: number; siri: number; code: K.KineticsCode; axisSweeps: [number, number] }> = {
  "fast mkp gnrh pna kv": { act: 9, inact: 9, siri: 10, code: "e58cd6f", axisSweeps: [2, 3] },
  "20180123 PNA": { act: 5, inact: 5, siri: 6, code: "8a65e8b", axisSweeps: [1, 2] },
  "20180124 CON": { act: 5, inact: 5, siri: 6, code: "8a65e8b", axisSweeps: [1, 2] },
};

// The experiment stores the panel's settings as last used, not those of each result. Two 2018 cells' sustained currents
// were measured with region 1 ending at 0.18 s (the window 0.16 to 0.18 s), not the 0.21 s stored: the only end, by a
// search over 0.17 to 0.5 s in 0.1 ms steps and four widths, that gives Igor's values. Their peaks use the settings stored.
const SUSTAINED_END: Record<string, number> = { "20180123c": 0.18, "20180123d": 0.18 };

for (const experiment of Object.keys(EXPECTED)) describe.skipIf(!experiments.includes(experiment))(`Kv kinetics against Igor's masterKinetics: ${experiment} (${EXPECTED[experiment].code})`, { timeout: 60_000 }, () => {
  const { axisSweeps, code } = EXPECTED[experiment];
  const old = code === "8a65e8b";
  const cases = experiments.includes(experiment) ? allCases.filter((c) => c.experiment.replace(/\.pxp$/, "") === experiment) : [];
  it("has the cases", () => {
    const e = EXPECTED[experiment];
    expect(cases.filter((c) => c.kinds.includes("_aPk")).length).toBe(e.act);
    expect(cases.filter((c) => c.kinds.includes("_iPk")).length).toBe(e.inact);
    expect(cases.filter((c) => c.kinds.includes("_SIRI")).length).toBe(e.siri);
  });

  for (const c of cases.filter((c) => c.kinds.includes("_aPk"))) {
    it(`activation ${c.datecode} s${c.series}`, async () => {
      // the sustained current comes from the cell's subtraction series, the one that holds _aSS
      const ss = cases.find((x) => x.datecode === c.datecode && x.kinds.includes("_aSS") && x !== c);
      const raw = await load(c.datecode, c.series);
      const sub = ss ? await load(ss.datecode, ss.series) : null;
      const st = c.settings, R = c.results;
      const axis = K.stepAxisAsIgor(raw.vmon, st.mkp_r1start + 0.015, axisSweeps);
      // the sustained current's axis: from the subtraction series (e58cd6f), the default -110 mV by 10 mV (8a65e8b)
      const subAxis = !sub ? undefined : old ? { start: -0.11, step: 0.01 } : K.stepAxisAsIgor(sub.vmon, st.mkp_r1start + 0.015, axisSweeps);
      expect([axis.start, axis.step]).toEqual([R._aPk.x0, R._aPk.dx].map((v) => Math.round(v * 1000) / 1000));
      // the protocol starts at -110 mV: Igor's 2020 axis is one step late, its 2018 axis right
      expect(K.stepAxisFromStimulus(raw.stims, st.mkp_r1start + 0.015)).toEqual({ start: -0.11, step: 0.01 });
      const r = K.activation({ raw: raw.current, sub: sub?.current ?? null, region: region(st, 1), axis, subAxis, code });
      if (SUSTAINED_END[c.datecode] !== undefined && sub) {
        const r1 = { ...region(st, 1), end: SUSTAINED_END[c.datecode] };
        r.sustained = K.activation({ raw: raw.current, sub: sub.current, region: r1, axis, subAxis, code }).sustained;
      }
      const p = r.peak;
      expect(maxRel(p.current, arr(R._aPk))).toBeLessThan(1e-6);
      expect(maxAbs(p.timing, arr(R._aPk_timing))).toBeLessThan(1e-9);
      expect(maxRel(p.gGHK, arr(R._aPk_gGHK))).toBeLessThan(1e-6);
      expect(maxRel(p.gNorm, arr(R._aPk_gGHK_n))).toBeLessThan(1e-6);
      if (R._aPk_p) expect(maxRel(p.perm, arr(R._aPk_p))).toBeLessThan(1e-6);
      checkFit(p.gNorm, axis, p.fit, R._aPk_gGHK_nC.y as number[]);
      if (ss) {
        const q = r.sustained!, Q = ss.results;
        expect([subAxis!.start, subAxis!.step]).toEqual([Q._aSS.x0, Q._aSS.dx].map((v) => Math.round(v * 1000) / 1000));
        expect(maxRel(q.current, arr(Q._aSS))).toBeLessThan(1e-6);
        expect(maxAbs(q.timing, arr(Q._aSS_timing))).toBeLessThan(1e-9);
        expect(maxRel(q.gNorm, arr(Q._aSS_gGHK_n))).toBeLessThan(1e-6);
        checkFit(q.gNorm, subAxis!, q.fit, Q._aSS_gGHK_nC.y as number[]);
      }
    });
  }

  for (const c of cases.filter((c) => c.kinds.includes("_iPk"))) {
    it(`inactivation ${c.datecode} s${c.series}`, async () => {
      const raw = await load(c.datecode, c.series);
      const st = c.settings, R = c.results;
      const axis = K.stepAxisAsIgor(raw.vmon, st.mkp_r2start - 0.1 * st.mkp_r2dur, axisSweeps);
      expect([axis.start, axis.step]).toEqual([R._iPk.x0, R._iPk.dx].map((v) => Math.round(v * 1000) / 1000));
      expect(K.stepAxisFromStimulus(raw.stims, st.mkp_r2start - 0.1 * st.mkp_r2dur)).toEqual({ start: -0.11, step: 0.01 });
      // The experiment keeps every sweep it was ever subtracted with (subSw<k>): the result is one of them
      const tries = c.subtractedSweep.map((k) => ({
        k, r: K.inactivation({ raw: raw.current, subtractSweep: k, region: region(st, 2), axis, code }),
      }));
      const hit = tries.filter((t) => maxRel(t.r.current, arr(R._iPk)) < 1e-6);
      expect(hit.map((t) => t.k)).toHaveLength(1);
      const r = hit[0].r;
      expect(maxAbs(r.timing, arr(R._iPk_timing))).toBeLessThan(1e-9);
      expect(maxRel(r.norm, arr(R._iPk_n))).toBeLessThan(1e-6);
      const igor = (R._iPk_nC.y as number[]).slice(0, 3);
      expect(r.fit.converged).toBe(true);
      expect(Math.abs(r.fit.coef[1] - igor[1])).toBeLessThan(1e-4);
      // all three free and rounded to float32, as Igor keeps them
      expect(sse(r.norm, axis, r.fit, r.fit.coef)).toBeLessThanOrEqual(sse(r.norm, axis, r.fit, igor) * (1 + 1e-6));
    });
  }

  for (const c of cases.filter((c) => c.kinds.includes("_SIRI"))) {
    it(`SIRI ${c.datecode} s${c.series}`, async () => {
      const raw = await load(c.datecode, c.series);
      const st = c.settings, R = c.results;
      // the variable segment is the one whose duration changes; the test pulse is the segment after it
      const seg0 = raw.stims[0].segments;
      const v = seg0.findIndex((g, j) => raw.stims.some((s) => s.segments[j].duration !== g.duration));
      expect(v).toBeGreaterThanOrEqual(0);
      const testStart = raw.stims.map((s) => s.segments[v + 1].traceStart ?? NaN);
      const interval = raw.stims.map((s) => s.segments[v].duration);
      const kind = /rec/i.test(raw.label) ? "RI" : "SI";
      expect(c.subtractedSweep).toHaveLength(1);
      const r = K.siri({
        raw: raw.current, testStart, interval, kind, subtractSweep: c.subtractedSweep[0],
        region: region(st, kind === "SI" ? 3 : 4), code,
      });
      expect(maxRel(r.current, arr(R._SIRI))).toBeLessThan(1e-6);
      expect(maxAbs(r.timing, arr(R._SIRI_timing))).toBeLessThan(1e-9);
      expect(maxRel(r.norm, arr(R._SIRI_n))).toBeLessThan(1e-6);
      expect(maxRel(r.interval, arr(R._SIRItiming))).toBe(0);
    });
  }
});

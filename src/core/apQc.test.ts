// AP and QC measures on synthetic sweeps whose answers are known in closed form. These test the arithmetic, not
// agreement with Igor: no Igor oracle exists yet for any of them (ADR c89e).

import { describe, expect, it } from "vitest";
import { wave } from "./igorOps.ts";
import { PRESETS, box2way, firstAp, fitExp, passiveQc, stepOf, valueAt, type ApQcSettings, type Step } from "./apQc.ts";

const RATE = 20000;
const dt = 1 / RATE;
const S: ApQcSettings = { ...PRESETS["Lab, other cells (2 V/s)"] };

function sweep(dur: number, f: (t: number) => number): Float32Array {
  const n = Math.round(dur * RATE);
  const y = new Float32Array(n);
  for (let i = 0; i < n; i++) y[i] = f(i * dt);
  return y;
}

describe("stepOf", () => {
  it("finds onset, offset, size and holding current, ignoring a shorter test pulse", () => {
    const st = sweep(1, (t) => (t >= 0.01 && t < 0.02 ? -50e-12 : t >= 0.1 && t < 0.6 ? 80e-12 : 0) + 5e-12);
    const s = stepOf(st, RATE)!;
    expect(s.on).toBeCloseTo(0.1, 6);
    expect(s.off).toBeCloseTo(0.6, 6);
    expect(s.amp).toBeCloseTo(80e-12, 15);
    expect(s.base).toBeCloseTo(5e-12, 15);
  });
  it("gives null for a flat stimulus", () => expect(stepOf(new Float32Array(100), RATE)).toBeNull());
  it("takes a noisy 0 pA sweep as no step, and still finds −20 pA under the same noise (DANDI 000292, sweep 8)", () => {
    let seed = 7;
    const jitter = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 3e-12; // ±1.5 pA
    expect(stepOf(sweep(2, () => jitter()), RATE)).toBeNull();
    const s = stepOf(sweep(2, (t) => (t >= 0.0428 && t < 1.0428 ? -20e-12 : 0) + jitter()), RATE)!;
    expect(s.amp * 1e12).toBeCloseTo(-20, 0);
    expect(s.on).toBeCloseTo(0.0428, 3);
  });
});

describe("box2way", () => {
  it("leaves a straight line straight away from the ends, and n <= 1 alone", () => {
    const w = wave(Float32Array.from({ length: 50 }, (_, i) => i), 1);
    const b = box2way(w, 7);
    for (let i = 8; i < 42; i++) expect(b.y[i]).toBeCloseTo(i, 4);
    expect(box2way(w, 1)).toBe(w);
  });
});

describe("fitExp", () => {
  it("recovers c, a and tau", () => {
    const t = Float64Array.from({ length: 400 }, (_, i) => i * 1e-4);
    const y = Float64Array.from(t, (x) => -0.07 - 0.004 * Math.exp(-x / 0.012));
    const f = fitExp(t, y, 1e-4, 0.1)!;
    expect(f.tau).toBeCloseTo(0.012, 6);
    expect(f.c).toBeCloseTo(-0.07, 6);
    expect(f.a).toBeCloseTo(-0.004, 6);
  });
});

describe("passiveQc", () => {
  // RC membrane: base -70 mV, R 200 MΩ, tau 20 ms (C 100 pF), step -20 pA from 0.1 to 0.6 s, plus an unbalanced
  // electrode resistance Rs that adds I·Rs at once.
  const step: Step = { on: 0.1, off: 0.6, amp: -20e-12, base: 0 };
  const R = 200e6, tau = 0.02;
  const make = (Rs: number) =>
    wave(
      sweep(1, (t) => {
        if (t < step.on) return -0.07;
        if (t < step.off) return -0.07 + step.amp * R * (1 - Math.exp(-(t - step.on) / tau)) + step.amp * Rs;
        const vEnd = step.amp * R * (1 - Math.exp(-(step.off - step.on) / tau));
        return -0.07 + vEnd * Math.exp(-(t - step.off) / tau);
      }),
      dt,
    );

  it("measures R, tau and C on a balanced bridge, and does not flag it", () => {
    const q = passiveQc(make(0), step, S);
    expect(q.rin_MOhm).toBeCloseTo(200, 0);
    expect(q.tau_ms!).toBeCloseTo(20, 1);
    expect(q.cm_pF!).toBeCloseTo(100, 0);
    expect(Math.abs(q.bridgeOn_MOhm!)).toBeLessThan(0.5);
    expect(Math.abs(q.bridgeOff_MOhm)).toBeLessThan(0.5);
    expect(q.bridgeFlag).toBe(false);
    expect(q.sagRatio).toBeCloseTo(0, 2);
    expect(q.fitR2!).toBeGreaterThan(0.99);
    // the recovery is the same membrane relaxing: the same tau
    expect(q.tauOff_ms!).toBeCloseTo(20, 0);
    expect(q.fitOffR2!).toBeGreaterThan(0.99);
  });

  it("reads a 10 MΩ unbalanced bridge at both edges and flags it", () => {
    const q = passiveQc(make(10e6), step, S);
    expect(q.bridgeOn_MOhm!).toBeCloseTo(10, 0);
    expect(q.bridgeOff_MOhm).toBeCloseTo(10, 0);
    expect(q.bridgeFlag).toBe(true);
    // the electrode's share is in the steady state too: the reported Rin is R + Rs
    expect(q.rin_MOhm).toBeCloseTo(210, 0);
  });

  it("measures sag", () => {
    // falls fast towards −10 mV, then an h-like current pulls it back by 4 mV
    const shape = (x: number) => -0.01 * (1 - Math.exp(-x / 0.01)) + 0.004 * (1 - Math.exp(-x / 0.08));
    const v = wave(sweep(1, (t) => -0.07 + (t >= step.on && t < step.off ? shape(t - step.on) : 0)), dt);
    let min = 0;
    for (let x = 0; x < 0.5; x += 1e-5) min = Math.min(min, shape(x));
    const expected = (shape(0.5) - min) / (0 - min);
    const q = passiveQc(v, step, S);
    expect(q.sagRatio).toBeCloseTo(expected, 2);
    expect(q.sagRatio).toBeGreaterThan(0.2);
  });
});

describe("firstAp", () => {
  // A Gaussian AP: rest -60 mV, peak +40 mV at 0.2 s, width 0.4 ms, during a step from 0.1 to 0.6 s.
  const step: Step = { on: 0.1, off: 0.6, amp: 100e-12, base: 0 };
  const tp = 0.2, w = 0.0004;
  const V = (t: number) => -0.06 + 0.1 * Math.exp(-(((t - tp) / w) ** 2));
  const dV = (t: number) => -2 * ((t - tp) / (w * w)) * (V(t) + 0.06);
  const v = wave(sweep(1, V), dt);
  /** The time the analytic rising dV/dt first exceeds c. */
  const exact = (f: (t: number) => number, c: number) => {
    let t = tp - 8 * w;
    while (f(t) < c) t += 1e-8;
    return t;
  };

  it("unsmoothed: d1 lands on the analytic crossing, and the AP measures come out of it", () => {
    const a = firstAp(v, step, { ...S, dsmooth: 1 })!;
    expect(a.count).toBe(1);
    const d1 = a.thresholds.find((t) => t.method === "d1")!;
    expect(Math.abs(d1.t! - exact(dV, 2))).toBeLessThan(dt);
    expect(a.peak_mV).toBeCloseTo(40, 0);
    expect(a.amplitude_mV!).toBeCloseTo(a.peak_mV - valueAt(v, d1.t!) * 1e3, 4);
    // half-width at half amplitude above threshold, for a Gaussian with threshold near rest: about 2·w·sqrt(ln 2)
    expect(a.halfWidth_ms!).toBeGreaterThan(0.6);
    expect(a.halfWidth_ms!).toBeLessThan(0.7);
    expect(a.latency_ms!).toBeCloseTo((d1.t! - step.on) * 1e3, 9);
  });

  it("orders the methods as their definitions require, and smoothing moves d1 by less than a sample or two", () => {
    const a = firstAp(v, step, S)!;
    const t = Object.fromEntries(a.thresholds.map((x) => [x.method, x.t!]));
    expect(Math.abs(t.d1 - exact(dV, 2))).toBeLessThan(3 * dt);
    // every threshold is before the dV/dt peak and after the onset
    for (const m of ["d1", "d2", "frac", "d2max", "d3max"]) {
      expect(t[m]).toBeGreaterThan(step.on);
      expect(t[m]).toBeLessThan(a.dpeakTime);
    }
    // the peak of the 3rd derivative comes before the peak of the 2nd
    expect(t.d3max).toBeLessThan(t.d2max);
  });

  it("does not stop on an AP the stimulus drove over the cutoff: d1 is reported with a note about the onset", () => {
    // a dcPSP-like ramp at 5 V/s from the onset, then the AP
    const ramp = wave(sweep(0.3, (t) => (t < step.on ? -0.07 : -0.07 + 5 * (t - step.on)) + (t > 0.104 ? V(t + 0.094) + 0.06 : 0)), dt);
    const a = firstAp(ramp, { ...step, off: 0.25 }, S)!;
    const d1 = a.thresholds.find((x) => x.method === "d1")!;
    const d2 = a.thresholds.find((x) => x.method === "d2")!;
    expect(d1.t === null || /onset/.test(d1.note)).toBe(true);
    expect(d2.t).not.toBeNull();
    expect(d2.t!).toBeGreaterThan(0.104);
  });

  it("gives null with no AP in the step", () => {
    expect(firstAp(wave(sweep(1, () => -0.07), dt), step, S)).toBeNull();
  });
});

describe("the tables", async () => {
  const { apColumns, qcColumns, conciseIds, grid, provenanceLines, toCsv, toTsv, toHtml } = await import("./apQcTable.ts");
  const { PRESETS: P } = await import("./apQc.ts");
  const s = P["Lab, GnRH (1 V/s)"];
  const row = {
    record: "c1", source: "c1.dat", reading: "stored mV, pA", rate: 20000, protocol: "steps, \"long\"", steps: [], rheobaseIndex: null,
    rheobaseChosenBy: "smallest step with an AP", qcIndex: null, qcChosenBy: "person", ap: null, qc: null,
    rheobase_pA: null, holding_pA: null, qcHolding_pA: 3, qcStep_pA: null, notes: ["a, b", "c"], checks: [], settings: s,
  } as const;
  it("splits QC from AP, with the record in both and Rs as an empty placeholder", () => {
    const q = grid([row as never], qcColumns(s, "v"));
    const a = grid([row as never], apColumns(s, "v"));
    expect(q[0][0]).toBe("Record");
    expect(a[0][0]).toBe("Record");
    expect(q[0].some((h) => h.startsWith("Rs (MΩ)"))).toBe(true);
    expect(q[1][q[0].findIndex((h) => h.startsWith("Rs"))]).toBe("");
    expect(q[1][q[0].indexOf("Holding current (pA)")]).toBe("3.0");
    expect(a[0]).toContain("Threshold: 1st derivative cutoff, 1 V/s (mV)");
    expect(q[0].some((h) => h.startsWith("Threshold"))).toBe(false);
  });
  it("has a concise set that keeps the record and leaves out provenance columns", () => {
    const ids = conciseIds(apColumns(s, "v"));
    expect(ids[0]).toBe("record");
    expect(ids).toContain("thrRef");
    expect(ids).not.toContain("settings");
    expect(conciseIds(qcColumns(s, "v"))).toEqual(["record", "holding", "base", "rin", "tau", "tauOff", "cm", "rs", "bridgeFlag", "checks"]);
  });
  it("carries provenance into CSV as # lines whatever the columns, and names files read another way", () => {
    const lines = provenanceLines([row as never], "cerebro v1", "2026-11-14");
    expect(lines.join(" ")).toMatch(/Against Igor: AP measures by Igor's method \(1st derivative, smoothed dV\/dt\)/);
    expect(lines.join(" ")).toMatch(/c1 stored mV, pA/);
    expect(lines.join(" ")).toMatch(/chosen by a person: c1/);
    const csv = toCsv([["Record"], ["c1"]], lines);
    expect(csv.split("\r\n")[0]).toMatch(/^\ufeff# Made by/);
    expect(toCsv([["a"], ['x,"y"']])).toContain('"x,""y"""');
    expect(toTsv([["a", "b"], ["1\t2", "3"]])).toBe("a\tb\n1 2\t3\n");
    expect(toHtml([["<a>"], ["&"]], "x", ["n<"])).toContain("n&lt;");
  });
});

describe("plausibility", async () => {
  const { rmpFromComments } = await import("./apQc.ts");
  it("reads an RMP from comments as they were typed", () => {
    expect(rmpFromComments(["C5,  L5, RMP: -75.2 mv"])).toBe(-75.2);
    expect(rmpFromComments(["C4, L5, RMP: --59.4 mv"])).toBe(-59.4);
    expect(rmpFromComments(["C6 RMP -63..2 mv;layer 5,"])).toBe(-63.2);
    expect(rmpFromComments(["no rest given"])).toBeNull();
  });
});

describe("checks on opening", async () => {
  const { importChecks } = await import("./apQc.ts");
  const { readCcSweeps, CC_FORMAT } = await import("./ccSweeps.ts");
  const make = (mv: (t: number) => number, comments: string[], flags: string[] = []) => {
    const n = 2000;
    const y = new Float32Array(2 * n);
    for (let i = 0; i < n; i++) y[i] = mv(i / 10000);
    const ser = (at: number, type: string, unit: string, conversion: number) => ({ name: "s", type, unit, conversion, offset: 0, rate: 10000, startingTime: 0, n, dtype: "float32", sweepNumber: 0, stimulusDescription: "", description: { comments }, at });
    return readCcSweeps({ format: CC_FORMAT, tool: { name: "t", version: null, versionDate: null, born: null, commit: null, line: "" }, source: { file: "x", sha256: "" }, name: "x", subject: {}, sessionDescription: "", experimentDescription: "", samples: { file: "x", dtype: "float32", endian: "little", count: 2 * n }, sweeps: [{ response: ser(0, "CurrentClampSeries", "volts", 1e-3), stimulus: ser(n, "CurrentClampStimulusSeries", "amperes", 1e-12), flags }] }, y.buffer);
  };
  it("passes a plausible record", () => expect(importChecks(make(() => -65, ["RMP: -66 mv"]), "file")).toEqual([]));
  it("flags a voltage beyond ±200 mV and a level far from the commented RMP", () => {
    const f = importChecks(make((t) => (t > 0.1 && t < 0.11 ? 250 : -50), ["C6 RMP -63..2 mv;layer 5,"]), "file");
    expect(f.join(" ")).toMatch(/250 mV/);
    expect(f.join(" ")).toMatch(/RMP -63.2 mV/);
  });
  it("names a self-contradicting file, and goes no further until a reading is chosen", () => {
    const f = importChecks(make(() => 900, [], ["response conversion 1e-12 does not scale a stored voltage to volts"]), null);
    expect(f).toEqual(["the file contradicts itself: response conversion 1e-12 does not scale a stored voltage to volts"]);
  });
});

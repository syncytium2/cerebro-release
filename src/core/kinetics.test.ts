import { describe, expect, it } from "vitest";
import type { Wave } from "./igorOps.ts";
import * as K from "./kinetics.ts";
import { levmar } from "./levmar.ts";

const wave = (y: number[], dx = 1e-4, x0 = 0): Wave => ({ y: Float32Array.from(y), x0, dx });

describe("levmar", () => {
  it("recovers a Boltzmann from its own points, with A held", () => {
    const xs = Array.from({ length: 19 }, (_, i) => -0.1 + 0.01 * i);
    const ys = xs.map((x) => K.boltzmann.f([1, -0.012, 2.7], x));
    const r = levmar(K.boltzmann, xs, ys, [1, -0.03, 3.5], { hold: [true, false, false] });
    expect(r.converged).toBe(true);
    expect(r.p[0]).toBe(1);
    expect(r.p[1]).toBeCloseTo(-0.012, 9);
    expect(r.p[2]).toBeCloseTo(2.7, 7);
  });
  it("fits an inactivation curve (z < 0), all free", () => {
    const xs = Array.from({ length: 12 }, (_, i) => -0.11 + 0.01 * i);
    const ys = xs.map((x) => K.boltzmann.f([0.98, -0.058, -4.8], x));
    const r = levmar(K.boltzmann, xs, ys, [1, -0.05, -5]);
    expect(r.p[1]).toBeCloseTo(-0.058, 8);
    expect(r.p[2]).toBeCloseTo(-4.8, 6);
  });
});

describe("pieces of masterKinetics", () => {
  it("subtractSweep takes the chosen sweep from every sweep, itself included", () => {
    const s = K.subtractSweep([wave([1, 2, 3]), wave([5, 5, 5])], 2);
    expect(Array.from(s[0].y)).toEqual([-4, -3, -2]);
    expect(Array.from(s[1].y)).toEqual([0, 0, 0]);
  });
  it("normalizeToMax divides by the mean around the maximum", () => {
    expect(Array.from(K.normalizeToMax(Float32Array.from([1, 2, 4, 2]), 0))).toEqual([0.25, 0.5, 1, 0.5]);
    expect(Array.from(K.normalizeToMax(Float32Array.from([1, 2, 4, 3]), 1))).toEqual([1 / 3, 2 / 3, 4 / 3, 1].map(Math.fround)); // float32, as Igor's waves
  });
  it("the GHK driving force for K changes sign at E_K", () => {
    expect(K.ghkDrivingForceK(0.03)).toBeGreaterThan(0);
    expect(K.ghkDrivingForceK(-0.12)).toBeLessThan(0);
  });
  it("stepAxisAsIgor reads sweeps 2 and 3 (the 2020 code), rounding to 10 mV", () => {
    // a family stepping -110, -100, -90 mV: Igor of 2020 gives -100 mV as the first step
    const vm = [-0.1103, -0.0998, -0.0902].map((v) => wave(Array(200).fill(v)));
    expect(K.stepAxisAsIgor(vm, 0.015)).toEqual({ start: -0.1, step: 0.01 });
    expect(K.stepAxisAsIgor(vm, 0.015, [1, 2])).toEqual({ start: -0.11, step: 0.01 });
  });
  it("alignOnTestPulse puts x = 0 at the test pulse and keeps from -99 ms", () => {
    const w = wave(Array.from({ length: 5000 }, (_, i) => i), 1e-4);
    const a = K.alignOnTestPulse(w, 0.2, 0.05);
    expect(a.x0).toBeCloseTo(-0.099, 12);
    expect(a.y[0]).toBe(1010); // x = -0.099 is sample 1010 of the original (0.101 s)
    expect(a.y.length).toBe(1491); // both ends kept: -99 ms to +50 ms
  });
});

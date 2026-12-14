import { describe, expect, it } from "vitest";
import { wave } from "./igorOps.ts";
import { bridgeJumps, corrected, currentAt, edgeJump, fitLine, median } from "./bridge.ts";

const RATE = 20000;
/** A cell with an instantaneous I·Rs at each edge and a membrane that charges with tau (s). */
function sweep(I: number, Rs: number, R = 150e6, tau = 0.02) {
  const n = RATE;
  const y = new Float32Array(n);
  const on = 0.1, off = 0.6;
  let vmem = 0;
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    const inStep = t >= on && t < off;
    const target = inStep ? I * R : 0;
    vmem += (target - vmem) * (1 - Math.exp(-1 / RATE / tau));
    y[i] = -0.07 + vmem + (inStep ? I * Rs : 0);
  }
  return { v: wave(y, 1 / RATE), step: { on, off, amp: I, base: 0 } };
}

describe("bridge jumps", () => {
  it("reads Rs at both edges, positive, from a pure series resistance", () => {
    const { v, step } = sweep(-100e-12, 20e6, 150e6, 1e9); // a membrane too slow to move in 0.2 ms
    const j = bridgeJumps(v, step)!;
    expect(j.onset_MOhm).toBeCloseTo(20, 2);
    expect(j.offset_MOhm).toBeCloseTo(20, 2);
  });

  it("reads a little above Rs when the membrane charges within the window, and zero for a balanced bridge", () => {
    const j = bridgeJumps(sweep(-100e-12, 20e6).v, sweep(-100e-12, 20e6).step)!;
    expect(j.onset_MOhm).toBeGreaterThan(20);
    expect(j.onset_MOhm).toBeLessThan(22.5);
    const b = bridgeJumps(sweep(-100e-12, 0, 150e6, 1e9).v, sweep(-100e-12, 0, 150e6, 1e9).step)!;
    expect(Math.abs(b.onset_MOhm)).toBeLessThan(0.01);
  });

  it("is not measured on a positive step", () => {
    const { v, step } = sweep(100e-12, 20e6);
    expect(bridgeJumps(v, step)).toBeNull();
  });

  it("averages the samples 0.08 to before 0.2 ms after the edge, and the 0.2 ms before it", () => {
    const y = new Float32Array(100);
    for (let i = 50; i < 100; i++) y[i] = i - 49; // 1, 2, 3 … from the edge at 50
    const j = edgeJump(wave(y, 1 / RATE), 50);
    expect(j.before).toBe(0);
    expect(j.after).toBe((3 + 4) / 2); // samples 52 and 53: 0.10 and 0.15 ms after the edge
  });

  it("corrects V by I·Rs only within the step", () => {
    const step = { on: 0.1, off: 0.7, amp: 200e-12, base: 0 };
    expect(currentAt(step, 0.2)).toBe(200e-12);
    expect(currentAt(step, 0.78)).toBe(0);
    expect(currentAt(step, 0.05)).toBe(0);
    expect(currentAt(null, 0.2)).toBe(0);
    expect(corrected(-41, currentAt(step, 0.2), 20)).toBeCloseTo(-45, 9);
    expect(corrected(-45, currentAt(step, 0.78), 20)).toBe(-45);
    expect(corrected(-41, 200e-12, null)).toBeNull();
  });

  it("fits a line and takes a median", () => {
    const f = fitLine([0.17, 0.19, 0.21], [43.4, 43.8, 44.2])!;
    expect(f.b).toBeCloseTo(20, 9);
    expect(fitLine([0.1], [1])).toBeNull();
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 2, 3])).toBe(2.5);
    expect(median([])).toBeNull();
  });
});

import { describe, expect, it } from "vitest";
import { wave } from "./igorOps.ts";
import { classOf, classSummary, isSquare, rheobaseAp, rheobaseLeftOut, ruleText, sweepSpikes } from "./spikeClass.ts";

const RATE = 20000;
const step = (amp: number) => ({ on: 0.1, off: 0.6, amp, base: 0 });
// Gaussian APs at these peak times on a −65 mV rest
function vm(peaks: number[]) {
  const n = RATE;
  const y = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    y[i] = -0.065 + peaks.reduce((s, tp) => s + 0.1 * Math.exp(-(((t - tp) / 0.0004) ** 2)), 0);
  }
  return wave(y, 1 / RATE);
}

describe("spike classes", () => {
  it("classes by where the peak lies relative to the step", () => {
    expect(classOf(0.05, step(100e-12))).toBe("before step");
    expect(classOf(0.3, step(100e-12))).toBe("evoked");
    expect(classOf(0.68, step(-100e-12))).toBe("after step");
    expect(classOf(0.3, step(-100e-12))).toBe("during negative step");
    expect(classOf(0.3, null)).toBe("no step");
  });

  it("finds every AP in the sweep, with its peak and class", () => {
    const s = sweepSpikes(vm([0.05, 0.2, 0.25, 0.68]), step(150e-12), 0, 20);
    expect(s.crossings.length).toBe(4);
    expect(s.classes).toEqual(["before step", "evoked", "evoked", "after step"]);
    expect(s.peakTimes[1]).toBeCloseTo(0.2, 4);
    expect(s.peaks_mV[1]).toBeCloseTo(35, 0);
    expect(classSummary(s.classes)).toBe("2 evoked, 1 after, 1 before");
    expect(classSummary([])).toBe("no AP");
  });

  it("rheobase: the first evoked AP of the smallest positive step with one; rebounds and spontaneous APs never count", () => {
    const sweeps = [
      { step_pA: -150, classes: ["after step" as const] },
      { step_pA: 30, classes: ["before step" as const] },
      { step_pA: null, classes: ["no step" as const] },
      { step_pA: 170, classes: ["before step" as const, "evoked" as const, "evoked" as const] },
      { step_pA: 170, classes: ["evoked" as const] },
      { step_pA: 190, classes: ["evoked" as const] },
    ];
    expect(rheobaseAp(sweeps)).toEqual({ sweep: 3, k: 1 });
    expect(rheobaseAp(sweeps.slice(0, 3))).toBeNull();
  });

  it("isSquare: a step is square, a ramp is not, NaN padding is ignored", () => {
    const rate = 1000;
    const sq = new Float32Array(1000), ramp = new Float32Array(1000);
    for (let i = 100; i < 700; i++) (sq[i] = 50e-12 + (i % 2 ? 1e-12 : -1e-12)), (ramp[i] = ((i - 100) / 600) * 100e-12);
    const step = { on: 0.1, off: 0.7, amp: 50e-12, base: 0 };
    expect(isSquare(sq, rate, step)).toBe(true);
    expect(isSquare(ramp, rate, step)).toBe(false);
    const padded = sq.slice(); padded.fill(NaN, 650);
    expect(isSquare(padded, rate, { ...step, off: 0.65 })).toBe(true);
  });

  it("rheobase with a rule: ramps, short steps and late APs do not count", () => {
    const st = (on: number, off: number) => ({ on, off, amp: 1, base: 0 });
    const c = (t: number) => Float64Array.of(t);
    const sweeps = [
      // a ramp, smallest mean current: not square
      { step_pA: 20, classes: ["evoked" as const], step: st(0.1, 2.0), square: false, crossings: c(1.5) },
      // a 40 ms pulse: shorter than the window
      { step_pA: 25, classes: ["evoked" as const], step: st(0.1, 0.14), square: true, crossings: c(0.12) },
      // a 1 s step whose first AP comes 900 ms in: after a 500 ms window
      { step_pA: 30, classes: ["evoked" as const], step: st(0.1, 1.1), square: true, crossings: c(1.0) },
      // a 500 ms step (one sample short of it, as stepOf's edges can be), AP 300 ms in: counts
      { step_pA: 40, classes: ["evoked" as const], step: st(0.1, 0.59998), square: true, crossings: c(0.4) },
      { step_pA: 50, classes: ["evoked" as const], step: st(0.1, 1.1), square: true, crossings: c(0.15) },
    ];
    expect(rheobaseAp(sweeps)).toEqual({ sweep: 0, k: 0 });
    const rule = { squareOnly: true, window_ms: 500 };
    expect(rheobaseAp(sweeps, rule)).toEqual({ sweep: 3, k: 0 });
    expect(rheobaseLeftOut(sweeps, rule)).toEqual({ "not square": 1, "shorter than the window": 1, "AP after the window": 1 });
    expect(rheobaseAp(sweeps, { squareOnly: true, window_ms: 1000 })).toEqual({ sweep: 2, k: 0 });
    expect(rheobaseAp(sweeps, { squareOnly: true, window_ms: null })).toEqual({ sweep: 1, k: 0 });
    expect(rheobaseAp(sweeps, { squareOnly: false, window_ms: null })).toEqual({ sweep: 0, k: 0 });
    expect(ruleText(rule)).toBe("smallest of the square steps at least 500 ms long with an evoked AP within 500 ms of the onset");
  });
});

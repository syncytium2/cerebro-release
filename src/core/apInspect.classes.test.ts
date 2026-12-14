// The AP inspector on APs outside the step: each found, classed, measured in its own stretch, and given the current
// at its threshold (the step size only during the step).

import { describe, expect, it } from "vitest";
import { PRESETS, type ApQcSettings } from "./apQc.ts";
import { apRecord, inspectAp, inspectSettings, inspectSweep } from "./apInspect.ts";
import { CC_FORMAT, readCcSweeps } from "./ccSweeps.ts";

const RATE = 20000;
const S: ApQcSettings = structuredClone(PRESETS["Lab, other cells (2 V/s)"]);
const on = 0.1, off = 0.6;
// APs before the step (0.05 s), during it (0.3 s) and after its end (0.68 s, a rebound)
const at = [0.05, 0.3, 0.68];

function cell() {
  const n = RATE;
  const y = new Float32Array(2 * n);
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    y[i] = (-0.06 + at.reduce((s, tp) => s + 0.1 * Math.exp(-(((t - tp) / 0.0004) ** 2)), 0)) * 1e3;
    y[n + i] = t >= on && t < off ? 100 : 0;
  }
  const ser = (a: number, type: string, unit: string, conversion: number) => ({ name: a ? "stim" : "resp", type, unit, conversion, offset: 0, rate: RATE, startingTime: 0, n, dtype: "float32", sweepNumber: 3, stimulusDescription: "", description: {}, at: a });
  return readCcSweeps({
    format: CC_FORMAT, tool: { name: "t", version: null, versionDate: null, born: null, commit: null, line: "" }, source: { file: "m.nwb", sha256: "abc" }, name: "m_icephys",
    subject: {}, sessionDescription: "", experimentDescription: "", samples: { file: "x", dtype: "float32", endian: "little", count: 2 * n },
    sweeps: [{ response: ser(0, "CurrentClampSeries", "volts", 1e-3), stimulus: ser(n, "CurrentClampStimulusSeries", "amperes", 1e-12), flags: [] }],
  }, y.buffer);
}

describe("AP inspector: APs outside the step", () => {
  const c = cell();
  const w = inspectSweep(c, 0, "file", S)!;
  const IS = inspectSettings(S);

  it("finds every AP of the sweep and classes each", () => {
    expect(w.crossings.length).toBe(3);
    expect(w.classes).toEqual(["before step", "evoked", "after step"]);
  });

  it("measures each in its own stretch, with the current at its threshold the step size only during the step", () => {
    for (const [k, tp] of at.entries()) {
      const a = inspectAp(w, k, IS)!;
      expect(a.cls).toBe(w.classes[k]);
      expect(Math.abs(a.ap.peakTime - tp)).toBeLessThan(2 / RATE);
      const d1 = a.ap.thresholds.find((t) => t.method === "d1")!;
      expect(d1.t!).toBeLessThan(tp);
      expect(d1.t!).toBeGreaterThan(tp - 0.003);
      expect(d1.note).toBe("");
      expect(a.iThr).toBe(k === 1 ? w.step.amp : 0);
    }
    const r = new Map(apRecord(c, w, inspectAp(w, 2, IS)!, IS, "file", "v", null, "now").fields);
    expect(r.get("spike_class")).toBe("after step");
    expect(r.get("current_at_threshold_pA")).toBe("0.0");
    expect(r.get("search_note")).toMatch(/step's end/);
    const e = new Map(apRecord(c, w, inspectAp(w, 1, IS)!, IS, "file", "v", null, "now").fields);
    expect(e.get("current_at_threshold_pA")).toBe("100.0");
  });
});

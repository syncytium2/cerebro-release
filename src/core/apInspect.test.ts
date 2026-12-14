// The AP inspector's core: every AP of a sweep through apAt, with the first exactly firstAp (the measure checked
// against Igor), windows kept clear of neighbours, the search start as set, and the statement of one AP.

import { describe, expect, it } from "vitest";
import { PRESETS, apAt, apsInStep, firstAp, type ApQcSettings } from "./apQc.ts";
import { apRecord, inspectAp, inspectSettings, inspectSweep, listCsv, listGrid, recordKey, recordText, type InspectSettings } from "./apInspect.ts";
import { CC_FORMAT, readCcSweeps } from "./ccSweeps.ts";

const RATE = 20000;
const S: ApQcSettings = structuredClone(PRESETS["Lab, other cells (2 V/s)"]);
const on = 0.1, off = 0.6;
// three Gaussian APs, the second smaller and 8 ms after the first, the third tall (+150 mV peak)
const peaks: [number, number][] = [[0.2, 0.1], [0.208, 0.08], [0.3, 0.21]];
const V = (t: number) => -0.06 + peaks.reduce((s, [tp, h]) => s + h * Math.exp(-(((t - tp) / 0.0004) ** 2)), 0);

function cell(withStep = true) {
  const n = Math.round(1 * RATE);
  const y = new Float32Array(2 * n);
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    y[i] = V(t) * 1e3; // mV
    y[n + i] = withStep && t >= on && t < off ? 100 : 0; // pA
  }
  const ser = (at: number, type: string, unit: string, conversion: number) => ({ name: at ? "stim" : "resp", type, unit, conversion, offset: 0, rate: RATE, startingTime: 0, n, dtype: "float32", sweepNumber: 7, stimulusDescription: "", description: {}, at });
  return readCcSweeps({
    format: CC_FORMAT, tool: { name: "t", version: null, versionDate: null, born: null, commit: null, line: "" }, source: { file: "model.nwb", sha256: "abc" }, name: "model_icephys",
    subject: {}, sessionDescription: "", experimentDescription: "", samples: { file: "x", dtype: "float32", endian: "little", count: 2 * n },
    sweeps: [{ response: ser(0, "CurrentClampSeries", "volts", 1e-3), stimulus: ser(n, "CurrentClampStimulusSeries", "amperes", 1e-12), flags: [] }],
  }, y.buffer);
}

const IS = (patch: Partial<InspectSettings> = {}): InspectSettings => ({ ...inspectSettings(S), ...patch });

describe("AP inspector", () => {
  const c = cell();
  const sw = inspectSweep(c, 0, "file", S)!;

  it("finds every AP during the step, and its first AP is firstAp's, to the bit", () => {
    expect(sw.stepFound).toBe(true);
    expect(sw.crossings.length).toBe(3);
    const a = apAt(sw.v, sw.step, S, sw.crossings, 0)!;
    expect(a).toEqual(firstAp(sw.v, sw.step, S));
    // with Igor's (unclipped) window and the step onset, the inspector's first AP is firstAp's too
    const b = inspectAp(sw, 0, IS({ clip: false, method: "d1" }))!;
    expect(b.ap.thresholds).toEqual(firstAp(sw.v, sw.step, S)!.thresholds);
  });

  it("measures each AP on its own: the peak and threshold of AP 2 belong to AP 2", () => {
    for (const [k, [tp, h]] of peaks.entries()) {
      const a = inspectAp(sw, k, IS())!;
      expect(Math.abs(a.ap.peakTime - tp)).toBeLessThan(2 / RATE);
      expect(a.ap.peak_mV).toBeCloseTo((-0.06 + h) * 1e3, 0);
      for (const t of a.ap.thresholds) {
        expect(t.t!).toBeLessThan(tp);
        expect(t.t!).toBeGreaterThan(tp - 0.003);
      }
    }
  });

  it("clips at the neighbours; without the clip, Igor's window takes a taller AP within 10 ms before for this one", () => {
    const a = inspectAp(sw, 1, IS({ clip: true }))!;
    expect(a.clip).toEqual([sw.troughs[0], sw.troughs[1]]);
    expect(sw.troughs[0]).toBeGreaterThan(0.201);
    expect(sw.troughs[0]).toBeLessThan(0.207);
    // AP 2's window reaches 10 ms back, into AP 1 (8 ms before, and taller): unclipped, its peak is AP 1's
    const b = inspectAp(sw, 1, IS({ clip: false }))!;
    expect(Math.abs(b.ap.peakTime - 0.2)).toBeLessThan(2 / RATE);
  });

  it("stops the backward search where it is told", () => {
    const a = inspectAp(sw, 1, IS({ search: "previous AP" }))!;
    expect(a.searchFrom).toBe(sw.troughs[0]);
    const f = inspectAp(sw, 2, IS({ search: "fixed", searchFixed_ms: 0.5 }))!;
    expect(f.searchFrom).toBeCloseTo(f.ap.dpeakTime - 0.0005, 9);
    const d1 = f.ap.thresholds.find((t) => t.method === "d1")!;
    expect(d1.t === null || d1.t >= f.searchFrom).toBe(true);
  });

  it("flags a peak above the limit the person set", () => {
    expect(inspectAp(sw, 2, IS())!.flags.join(" ")).toMatch(/peak 150\.\d mV is above \+60 mV/);
    expect(inspectAp(sw, 2, IS({ peakFlag_mV: 200 }))!.flags.join(" ")).not.toMatch(/peak/);
  });

  it("searches the whole sweep of a sweep with no step, and says so", () => {
    const w = inspectSweep(cell(false), 0, "file", S)!;
    expect(w.stepFound).toBe(false);
    expect(apsInStep(w.v, w.step, 0).length).toBe(3);
    expect(inspectAp(w, 0, IS())!.flags.join(" ")).toMatch(/no step/);
  });

  it("states an AP with everything needed to cite it, and lists APs as CSV", () => {
    const s = IS({ method: "d2" });
    const a = inspectAp(sw, 1, s)!;
    const r = apRecord(c, sw, a, s, "file", "cerebro v1, 2026-11-14 (born 2026-09-18)", "abc123", "2026-11-14T00:00:00Z");
    const m = new Map(r.fields);
    for (const k of ["threshold_mV", "file", "sweep", "sweep_number", "ap_index", "peak_time_s", "method", "param: cutoff", "param: box2way smoothing", "param: search back to", "sampling_rate_Hz", "response_unit_as_stored", "cerebro"]) expect(m.get(k), k).toBeTruthy();
    expect(m.get("threshold_mV")).toBe(a.ap.thresholds.find((t) => t.method === "d2")!.v_mV!.toFixed(3));
    expect(m.get("ap_index")).toBe("2");
    expect(m.get("sweep_number")).toBe("7");
    expect(m.get("param: cutoff")).toBe("10000 V/s²");
    expect(m.get("response_unit_as_stored")).toMatch(/^volts, conversion 0.001/);
    expect(recordText(r).split("\n")[0]).toMatch(/^threshold_mV\t-?\d/);
    const g = listGrid([r, r]);
    expect(g.length).toBe(3);
    expect(listCsv([r], ["made by a test"])).toMatch(/^﻿# made by a test\r\nthreshold_mV,/);
    expect(recordKey(r)).toBe("model.nwb|model|0|2|d2");
  });
});

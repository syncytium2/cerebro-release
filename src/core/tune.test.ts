import { describe, expect, it } from "vitest";
import type { DetectParams, DetectedEvent } from "./detect.ts";
import { parseSettings, serializeSettings, type DetectionSettings } from "./settings.ts";
import { belowThresholds, burstStarts, scatterPoint, settingsFileName, tunedSettings } from "./tune.ts";

const PARAMS: DetectParams = {
  preDerivSmooth: 5, derivSmooth: 1, derivThreshold_pA_ms: 50, derivMinWidth_ms: 0.5, windowSearch_ms: 2, sign: -1,
  peakThreshold_pA: 30, peakSmooth: 3, areaThreshold_pA_ms: 0, baseOffset_ms: 2, baseDuration_ms: 5,
  traceDuration_ms: 20, traceOffset_ms: 5,
};
const BASE: DetectionSettings = {
  format: "cerebro-settings", version: 1, name: "lp3", note: "the lab's", signal: "A", tunedSampleInterval_s: null,
  params: PARAMS, origin: { kind: "ibt", file: "lp3.ibt" },
};
const event = (relPeak_pA: number, deriv_pA_ms: number) => ({ relPeak: relPeak_pA * 1e-12, deriv: deriv_pA_ms * 1e-9 }) as DetectedEvent;

describe("settings tuned on the page", () => {
  it("carry the typed values, a new name, what they were based on and the rate", () => {
    const s = tunedSettings(BASE, { ...PARAMS, peakThreshold_pA: 42 }, "  lp3 tuned ", 5e-5, "for 20260121a");
    expect(s.name).toBe("lp3 tuned");
    expect(s.params.peakThreshold_pA).toBe(42);
    expect(s.tunedSampleInterval_s).toBe(5e-5);
    expect(s.origin).toEqual({ kind: "cerebro", basedOn: "lp3" });
    expect(s.note).toBe("for 20260121a");
    expect(BASE.params.peakThreshold_pA).toBe(30);
  });

  it("read back as the same settings", () => {
    const s = tunedSettings(BASE, { ...PARAMS, derivThreshold_pA_ms: 75 }, "x", 5e-5, "");
    expect(parseSettings(serializeSettings(s))).toEqual(s);
  });

  it("refuse an empty name or a missing rate", () => {
    expect(() => tunedSettings(BASE, PARAMS, "  ", 5e-5, "")).toThrow(/name/);
    expect(() => tunedSettings(BASE, PARAMS, "x", 0, "")).toThrow(/sampling/);
  });

  it("get a file name without characters a folder would refuse", () => {
    expect(settingsFileName("lp3 tuned: 20 kHz")).toBe("lp3-tuned-20-kHz.json");
    expect(settingsFileName("  ")).toBe("settings.json");
  });
});

describe("where bursts start", () => {
  it("finds runs of events closer than the burst window", () => {
    // 1, 1.2, 1.4 | 5 | 9, 9.5
    expect(burstStarts([1, 1.2, 1.4, 5, 9, 9.5], 1, 20)).toEqual([{ time: 1, spikes: 3 }, { time: 9, spikes: 2 }]);
    expect(burstStarts([1, 1.2, 1.4, 5, 9, 9.5], 0.3, 20)).toEqual([{ time: 1, spikes: 3 }]);
  });

  it("finds none with no events or no window", () => {
    expect(burstStarts([], 1, 20)).toEqual([]);
    expect(burstStarts([1, 1.1], 0, 20)).toEqual([]);
  });
});

describe("events against the thresholds", () => {
  it("gives magnitudes in the panel's units", () => {
    const p = scatterPoint(event(-48, -120));
    expect(p.amplitude_pA).toBeCloseTo(48, 9);
    expect(p.deriv_pA_ms).toBeCloseTo(120, 9);
  });

  it("counts the events below each threshold as typed", () => {
    const events = [event(-48, -120), event(-25, -120), event(-48, -40), event(-10, -10)];
    expect(belowThresholds(events, PARAMS)).toEqual({ peak: 2, deriv: 2, either: 3 });
    expect(belowThresholds(events, { ...PARAMS, peakThreshold_pA: 5, derivThreshold_pA_ms: 5 })).toEqual({ peak: 0, deriv: 0, either: 0 });
  });
});

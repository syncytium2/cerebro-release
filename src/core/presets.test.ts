import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseIbt } from "./presets.ts";

const preset = (name: string) => parseIbt(new Uint8Array(readFileSync(join(import.meta.dirname, "..", "..", "presets", name))));

describe(".ibt detection settings", () => {
  it("reads the loose-patch preset lp2", () => {
    expect(preset("lp2.ibt")).toMatchObject({
      preDerivSmooth: 5, derivSmooth: 1, derivThreshold_pA_ms: 50, derivMinWidth_ms: 0.5,
      windowSearch_ms: 2, sign: -1, peakThreshold_pA: 40, peakSmooth: 3, areaThreshold_pA_ms: 0,
      baseOffset_ms: 2, baseDuration_ms: 5, traceDuration_ms: 20, traceOffset_ms: 5, useTB: 0,
    });
  });
  it("reads the older 182-byte layout, which has no useTB", () => {
    const s = preset("20060803settings.ibt");
    expect(s.useTB).toBeNull();
    expect(s).toMatchObject({ preDerivSmooth: 11, derivThreshold_pA_ms: 10, peakThreshold_pA: 5, areaThreshold_pA_ms: 50 });
  });
  it("reads an outward preset's sign", () => {
    expect(preset("outward.ibt").sign).toBe(1);
  });
  it("rejects a file of the wrong size", () => {
    expect(() => parseIbt(new Uint8Array(10))).toThrow(/182 or 184/);
  });
});

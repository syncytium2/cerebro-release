import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseIbt, writeIbt } from "./presets.ts";
import {
  diffParams, parseSettings, rescaledForInterval, sampleRateNote, serializeSettings, settingsFromIbt, settingsToIbt, validateParams,
} from "./settings.ts";

const PRESETS = join(import.meta.dirname, "..", "..", "presets");
const bytesOf = (name: string) => new Uint8Array(readFileSync(join(PRESETS, name)));
const ibtFiles = readdirSync(PRESETS).filter((f) => f.endsWith(".ibt"));

describe(".ibt writer", () => {
  it("has the lab's nine files to work on", () => {
    expect(ibtFiles.length).toBe(9);
  });
  for (const file of ibtFiles) {
    it(`writes ${file} back byte for byte`, () => {
      const original = bytesOf(file);
      expect(Array.from(writeIbt(parseIbt(original)))).toEqual(Array.from(original));
    });
  }
});

describe("detection settings", () => {
  const lp3 = () => settingsFromIbt("lp3.ibt", bytesOf("lp3.ibt"));

  it("takes the 13 detector settings from an .ibt and claims nothing the file does not say", () => {
    const s = lp3();
    expect(s.name).toBe("lp3");
    expect(s.tunedSampleInterval_s).toBeNull();
    expect(s.signal).toBeNull();
    expect(Object.keys(s.params).length).toBe(13);
    expect(s.params).toMatchObject({ preDerivSmooth: 20, derivThreshold_pA_ms: 20, peakThreshold_pA: 50, sign: -1 });
    expect(validateParams(s.params)).toEqual([]);
  });

  it("round-trips through its own file", () => {
    const s = { ...lp3(), note: "tuned on 20260121a", tunedSampleInterval_s: 5e-5, signal: "A" as const };
    expect(parseSettings(serializeSettings(s))).toEqual(s);
  });

  it("goes back to an .ibt that Igor's fields survive", () => {
    const original = bytesOf("lp3.ibt");
    const s = lp3();
    expect(Array.from(settingsToIbt(s, parseIbt(original)))).toEqual(Array.from(original));
    s.params.peakThreshold_pA = 20;
    const changed = parseIbt(settingsToIbt(s, parseIbt(original)));
    expect(changed.peakThreshold_pA).toBe(20);
    expect(changed.averageCutoff_pA).toBe(parseIbt(original).averageCutoff_pA);
  });

  it("refuses values the detector cannot use", () => {
    const p = lp3().params;
    expect(validateParams({ ...p, sign: 0 as 1 })).toHaveLength(1);
    expect(validateParams({ ...p, preDerivSmooth: 2.5 })).toHaveLength(1);
    expect(validateParams({ ...p, peakSmooth: -1 })).toHaveLength(1);
    expect(validateParams({ ...p, windowSearch_ms: 0 })).toHaveLength(1);
    expect(validateParams({ ...p, derivThreshold_pA_ms: NaN })).toHaveLength(1);
    expect(() => parseSettings(serializeSettings({ ...lp3(), params: { ...p, sign: 0 as 1 } }))).toThrow(/sign/);
    expect(() => parseSettings('{"format":"something else"}')).toThrow(/not a settings file/);
  });

  it("lists what was changed from a preset", () => {
    const p = lp3().params;
    expect(diffParams(p, p)).toEqual([]);
    expect(diffParams(p, { ...p, peakThreshold_pA: 20, derivThreshold_pA_ms: 10 })).toEqual([
      { key: "derivThreshold_pA_ms", from: 20, to: 10 },
      { key: "peakThreshold_pA", from: 50, to: 20 },
    ]);
  });

  it("speaks up about the sampling rate, including when it cannot know", () => {
    expect(sampleRateNote(lp3(), 5e-5)).toMatch(/does not say what sampling rate/);
    const at20 = { ...lp3(), tunedSampleInterval_s: 5e-5 };
    expect(sampleRateNote(at20, 5e-5)).toBeNull();
    expect(sampleRateNote(at20, 1e-4)).toMatch(/tuned at 20 kHz and this recording is 10 kHz/);
  });

  it("proposes point counts for another rate, and only when the tuned rate is known", () => {
    expect(() => rescaledForInterval(lp3(), 1e-4)).toThrow(/does not say/);
    const at20 = { ...lp3(), tunedSampleInterval_s: 5e-5 };
    const at10 = rescaledForInterval(at20, 1e-4);
    expect(at10.params).toMatchObject({ preDerivSmooth: 10, derivSmooth: 1, peakSmooth: 2 });
    expect(at10.params.derivThreshold_pA_ms).toBe(20);
    expect(at10.tunedSampleInterval_s).toBe(1e-4);
    expect(at10.origin).toEqual({ kind: "cerebro", basedOn: "lp3" });
  });
});

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { detectEvents, followTrough, type DetectParams } from "./detect.ts";
import { diffParams, parseSettings, pickParams, sameParams, settingsFromIbt, settingsToIbt, validateParams } from "./settings.ts";

const wave = (y: number[]) => ({ y: Float32Array.from(y), x0: 0, dx: 1 });

describe("followTrough", () => {
  // window: points 0..3 (its end at x = 3); limit x = 6
  it("leaves the window's extreme when the trace is not going deeper at the window's end", () => {
    const w = wave([0, -3, -2, -1, 0, -5]);
    expect(followTrough(w, -3, 1, 3, 6, -1)).toEqual([-3, 1]);
  });
  it("takes the point the descent past the window reaches, when deeper than the window's extreme", () => {
    const w = wave([0, -5, -1, -2, -4, -6, -2]);
    expect(followTrough(w, -5, 1, 3, 6, -1)).toEqual([-6, 5]);
  });
  it("keeps the window's extreme when the descent past the window stops short of it", () => {
    const w = wave([0, -5, -1, -2, -3, -1, -9]);
    expect(followTrough(w, -5, 1, 3, 6, -1)).toEqual([-5, 1]);
  });
  it("stops at the first sample that is not deeper, and at its limit", () => {
    expect(followTrough(wave([0, -1, -2, -3, -4, -3, -9]), -3, 3, 3, 6, -1)).toEqual([-4, 4]);
    expect(followTrough(wave([0, -1, -2, -3, -4, -5, -6]), -3, 3, 3, 4, -1)).toEqual([-4, 4]);
  });
  it("follows upward for outward events", () => {
    expect(followTrough(wave([0, 1, 2, 3, 4, 2]), 3, 3, 3, 5, 1)).toEqual([4, 4]);
  });
});

const lp3 = settingsFromIbt("lp3.ibt", new Uint8Array(readFileSync("presets/lp3.ibt")));
const lp4 = parseSettings(readFileSync("presets/lp4.json", "utf8"));

describe("lp4", () => {
  it("is lp3 with followTrough_ms 1 and nothing else", () => {
    expect(diffParams(lp3.params, lp4.params)).toEqual([{ key: "followTrough_ms", from: 0, to: 1 }]);
  });
  it("cannot go to an .ibt, which has no such setting; lp3 still can", () => {
    expect(() => settingsToIbt(lp4)).toThrow(/followTrough_ms/);
    expect(settingsToIbt(lp3)).toHaveLength(184);
  });
  it("reads settings saved before the setting existed as 0, Igor's search", () => {
    expect(lp3.params.followTrough_ms).toBeUndefined();
    expect(sameParams(lp3.params, { ...lp3.params, followTrough_ms: 0 })).toBe(true);
    expect(pickParams({ ...lp3.params, followTrough_ms: 0 })).toEqual(lp3.params);
    expect(validateParams(lp3.params)).toEqual([]);
    expect(validateParams({ ...lp3.params, followTrough_ms: -1 })).toEqual(["followTrough_ms cannot be negative"]);
  });

  it("measures a spike whose trough is past the window at the trough; lp3 stops at the window's end", () => {
    // 10 kHz. A short dip (5 samples, -60 pA) starts the window; the spike's downstroke begins 0.5 ms later and
    // reaches its trough 3 ms after that, so the window (2 ms from the derivative peak) ends on the way down.
    const dx = 1e-4, n = 4000;
    const y = new Float32Array(n);
    const dip = 1000;
    for (let i = dip; i < dip + 5; i++) y[i] = -60e-12;
    const start = dip + 5, bottom = start + 30;
    for (let i = start; i < n; i++) {
      y[i] += i <= bottom ? -150e-12 * ((i - start) / (bottom - start)) : -150e-12 * Math.exp(-(i - bottom) / 30);
    }
    const raw = { y, x0: 0, dx };
    const at = (p: DetectParams) => detectEvents(raw, p).events.map((e) => [e.peakTime, e.relPeak]);
    const a = at(lp3.params), b = at(lp4.params);
    expect(a).toHaveLength(1);
    expect(b).toHaveLength(1);
    expect(a[0][0]).toBeCloseTo(0.1029, 6); // lp3: the window's last point, -120 pA
    expect(a[0][1] * 1e12).toBeCloseTo(-120, 0);
    expect(b[0][0]).toBeCloseTo(0.1035, 6); // lp4: the trough
    expect(b[0][1] * 1e12).toBeCloseTo(-147, 0);
  });
});

// The IPFX port against IPFX itself: ipfx.fixture.json was made by tools/ipfx_fixture.py running IPFX 2.1.2
// (scipy 1.17) on model traces. Every threshold, peak and upstroke index must be IPFX's, and every error IPFX raises
// must be raised here.

import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { bessel4, filtfilt, ipfxSpikes, IPFX_DEFAULTS, type IpfxSettings } from "./ipfx.ts";
import { PRESETS, firstAp, type ApQcSettings } from "./apQc.ts";
import { wave } from "./igorOps.ts";

interface Fixture {
  ipfx: string;
  cases: { name: string; rate: number; start: number; nanPad: number; int16_10uV: string; results: ({ settings: Record<string, number | null> } & ({ threshold: number[]; peak: number[]; upstroke: number[] } | { error: string }))[] }[];
  bessel: { wn: number; b: number[]; a: number[] }[];
  filtfilt: { wn: number; x: number[]; y: number[] };
}
const fx = JSON.parse(readFileSync(new URL("./ipfx.fixture.json", import.meta.url), "utf8")) as Fixture;

/** The sweep in volts, float32, with the case's NaN padding after the recording. */
function sweep(c: Fixture["cases"][number]): Float32Array {
  const b = Buffer.from(c.int16_10uV, "base64");
  const q = new Int16Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
  const y = new Float32Array(q.length + (c.nanPad ?? 0)).fill(NaN);
  q.forEach((x, i) => (y[i] = x * 1e-5));
  return y;
}
const toSettings = (s: Record<string, number | null>): IpfxSettings => ({
  ...IPFX_DEFAULTS,
  filter_kHz: s.filter ?? 0,
  ...(s.thresh_frac !== undefined ? { fraction: s.thresh_frac as number } : {}),
  ...(s.dv_cutoff !== undefined ? { dvCutoff_Vps: s.dv_cutoff as number } : {}),
  ...(s.max_interval !== undefined ? { maxInterval_s: s.max_interval as number } : {}),
});

describe("scipy's Bessel filter", () => {
  it("has scipy's coefficients", () => {
    for (const r of fx.bessel) {
      const { b, a } = bessel4(r.wn);
      b.forEach((x, i) => expect(x).toBeCloseTo(r.b[i], 13));
      a.forEach((x, i) => expect(x).toBeCloseTo(r.a[i], 13));
    }
  });
  it("runs forwards and backwards as filtfilt does", () => {
    const { b, a } = bessel4(fx.filtfilt.wn);
    const y = filtfilt(b, a, Float64Array.from(fx.filtfilt.x));
    y.forEach((x, i) => expect(x).toBeCloseTo(fx.filtfilt.y[i], 12));
  });
});

describe(`IPFX ${fx.ipfx}: thresholds`, () => {
  for (const c of fx.cases) {
    const y = sweep(c);
    const t = Float64Array.from(y, (_, i) => i * (1 / c.rate));
    const mv = Float64Array.from(y, (x) => x * 1e3);
    for (const r of c.results) {
      it(`${c.name}, ${JSON.stringify(r.settings)}`, () => {
        // as IPFX is given the arrays: NaN padding and all
        const got = ipfxSpikes(mv, t, c.start, t[t.length - 1], toSettings(r.settings), { recordedOnly: false });
        if ("error" in r) {
          expect(got.error).toBe(r.error);
          return;
        }
        expect(got.error).toBeNull();
        expect(got.spikes.map((s) => s.threshold)).toEqual(r.threshold);
        expect(got.spikes.map((s) => s.peak)).toEqual(r.peak);
        expect(got.spikes.map((s) => s.upstroke)).toEqual(r.upstroke);
      });
    }
  }
});

describe("NaN-padded sweeps (DANDI 001893)", () => {
  const padded = fx.cases.find((x) => x.name === "step-77pA-20k+NaN100")!;
  const plain = fx.cases.find((x) => x.name === "step-77pA-20k")!;
  const arrays = (c: Fixture["cases"][number]) => {
    const y = sweep(c);
    return { t: Float64Array.from(y, (_, i) => i * (1 / c.rate)), mv: Float64Array.from(y, (x) => x * 1e3) };
  };
  it("is read to the end of the recording by default, as Allen's pipeline reads it, so IPFX's spikes are the unpadded sweep's", () => {
    const p = arrays(padded);
    for (const r of plain.results) {
      if ("error" in r) continue;
      const got = ipfxSpikes(p.mv, p.t, padded.start, p.t[p.t.length - 1], toSettings(r.settings));
      expect(got.recorded).toBe(p.t.length - padded.nanPad);
      expect(got.spikes.map((s) => s.threshold)).toEqual(r.threshold);
      expect(got.spikes.map((s) => s.peak)).toEqual(r.peak);
    }
  });
  it("still finds spikes with a filter when the recording ends during spiking", () => {
    const c = fx.cases.find((x) => x.name === "step-77pA-20k-cut+NaN5000")!;
    const p = arrays(c);
    const raw = ipfxSpikes(p.mv, p.t, c.start, p.t[p.t.length - 1], { ...IPFX_DEFAULTS, filter_kHz: 5 }, { recordedOnly: false });
    const cut = ipfxSpikes(p.mv, p.t, c.start, p.t[p.t.length - 1], { ...IPFX_DEFAULTS, filter_kHz: 5 });
    expect(raw.spikes.length).toBe(0);
    expect(cut.spikes.length).toBeGreaterThanOrEqual(3);
  });
  it("finds nothing in a window that starts after the recording", () => {
    const p = arrays(padded);
    const r = ipfxSpikes(p.mv, p.t, p.t[p.t.length - 10], p.t[p.t.length - 1], { ...IPFX_DEFAULTS, filter_kHz: 0 });
    expect(r.spikes).toEqual([]);
    expect(r.error).toBeNull();
  });
});

describe("the ipfx method in apQc", () => {
  const c = fx.cases.find((x) => x.name === "step-77pA-20k")!;
  const v = wave(sweep(c), 1 / c.rate);
  const end = (v.y.length - 1) * v.dx;
  const base: ApQcSettings = { ...structuredClone(PRESETS["Lab, other cells (2 V/s)"]), methods: { d1: false, d2: false, frac: true, d2max: false, d3max: false, ipfx: true } };
  it("is off in the presets", () => {
    for (const p of Object.values(PRESETS)) expect(p.methods.ipfx).toBe(false);
  });
  it("gives IPFX's first threshold, on its sample", () => {
    const r = c.results.find((x) => x.settings.filter === null && Object.keys(x.settings).length === 1)!;
    const s = { ...base, ipfx: { ...IPFX_DEFAULTS, filter_kHz: 0 } };
    const ap = firstAp(v, { on: c.start, off: end, amp: 1e-10, base: 0 }, s)!;
    const thr = ap.thresholds.find((x) => x.method === "ipfx")!;
    expect("threshold" in r && thr.t).toBeCloseTo((r as { threshold: number[] }).threshold[0] / c.rate, 12);
    expect(thr.v_mV).toBeCloseTo(v.y[(r as { threshold: number[] }).threshold[0]] * 1e3, 9);
    // the same idea as frac, per AP and box2way-smoothed there: within a few mV, not equal
    const frac = ap.thresholds.find((x) => x.method === "frac")!;
    expect(Math.abs(frac.v_mV! - thr.v_mV!)).toBeLessThan(5);
  });
  it("says what IPFX raises with its own default filter at 20 kHz, and finds nothing", () => {
    const ap = firstAp(v, { on: c.start, off: end, amp: 1e-10, base: 0 }, { ...base, ipfx: IPFX_DEFAULTS })!;
    const thr = ap.thresholds.find((x) => x.method === "ipfx")!;
    expect(thr.t).toBeNull();
    expect(thr.note).toMatch(/IPFX raises here: ValueError: bessel coeff \(1\.000000\)/);
  });
});

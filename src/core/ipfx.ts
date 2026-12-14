// LICENSE OF THIS FILE. This file is a port to TypeScript of part of IPFX 2.1.2, the Allen Institute's
// intrinsic-physiology feature extractor (https://github.com/AllenInstitute/ipfx): Copyright (c) 2018. Allen Institute.
// All rights reserved. It is under the Allen Institute Software License, not cerebro's BSD 3-Clause license. That
// license is the 2-clause BSD license plus a third clause: "Redistributions for commercial purposes are not permitted
// without the Allen Institute's written permission." Its full text, with the conditions and the disclaimer, is in
// LICENSES/Allen-Institute-Software-License.txt and must stay with this file. The port and the notes on it are
// by Tony DeFazio's lab, 2026. src/core/ipfx.fixture.json holds IPFX's own output on model traces.
//
// AP threshold as the Allen Institute's IPFX finds it, ported so a person can set cerebro's numbers beside published
// Allen-style ones. This is not the lab's method, and it is not Igor's.
//
// Ported from IPFX 2.1.2 (PyPI), SpikeFeatureExtractor.process (ipfx/feature_extractor.py:87–110) with its defaults
// (lines 57–59). The steps, each a function of ipfx/spike_detector.py:
// - calculate_dvdt (time_series_utils.py:26–60): a 4-pole Bessel low-pass run forwards and backwards (scipy
//   signal.bessel + filtfilt), then a first difference, in V/s. The filter's cutoff must be below the Nyquist
//   frequency, or IPFX raises ValueError, as its 10 kHz default does at 20 kHz. Cutoff 0 means no filter.
// - detect_putative_spikes (line 6): dV/dt rising through dv_cutoff (20 V/s), keeping only those after which dV/dt
//   went below 0 since the previous one;
// - find_peak_indexes (64), filter_putative_spikes (86): min_peak −30 mV, min_height 2 mV;
// - find_upstroke_indexes (132): the dV/dt maximum between threshold and peak;
// - refine_threshold_indexes (159): threshold is the last sample, searching back from each upstroke to the previous
//   one, where dV/dt ≤ thresh_frac × the MEAN upstroke of every spike in the window. The first spike searches back
//   to sample 1. With nothing found, IPFX takes the start of the search interval (the previous upstroke, or sample 0)
//   without saying so; this port says so in a note.
// - check_thresholds_and_peaks (199): overlapping spikes merged; a threshold ≥ max_interval (5 ms) before its peak
//   searched again. IPFX does not pass its own thresh_frac to this step (feature_extractor.py:107), so the second
//   search always uses 0.05; this port does the same.
//
// **NaN padding.** Allen-style NWB files pad sweeps with NaN after the recording ends (DANDI 001893: up to millions of
// samples). IPFX given such arrays fails silently: filtfilt's backward pass carries the NaN through the whole trace, so
// no spike is found, and numpy's argmax takes a NaN as the maximum. Allen's own pipeline never meets the padding,
// because it reads a sweep only to the end of its recording. So ipfxSpikes does the same by default: it uses the sweep
// up to its last finite sample and ends the window there (`recordedOnly`). With recordedOnly false it behaves as
// IPFX does on the raw arrays, NaN and all; the test checks both.
//
// IPFX works in float64 on mV and seconds; this port does too, from the float32 sweep. Thresholds fall on samples
// (no interpolation), as in IPFX. Checked against IPFX itself by ipfx.test.ts and scripts/ipfx-compare.ts.

export interface IpfxSettings {
  /** thresh_frac: the fraction of the mean upstroke (IPFX 0.05). */
  fraction: number;
  /** filter: the Bessel cutoff, kHz; 0 for none (IPFX 10). */
  filter_kHz: number;
  /** dv_cutoff: dV/dt that marks a putative spike, V/s (IPFX 20). */
  dvCutoff_Vps: number;
  /** min_height: threshold to peak at least this, mV (IPFX 2). */
  minHeight_mV: number;
  /** min_peak: peak at least this, mV (IPFX −30). */
  minPeak_mV: number;
  /** max_interval: a threshold this far or further before its peak is searched again, s (IPFX 0.005). */
  maxInterval_s: number;
}

export const IPFX_DEFAULTS: IpfxSettings = { fraction: 0.05, filter_kHz: 10, dvCutoff_Vps: 20, minHeight_mV: 2, minPeak_mV: -30, maxInterval_s: 0.005 };

export interface IpfxSpike {
  threshold: number;
  peak: number;
  upstroke: number;
  /** A threshold IPFX took from the start of its search interval, having found no sample at or below the target. */
  fallback: boolean;
}

export interface IpfxResult {
  /** Sample indexes into the sweep. */
  spikes: IpfxSpike[];
  /** The target for the first search: fraction × mean upstroke, V/s. */
  target_Vps: number | null;
  /** Set where IPFX itself would raise, with its message; spikes are then empty. */
  error: string | null;
  /** How many samples were used: the sweep up to its last finite sample, unless recordedOnly was false. */
  recorded: number;
}

// ---------------------------------------------------------------------------
// scipy.signal.bessel(4, Wn, "low") and filtfilt, as scipy 1.17 computes them

type C = [number, number];
const cmul = (a: C, b: C): C => [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]];
const cdiv = (a: C, b: C): C => {
  const d = b[0] * b[0] + b[1] * b[1];
  return [(a[0] * b[0] + a[1] * b[1]) / d, (a[1] * b[0] - a[0] * b[1]) / d];
};

/** scipy besselap(4, norm="phase") poles. */
const BESSEL4_PHASE: C[] = [
  [-0.6572111716718828, 0.8301614350048732],
  [-0.9047587967882448, 0.27091873300387465],
  [-0.9047587967882448, -0.27091873300387465],
  [-0.6572111716718828, -0.8301614350048732],
];

/** numpy.poly: the coefficients of prod(x − r), highest power first. */
function poly(roots: C[]): C[] {
  let c: C[] = [[1, 0]];
  for (const r of roots) {
    const next: C[] = c.map((x) => [x[0], x[1]] as C).concat([[0, 0]]);
    for (let i = 0; i < c.length; i++) {
      const m = cmul(c[i], r);
      next[i + 1] = [next[i + 1][0] - m[0], next[i + 1][1] - m[1]];
    }
    c = next;
  }
  return c;
}

/** signal.bessel(4, Wn, "low"), Wn a fraction of Nyquist: iirfilter → lp2lp_zpk → bilinear_zpk → zpk2tf (fs = 2). */
export function bessel4(wn: number): { b: number[]; a: number[] } {
  const fs = 2;
  const warped = 2 * fs * Math.tan((Math.PI * wn) / fs);
  const p = BESSEL4_PHASE.map((x): C => [x[0] * warped, x[1] * warped]);
  let k = Math.pow(warped, 4); // besselap k = 1, times wo^degree
  const fs2 = 2 * fs;
  const pd = p.map((x) => cdiv([fs2 + x[0], x[1]], [fs2 - x[0], -x[1]]));
  // k_d = k * real(prod(fs2 − z) / prod(fs2 − p)), no zeros
  let den: C = [1, 0];
  for (const x of p) den = cmul(den, [fs2 - x[0], -x[1]]);
  k = k * cdiv([1, 0], den)[0];
  const zb = poly([[-1, 0], [-1, 0], [-1, 0], [-1, 0]]).map((x) => x[0] * k);
  const pa = poly(pd).map((x) => x[0]);
  return { b: zb, a: pa };
}

/** scipy lfilter_zi: the steady state of the filter for a unit step. */
function lfilterZi(b: number[], a: number[]): number[] {
  const n = a.length - 1;
  // (I − companion(a)ᵀ) zi = b[1:] − a[1:]·b[0]; companion(a) has −a[1:]/a[0] on its first row and ones below
  const M: number[][] = [];
  for (let i = 0; i < n; i++) {
    M.push(new Array(n).fill(0));
    for (let j = 0; j < n; j++) {
      const compT = j === 0 ? -a[i + 1] / a[0] : i === j - 1 ? 1 : 0; // companion[j][i]
      M[i][j] = (i === j ? 1 : 0) - compT;
    }
  }
  const B = b.slice(1).map((x, i) => x - a[i + 1] * b[0]);
  // Gaussian elimination with partial pivoting
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
    [M[c], M[piv]] = [M[piv], M[c]];
    [B[c], B[piv]] = [B[piv], B[c]];
    for (let r = c + 1; r < n; r++) {
      const f = M[r][c] / M[c][c];
      for (let j = c; j < n; j++) M[r][j] -= f * M[c][j];
      B[r] -= f * B[c];
    }
  }
  const zi = new Array(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let s = B[r];
    for (let j = r + 1; j < n; j++) s -= M[r][j] * zi[j];
    zi[r] = s / M[r][r];
  }
  return zi;
}

/** scipy lfilter, direct form II transposed, from state zi; a[0] = 1. */
function lfilter(b: number[], a: number[], x: Float64Array, zi: number[]): Float64Array {
  const n = b.length - 1;
  const z = zi.slice();
  const y = new Float64Array(x.length);
  for (let i = 0; i < x.length; i++) {
    const xi = x[i];
    const yi = b[0] * xi + z[0];
    for (let j = 0; j < n - 1; j++) z[j] = b[j + 1] * xi + z[j + 1] - a[j + 1] * yi;
    z[n - 1] = b[n] * xi - a[n] * yi;
    y[i] = yi;
  }
  return y;
}

/** scipy filtfilt(b, a, x) with its defaults: odd extension of 3 × max(len(a), len(b)) samples, method "pad". */
export function filtfilt(b: number[], a: number[], x: Float64Array): Float64Array {
  const edge = 3 * Math.max(a.length, b.length);
  const n = x.length;
  if (n <= edge) throw new Error(`The length of the input vector x must be greater than padlen, which is ${edge}.`);
  const ext = new Float64Array(n + 2 * edge);
  for (let i = 0; i < edge; i++) ext[i] = 2 * x[0] - x[edge - i];
  ext.set(x, edge);
  for (let i = 0; i < edge; i++) ext[edge + n + i] = 2 * x[n - 1] - x[n - 2 - i];
  const zi = lfilterZi(b, a);
  const f = lfilter(b, a, ext, zi.map((z) => z * ext[0]));
  f.reverse();
  const g = lfilter(b, a, f, zi.map((z) => z * f[0]));
  g.reverse();
  return g.slice(edge, edge + n);
}

// ---------------------------------------------------------------------------
// The IPFX steps

/** time_series_utils.calculate_dvdt: V/s, one shorter than v. v in mV, t in s. */
export function ipfxDvdt(v: Float64Array, t: Float64Array, filter_kHz: number): Float64Array {
  let vf = v;
  if (filter_kHz) {
    const fsamp = 1 / (t[1] - t[0]);
    const coeff = (filter_kHz * 1e3) / (fsamp / 2);
    if (coeff < 0 || coeff >= 1) {
      throw new Error(
        `bessel coeff (${coeff.toFixed(6)}) is outside of valid range [0,1); cannot filter sampling frequency ${(fsamp / 1e3).toFixed(1)} kHz with cutoff frequency ${filter_kHz.toFixed(1)} kHz.`,
      );
    }
    const { b, a } = bessel4(coeff);
    vf = filtfilt(b, a, v);
  }
  const out = new Float64Array(v.length - 1);
  for (let i = 0; i < out.length; i++) out[i] = (1e-3 * (vf[i + 1] - vf[i])) / (t[i + 1] - t[i]);
  return out;
}

/** numpy argmin(|t − t0|), with IPFX's assertion that t0 lies within t. */
function timeIndex(t: Float64Array, t0: number): number {
  if (!(t[0] <= t0 && t0 <= t[t.length - 1])) throw new Error(`Given time (${t0.toFixed(6)}) is outside of time range (${t[0].toFixed(6)}, ${t[t.length - 1].toFixed(6)})`);
  let best = 0;
  let bd = Infinity;
  for (let i = 0; i < t.length; i++) {
    const d = Math.abs(t[i] - t0);
    if (d < bd) (bd = d), (best = i);
  }
  return best;
}

/** numpy argmax over y[from:to]: the first maximum, and the first NaN if there is one (numpy takes NaN as the maximum). */
function argmax(y: ArrayLike<number>, from: number, to: number): number {
  if (to <= from) throw new Error("attempt to get argmax of an empty sequence");
  let best = from;
  if (Number.isNaN(y[from])) return from;
  for (let i = from + 1; i < to; i++) {
    if (Number.isNaN(y[i])) return i;
    if (y[i] > y[best]) best = i;
  }
  return best;
}

/** The number of samples up to and including the last finite one. */
export function recordedLength(v: ArrayLike<number>): number {
  let n = v.length;
  while (n > 0 && !Number.isFinite(v[n - 1])) n--;
  return n;
}

/** Last index, searching y[from], y[from−1], … down to y[downTo + 1], where test holds: numpy flatnonzero on the
 *  reversed slice y[from:downTo:-1], first hit. −1 when none. */
function backFind(y: Float64Array, from: number, downTo: number, test: (x: number) => boolean): number {
  for (let i = Math.min(from, y.length - 1); i > downTo; i--) if (test(y[i])) return i;
  return -1;
}

/** SpikeFeatureExtractor(start, end, …).process(t, v, i), as far as thresholds, peaks and upstrokes. With
 *  recordedOnly (the default), the sweep is first cut after its last finite sample and `end` is kept inside it, as
 *  Allen's pipeline reads a NaN-padded sweep; a window that starts after the recording has no spikes. */
export function ipfxSpikes(v: Float64Array, t: Float64Array, start: number, end: number, s: IpfxSettings, opt: { recordedOnly?: boolean } = {}): IpfxResult {
  if (opt.recordedOnly ?? true) {
    const n = recordedLength(v);
    if (n < v.length) {
      if (n < 2 || start > t[n - 1]) return { spikes: [], target_Vps: null, error: null, recorded: n };
      v = v.subarray(0, n);
      t = t.subarray(0, n);
      end = Math.min(end, t[n - 1]);
    }
  }
  const recorded = v.length;
  let dvdt: Float64Array;
  try {
    dvdt = ipfxDvdt(v, t, s.filter_kHz);
  } catch (e) {
    return { spikes: [], target_Vps: null, error: `ValueError: ${(e as Error).message}`, recorded };
  }
  try {
    return { ...run(v, t, dvdt, start, end, s), recorded };
  } catch (e) {
    return { spikes: [], target_Vps: null, error: (e as Error).message, recorded };
  }
}

function run(v: Float64Array, t: Float64Array, dvdt: Float64Array, start: number, end: number, s: IpfxSettings): Omit<IpfxResult, "recorded"> {
  // detect_putative_spikes, with dvdt given: dvdt[start_index:end_index]
  const si = timeIndex(t, start);
  const ei = timeIndex(t, end);
  let put: number[] = [];
  for (let i = si; i + 1 < Math.min(ei, dvdt.length); i++) if (dvdt[i] < s.dvCutoff_Vps && dvdt[i + 1] >= s.dvCutoff_Vps) put.push(i);
  if (put.length > 1) {
    const kept = [put[0]];
    for (let j = 1; j < put.length; j++) {
      let neg = false;
      for (let i = put[j - 1]; i < put[j]; i++) if (dvdt[i] < 0) { neg = true; break; }
      if (neg) kept.push(put[j]);
    }
    put = kept;
  }
  // find_peak_indexes
  let peaks = put.map((spk, j) => argmax(v, spk, j + 1 < put.length ? put[j + 1] : ei));
  // filter_putative_spikes
  if (put.length) {
    const dm: boolean[] = [];
    for (let j = 0; j + 1 < put.length; j++) {
      let neg = false;
      for (let i = peaks[j]; i < put[j + 1]; i++) if (dvdt[i] < 0) { neg = true; break; }
      dm.push(neg);
    }
    const pk = peaks.filter((_, j) => (j < dm.length ? dm[j] : true));
    const sp = put.filter((_, j) => (j === 0 ? true : dm[j - 1]));
    peaks = pk;
    put = sp;
    const keep = put.map((_, j) => v[peaks[j]] >= s.minPeak_mV && v[peaks[j]] - v[put[j]] >= s.minHeight_mV);
    put = put.filter((_, j) => keep[j]);
    peaks = peaks.filter((_, j) => keep[j]);
  }
  if (!put.length) return { spikes: [], target_Vps: null, error: null };
  // find_upstroke_indexes
  let up = put.map((spk, j) => argmax(dvdt, spk, peaks[j]));
  // refine_threshold_indexes
  const mean = (ix: number[]) => ix.reduce((a, i) => a + dvdt[i], 0) / ix.length;
  const target = mean(up) * s.fraction;
  let thr: number[] = [];
  let fb: boolean[] = [];
  up.forEach((u, j) => {
    const prev = j === 0 ? 0 : up[j - 1];
    const i = backFind(dvdt, u, prev, (x) => x <= target);
    thr.push(i < 0 ? prev : i);
    fb.push(i < 0);
  });
  // check_thresholds_and_peaks: overlaps
  const ov = new Set<number>();
  for (let j = 0; j + 1 < thr.length; j++) if (thr[j + 1] <= peaks[j] + 1) ov.add(j);
  if (ov.size) {
    thr = thr.filter((_, j) => !ov.has(j - 1));
    fb = fb.filter((_, j) => !ov.has(j - 1));
    peaks = peaks.filter((_, j) => !ov.has(j));
    up = up.filter((_, j) => !ov.has(j));
  }
  // too long from threshold to peak: search again, with thresh_frac 0.05 (process() does not pass its own)
  const tooLong = thr.map((x, j) => (t[peaks[j]] - t[x] >= s.maxInterval_s ? j : -1)).filter((j) => j >= 0);
  if (tooLong.length) {
    const target2 = mean(up) * 0.05;
    const drop = new Set<number>();
    for (const j of tooLong) {
      const t0 = timeIndex(t, t[peaks[j]] - s.maxInterval_s);
      const i = backFind(dvdt, up[j], t0, (x) => x <= target2);
      if (i < 0) {
        const spk = thr[j];
        const t1 = timeIndex(t, t[spk] + 2 * s.maxInterval_s);
        const np = argmax(v, spk, t1);
        if (t[np] - t[spk] < s.maxInterval_s && (j === thr.length - 1 || t[np] < t[thr[j + 1]])) peaks[j] = np;
        else drop.add(j);
      } else {
        thr[j] = i;
        fb[j] = false;
      }
    }
    if (drop.size) {
      thr = thr.filter((_, j) => !drop.has(j));
      fb = fb.filter((_, j) => !drop.has(j));
      peaks = peaks.filter((_, j) => !drop.has(j));
      up = up.filter((_, j) => !drop.has(j));
    }
  }
  return { spikes: thr.map((x, j) => ({ threshold: x, peak: peaks[j], upstroke: up[j], fallback: fb[j] })), target_Vps: target, error: null };
}

// Action-potential properties and passive QC from current-clamp step sweeps.
//
// For each cell:
// - **Rheobase sweep:** the sweep with the smallest positive step that has an AP during the step. Its first AP is
//   measured.
// - **QC sweep:** the sweep with the smallest negative step. QC is measured on it: input resistance, membrane time
//   constant, capacitance, sag, and bridge balance.
//
// Threshold methods. Every result names its method, and none falls back to another (ADR c89e):
// - **d1**: smoothed dV/dt crosses a cutoff (V/s). This is APpropV2_2's default, ap_analysis_v1_5.ipf:808 at
//   coding-project 65e61e9.
// - **d2**: smoothed d2V/dt2 crosses a cutoff (V/s²), rising. This is APpropV2_2 with use2ndDer=1, line 817.
// - **frac**: smoothed dV/dt crosses a fraction of the AP's peak dV/dt. This is the Allen Institute's style; it is
//   not in the lab's Igor code.
// - **d2max**: the peak of smoothed d2V/dt2 in a window before the dV/dt peak (Sekerli et al. 2004).
// - **d3max**: the peak of smoothed d3V/dt3 in the same window (Henze & Buzsáki 2001). The Igor code cites it but
//   never uses it.
// - **ipfx**: the Allen Institute's IPFX 2.1.2, ported step for step in ipfx.ts: 5% of the mean upstroke of every
//   spike in the step, on a Bessel-filtered dV/dt. For setting results beside Allen-style published numbers. Off in
//   the presets, and its settings are its own (s.ipfx), not shared with frac.
//
// d1 and d2 follow APpropV2_2 step by step, on the Igor ops checked against Igor in igorOps.oracle.test.ts:
// - each derivative is taken from the *unsmoothed* one below it, then smoothed by box2way;
// - the dV/dt peak comes from the unsmoothed dV/dt within 10 ms before to 20 ms after the AP's crossing of the
//   detection level;
// - the threshold search runs backwards from that peak to the step onset.
//
// Against Igor's own output (apQc.oracle.test.ts, docs/parity.md): d2 at 10,000 V/s² with box2way 7 on 368 APs; d1 at
// 1 V/s with dV/dt unsmoothed (the old ap() macro) on 261 APs; the box2way-7 dV/dt alone on 368. d1 on the smoothed
// dV/dt, as the current ap2way runs it, has no Igor run to compare with. frac, d2max and d3max are not Igor's, and the
// QC measures are cerebro's own definitions. Igor's current-clamp counterparts (CCcap in ap_analysis_v1_5.ipf,
// eventM with m_rin in event_analysis v0-2.ipf) define them differently and left no stored output in the 43 lab
// experiments searched; the lab's stored _Rinput and _capa are voltage clamp (docs/parity.md, "QC against Igor").
//
// Units: volts, amperes and seconds inside; results in mV, pA, ms, MΩ, pF, V/s and V/s².

import { differentiate, findLevel, findLevels, smoothBox, waveStats, wave, type Wave } from "./igorOps.ts";
import { commentsOf, isCurrentClamp, type CcCell, type CcSeries } from "./ccSweeps.ts";
import { IPFX_DEFAULTS, ipfxSpikes, type IpfxResult, type IpfxSettings } from "./ipfx.ts";

// ---------------------------------------------------------------------------
// Settings

export type Method = "d1" | "d2" | "frac" | "d2max" | "d3max" | "ipfx";
export const METHODS: Method[] = ["d1", "d2", "frac", "d2max", "d3max", "ipfx"];
export const METHOD_LABEL: Record<Method, string> = {
  d1: "1st derivative cutoff",
  d2: "2nd derivative cutoff",
  frac: "fraction of peak dV/dt",
  d2max: "peak of 2nd derivative",
  d3max: "peak of 3rd derivative",
  ipfx: "IPFX (fraction of mean upstroke)",
};

export interface ApQcSettings {
  /** The preset these came from, as the person chose it; "" when edited. */
  preset: string;
  /** An AP is a rising crossing of this level during the step, mV (Igor: 0, "assumes action potentials cross zero"). */
  apLevel_mV: number;
  /** box2way width for every derivative, samples (Igor's dsmooth). */
  dsmooth: number;
  d1Cutoff_Vps: number;
  d2Cutoff_Vps2: number;
  /** For "frac": the fraction of the AP's peak dV/dt. */
  fraction: number;
  /** A threshold this close after the step onset is reported with a note: the stimulus itself, not the AP, may have
   *  driven the derivative over the cutoff (a dcPSP does; ADR c89e), ms. */
  onsetGuard_ms: number;
  /** For d2max and d3max: how far before the dV/dt peak to look, ms. */
  maxWindow_ms: number;
  /** For "ipfx": IPFX's own settings, as SpikeFeatureExtractor takes them (ipfx.ts). Its defaults filter at 10 kHz,
   *  which IPFX refuses at 20 kHz sampling; the result then says so. */
  ipfx: IpfxSettings;
  /** Which method's threshold the amplitude, half-width, AHP and latency are measured from. */
  reference: Method;
  methods: Record<Method, boolean>;
  /** Around each AP: before and after its level crossing (Igor frontrange 10 ms, backrange 20 ms), ms. */
  front_ms: number;
  back_ms: number;
  /** The AHP minimum is looked for this long after the AP peak (Igor ahp_offset, 10 ms since 2020 for GnRH), ms. */
  ahpWindow_ms: number;
  /** QC: baseline before the step, and the steady state at the step's end, ms. */
  qcBaseline_ms: number;
  qcSteady_ms: number;
  /** QC: time after each step edge left out of the fit and of the bridge reading (artifact), ms. */
  qcSkip_ms: number;
  /** A stimulus change smaller than this, or shorter than 5 ms, is not a step (a 0 pA sweep's noise is not), pA. */
  minStep_pA: number;
  /** Plausibility: a cell outside these is flagged, never corrected. A wrong voltage gain shows here first. */
  check: {
    /** Baseline Vm of the QC sweep, mV. */
    baseMin_mV: number;
    baseMax_mV: number;
    /** AP peak above this, mV. */
    peakMax_mV: number;
    /** AP amplitude from threshold above this, mV. */
    ampMax_mV: number;
    /** Reference threshold above this, mV. */
    thrMax_mV: number;
    /** Any voltage in the sweeps used beyond ± this, mV. */
    absMax_mV: number;
    /** Baseline further than this from an RMP written in the file's comments, mV. */
    rmpTol_mV: number;
  };
  /** QC: unbalanced bridge resistance above which the cell is flagged, MΩ. */
  bridgeLimit_MOhm: number;
}

const common = {
  apLevel_mV: 0,
  dsmooth: 7,
  d2Cutoff_Vps2: 10000,
  fraction: 0.05,
  maxWindow_ms: 3,
  ipfx: IPFX_DEFAULTS,
  onsetGuard_ms: 1,
  reference: "d1" as Method,
  methods: { d1: true, d2: true, frac: true, d2max: true, d3max: true, ipfx: false },
  front_ms: 10,
  back_ms: 20,
  ahpWindow_ms: 10,
  qcBaseline_ms: 100,
  qcSteady_ms: 100,
  qcSkip_ms: 0.3,
  bridgeLimit_MOhm: 5,
  minStep_pA: 5,
  check: { baseMin_mV: -100, baseMax_mV: -30, peakMax_mV: 60, ampMax_mV: 150, thrMax_mV: -10, absMax_mV: 200, rmpTol_mV: 10 },
};

/** Starting points a person picks from; nothing is analysed until they do and press Analyse. */
export const PRESETS: Record<string, ApQcSettings> = {
  "Lab, GnRH (1 V/s)": { preset: "Lab, GnRH (1 V/s)", d1Cutoff_Vps: 1, ...common },
  "Lab, other cells (2 V/s)": { preset: "Lab, other cells (2 V/s)", d1Cutoff_Vps: 2, ...common },
};

/** How a cell's numbers are read: by the file's own units and conversion, or, for a file that contradicts itself,
 *  with the stored numbers of the voltage, the current or both taken to be mV and pA. A person chooses any but the
 *  first; it is recorded with the results. (DANDI 001261 labels pA as amperes with conversion 1 and stores volts
 *  correctly: "file V, stored pA".) */
export type Reading = "file" | "stored mV, pA" | "file V, stored pA" | "stored mV, file A";
export const READINGS: { value: Reading; label: string }[] = [
  { value: "file", label: "the file's own units and conversion" },
  { value: "stored mV, pA", label: "stored numbers are mV and pA" },
  { value: "file V, stored pA", label: "the file's voltage; stored current numbers are pA" },
  { value: "stored mV, file A", label: "stored voltage numbers are mV; the file's current" },
];
export const isReading = (x: unknown): x is Reading => READINGS.some((r) => r.value === x);

// ---------------------------------------------------------------------------
// Small helpers

/** tonys_tools.ipf box2way: reverse, Smooth/B floor(n/2), reverse, Smooth/B the rest. */
export function box2way(w: Wave, n: number): Wave {
  if (n <= 1) return w;
  const n1 = Math.floor(n / 2);
  const n2 = n1 + (n % 2);
  const rev = (y: Wave["y"]) => {
    const out = y.slice() as Wave["y"];
    out.reverse();
    return out;
  };
  const a = smoothBox({ ...w, y: rev(w.y) }, n1);
  return smoothBox({ ...w, y: rev(a.y) }, n2);
}

/** Igor's wave(x): linear interpolation between points. */
export function valueAt(w: Wave, x: number): number {
  const p = (x - w.x0) / w.dx;
  if (!(p >= 0)) return w.y[0];
  const i = Math.floor(p);
  if (i >= w.y.length - 1) return w.y[w.y.length - 1];
  return w.y[i] + (w.y[i + 1] - w.y[i]) * (p - i);
}

function mean(w: Wave, x1: number, x2: number): number {
  const i1 = Math.max(0, Math.round((x1 - w.x0) / w.dx));
  const i2 = Math.min(w.y.length, Math.round((x2 - w.x0) / w.dx));
  let s = 0;
  for (let i = i1; i < i2; i++) s += w.y[i];
  return i2 > i1 ? s / (i2 - i1) : NaN;
}

/** A sweep's response in volts and stimulus in amperes, as float32 (as Igor holds PatchMaster sweeps). */
export function inUnits(s: CcSeries, raw: Float32Array, reading: Reading, kind: "V" | "A"): Float32Array {
  const out = new Float32Array(raw.length);
  const stored = kind === "V" ? reading === "stored mV, pA" || reading === "stored mV, file A" : reading === "stored mV, pA" || reading === "file V, stored pA";
  if (!stored) {
    for (let i = 0; i < raw.length; i++) out[i] = raw[i] * s.conversion + s.offset;
  } else {
    const k = kind === "V" ? 1e-3 : 1e-12;
    for (let i = 0; i < raw.length; i++) out[i] = raw[i] * k;
  }
  return out;
}

// ---------------------------------------------------------------------------
// The step

export interface Step {
  /** Onset and offset, s from the sweep's first sample. */
  on: number;
  off: number;
  /** Step size and the current before it, A. */
  amp: number;
  base: number;
}

/** The step: the longest stretch where the stimulus departs from its baseline. A recorded stimulus is noisy (in DANDI
 *  000292 a 0 pA sweep varies by ±1.5 pA), so:
 *  - the baseline is the median of the first 5 ms;
 *  - a departure must exceed 5 robust standard deviations of that stretch;
 *  - a step must last at least 5 ms;
 *  - its size must reach `minAmp` (A).
 *  Null when there is no such step, as on a 0 pA sweep. */
export function stepOf(stim: Float32Array, rate: number, minAmp = 5e-12): Step | null {
  const n = stim.length;
  if (n < 3) return null;
  const head = Array.from(stim.subarray(0, Math.max(3, Math.min(n, Math.round(0.005 * rate))))).sort((x, y) => x - y);
  const med = (v: number[]) => v[Math.floor(v.length / 2)];
  const base = med(head);
  const noise = 1.4826 * med(head.map((x) => Math.abs(x - base)).sort((x, y) => x - y));
  const tol = Math.max(0.5e-12, 5 * noise, 0.5 * minAmp);
  const minLen = Math.max(3, Math.round(0.005 * rate));
  let best: [number, number] | null = null;
  let i = 0;
  while (i < n) {
    if (Math.abs(stim[i] - base) > tol) {
      let j = i;
      while (j < n && Math.abs(stim[j] - base) > tol) j++;
      if (j - i >= minLen && (!best || j - i > best[1] - best[0])) best = [i, j];
      i = j;
    } else i++;
  }
  if (!best) return null;
  const [a, b] = best;
  const m1 = a + Math.floor((b - a) * 0.1);
  const m2 = Math.max(m1 + 1, a + Math.ceil((b - a) * 0.9));
  let sum = 0;
  for (let k = m1; k < m2; k++) sum += stim[k];
  const amp = sum / (m2 - m1) - base;
  if (Math.abs(amp) < minAmp) return null;
  return { on: a / rate, off: b / rate, amp, base };
}

// ---------------------------------------------------------------------------
// One AP

export interface Threshold {
  method: Method;
  /** null when the method found nothing, with the reason. */
  t: number | null;
  v_mV: number | null;
  note: string;
}

export interface ApResult {
  /** APs during the step in this sweep. */
  count: number;
  thresholds: Threshold[];
  reference: Method;
  peak_mV: number;
  peakTime: number;
  amplitude_mV: number | null;
  halfWidth_ms: number | null;
  maxDvdt_Vps: number;
  minDvdt_Vps: number;
  ahp_mV: number | null;
  ahpTime_ms: number | null;
  latency_ms: number | null;
  /** For drawing: where the dV/dt peak and the level crossing were, s. */
  dpeakTime: number;
  crossing: number;
}

export function apsInStep(v: Wave, step: Step, level: number): Float64Array {
  const all = findLevels(v, level, { edge: 1 });
  return all.filter((x) => x >= step.on && x <= step.off);
}

/** Every derivative APpropV2_2 makes, each taken from the unsmoothed one below it, and each smoothed by box2way.
 *  The threshold methods search these, and the AP inspector draws these, so what is drawn is what was searched. */
export interface Derivatives {
  dsmooth: number;
  dv: Wave;
  ddv: Wave;
  dddv: Wave;
  sdv: Wave;
  sddv: Wave;
  sdddv: Wave;
}

export function derivatives(v: Wave, dsmooth: number): Derivatives {
  const dv = differentiate(v);
  const ddv = differentiate(dv);
  const dddv = differentiate(ddv);
  return { dsmooth, dv, ddv, dddv, sdv: box2way(dv, dsmooth), sddv: box2way(ddv, dsmooth), sdddv: box2way(dddv, dsmooth) };
}

/** Where one AP's measurement may look. The defaults are APpropV2_2's, which measures every AP of a sweep this way. */
export interface ApWindowOptions {
  /** The earliest time the backward threshold search, and the d2max/d3max window, may reach, s. Igor: the stimulus
   *  onset (`delay`), for every AP of the sweep. */
  searchFrom?: number;
  /** Keep the peak window (crossing − front_ms to crossing + back_ms), the half-width search and the min dV/dt
   *  inside these times, s: the neighbouring APs' crossings, so a taller AP within back_ms is not taken for this one.
   *  Igor does not clip. */
  clip?: [number, number];
  /** Derivatives already made for this sweep at s.dsmooth, so they are not made again. */
  d?: Derivatives;
  /** IPFX's spikes for this sweep and step at s.ipfx (ipfxFor), so they are not found again for each AP. */
  ipfx?: IpfxResult;
}

/** IPFX's spikes in the step, as SpikeFeatureExtractor(start = step onset, end = step end) finds them. */
export function ipfxFor(v: Wave, step: Step, s: ApQcSettings): IpfxResult {
  const n = v.y.length;
  const t = new Float64Array(n);
  const mv = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    t[i] = v.x0 + i * v.dx;
    mv[i] = v.y[i] * 1e3;
  }
  const last = t[n - 1];
  return ipfxSpikes(mv, t, Math.min(Math.max(step.on, t[0]), last), Math.min(Math.max(step.off, t[0]), last), s.ipfx);
}

/** The first AP during the step, as APpropV2_2 measures it. */
export function firstAp(v: Wave, step: Step, s: ApQcSettings): ApResult | null {
  const crossings = apsInStep(v, step, s.apLevel_mV * 1e-3);
  if (crossings.length === 0) return null;
  return apAt(v, step, s, crossings, 0);
}

/** The k-th AP of `crossings` (rising crossings of the AP level, from apsInStep), measured as APpropV2_2 measures each
 *  AP of a sweep (it loops over them all, line 763). With no options, apAt(…, 0) is firstAp, the measure checked
 *  against Igor. */
export function apAt(v: Wave, step: Step, s: ApQcSettings, crossings: Float64Array, k: number, opt: ApWindowOptions = {}): ApResult | null {
  if (k < 0 || k >= crossings.length) return null;
  const crossing = crossings[k];
  const front = s.front_ms * 1e-3;
  const back = s.back_ms * 1e-3;
  const start0 = opt.clip ? Math.max(crossing - front, opt.clip[0]) : crossing - front;
  const end0 = opt.clip ? Math.min(crossing + back, opt.clip[1]) : crossing + back;
  const backEnd = (t: number) => (opt.clip ? Math.min(t + back, opt.clip[1]) : t + back);

  const d = opt.d && opt.d.dsmooth === s.dsmooth ? opt.d : derivatives(v, s.dsmooth);
  const { dv, sdv, sddv, sdddv } = d;

  const vs = waveStats(v, start0, end0);
  const peakTime = vs.maxLoc;
  const peak = vs.max;
  const ds = waveStats(dv, start0, end0); // NOT SMOOTHED, as Igor
  const dpeak = ds.maxLoc;
  const maxDvdt = ds.max;

  const thresholds: Threshold[] = [];
  const onset = step.on;
  const searchFrom = opt.searchFrom ?? onset;
  const at = (method: Method, t: number | null, note = ""): Threshold => ({ method, t, v_mV: t === null ? null : valueAt(v, t) * 1e3, note });
  for (const m of METHODS) {
    if (!s.methods[m]) continue;
    if (m === "d1" || m === "d2" || m === "frac") {
      const w = m === "d2" ? sddv : sdv;
      const level2 = m === "d1" ? s.d1Cutoff_Vps : m === "d2" ? s.d2Cutoff_Vps2 : s.fraction * maxDvdt;
      const r = findLevel(w, level2, { startX: dpeak, endX: searchFrom, edge: m === "d2" ? 1 : 0 });
      thresholds.push(r.found ? at(m, r.x) : at(m, null, `no crossing of ${level2.toPrecision(3)} ${m === "d2" ? "V/s²" : "V/s"} between ${searchFrom === onset ? "the step onset" : "the search start"} and the dV/dt peak`));
    } else if (m === "ipfx") {
      const r = opt.ipfx ?? ipfxFor(v, step, s);
      if (r.error) {
        thresholds.push(at(m, null, `IPFX raises here: ${r.error}`));
        continue;
      }
      // the IPFX spike that is this AP: its peak in this AP's peak window, nearest the peak measured here
      let best: (typeof r.spikes)[number] | null = null;
      for (const sp of r.spikes) {
        const tp = v.x0 + sp.peak * v.dx;
        if (tp < start0 || tp > end0) continue;
        if (!best || Math.abs(tp - peakTime) < Math.abs(v.x0 + best.peak * v.dx - peakTime)) best = sp;
      }
      if (!best) thresholds.push(at(m, null, "IPFX finds no spike at this AP"));
      else
        thresholds.push(
          at(m, v.x0 + best.threshold * v.dx, best.fallback ? "IPFX found no dV/dt at or below its target and took the start of its search interval, as it does without saying so" : ""),
        );
    } else {
      const w = m === "d2max" ? sddv : sdddv;
      const from = Math.max(searchFrom, dpeak - s.maxWindow_ms * 1e-3);
      const st = waveStats(w, from, dpeak);
      thresholds.push(st.n > 0 ? at(m, st.maxLoc) : at(m, null, "empty window"));
    }
  }

  for (const t of thresholds) {
    if (t.t !== null && t.t - onset < s.onsetGuard_ms * 1e-3) {
      t.note = `within ${s.onsetGuard_ms} ms of the step onset: the stimulus may have crossed the cutoff, not the AP`;
    }
  }
  const ref = thresholds.find((t) => t.method === s.reference && t.t !== null) ?? null;
  let amplitude: number | null = null;
  let halfWidth: number | null = null;
  let ahp: number | null = null;
  let ahpTime: number | null = null;
  if (ref && ref.t !== null) {
    const thr = valueAt(v, ref.t);
    amplitude = (peak - thr) * 1e3;
    const half = thr + 0.5 * (peak - thr);
    const up = findLevel(v, half, { startX: peakTime, endX: ref.t });
    const down = findLevel(v, half, { startX: peakTime, endX: backEnd(peakTime) });
    if (up.found && down.found) halfWidth = (down.x - up.x) * 1e3;
    const a = waveStats(v, peakTime, peakTime + s.ahpWindow_ms * 1e-3);
    ahp = (a.min - thr) * 1e3;
    ahpTime = (a.minLoc - peakTime) * 1e3;
  }
  const minDvdt = waveStats(dv, peakTime, backEnd(peakTime)).min;
  return {
    count: crossings.length,
    thresholds,
    reference: s.reference,
    peak_mV: peak * 1e3,
    peakTime,
    amplitude_mV: amplitude,
    halfWidth_ms: halfWidth,
    maxDvdt_Vps: maxDvdt,
    minDvdt_Vps: minDvdt,
    ahp_mV: ahp,
    ahpTime_ms: ahpTime,
    latency_ms: ref && ref.t !== null ? (ref.t - onset) * 1e3 : null,
    dpeakTime: dpeak,
    crossing,
  };
}

// ---------------------------------------------------------------------------
// Passive QC from a negative step

export interface QcResult {
  base_mV: number;
  steady_mV: number;
  min_mV: number;
  minTime: number;
  rin_MOhm: number;
  tau_ms: number | null;
  cm_pF: number | null;
  /** (steady − min) / (base − min): 0 with no sag. */
  sagRatio: number;
  /** The exponential fit's value at the step onset minus the baseline: what the electrode adds at once, mV. */
  bridgeOn_mV: number | null;
  bridgeOn_MOhm: number | null;
  /** The same across the step's end: the recovery's fit carried back to the edge, minus the voltage just before it, mV. */
  bridgeOff_mV: number;
  bridgeOff_MOhm: number;
  bridgeFlag: boolean;
  /** How well the single exponential fits its window: 1 − SSE/SST. A fast second component lowers it, and leaves a
   *  shape in the residuals that the QC view draws. */
  fitR2: number | null;
  /** The fit, for drawing: V(t) = c + a·exp(−(t − on)/τ) from fitFrom to fitTo, in V and s. */
  fit: { c: number; a: number; tau: number; from: number; to: number; on: number } | null;
  /** The same single exponential fitted to the recovery after the step ends, from just after the end to three
   *  charging τ later: a second τ, which should agree with the first in a passive cell. `on` is the step's end. */
  fitOff: { c: number; a: number; tau: number; from: number; to: number; on: number } | null;
  tauOff_ms: number | null;
  fitOffR2: number | null;
  /** The voltage just before the step's end, V (the recovery's starting level). */
  endV: number;
}

/** Least squares c + a·exp(−t/τ) over τ, with c and a solved exactly at each τ. */
export function fitExp(t: Float64Array, y: Float64Array, tauLo: number, tauHi: number): { c: number; a: number; tau: number; sse: number } | null {
  const n = t.length;
  if (n < 5 || !(tauHi > tauLo)) return null;
  const solve = (tau: number) => {
    let se = 0, see = 0, sy = 0, sey = 0;
    for (let i = 0; i < n; i++) {
      const e = Math.exp(-t[i] / tau);
      se += e;
      see += e * e;
      sy += y[i];
      sey += e * y[i];
    }
    const det = n * see - se * se;
    if (Math.abs(det) < 1e-300) return null;
    const a = (n * sey - se * sy) / det;
    const c = (sy - a * se) / n;
    let sse = 0;
    for (let i = 0; i < n; i++) {
      const r = y[i] - c - a * Math.exp(-t[i] / tau);
      sse += r * r;
    }
    return { c, a, tau, sse };
  };
  // a log grid, then golden section about the best
  const steps = 80;
  let best: ReturnType<typeof solve> = null;
  let bestK = 0;
  for (let k = 0; k <= steps; k++) {
    const tau = tauLo * Math.pow(tauHi / tauLo, k / steps);
    const r = solve(tau);
    if (r && (!best || r.sse < best.sse)) (best = r), (bestK = k);
  }
  if (!best) return null;
  let lo = Math.log(tauLo) + (Math.max(0, bestK - 1) / steps) * Math.log(tauHi / tauLo);
  let hi = Math.log(tauLo) + (Math.min(steps, bestK + 1) / steps) * Math.log(tauHi / tauLo);
  const gr = (Math.sqrt(5) - 1) / 2;
  for (let it = 0; it < 60; it++) {
    const m1 = hi - gr * (hi - lo);
    const m2 = lo + gr * (hi - lo);
    const r1 = solve(Math.exp(m1));
    const r2 = solve(Math.exp(m2));
    if (!r1 || !r2) break;
    if (r1.sse < r2.sse) hi = m2;
    else lo = m1;
  }
  const r = solve(Math.exp((lo + hi) / 2));
  return r && r.sse <= best.sse ? r : best;
}

export function passiveQc(v: Wave, step: Step, s: ApQcSettings): QcResult {
  const base = mean(v, step.on - s.qcBaseline_ms * 1e-3, step.on);
  const steady = mean(v, step.off - s.qcSteady_ms * 1e-3, step.off);
  const skip = s.qcSkip_ms * 1e-3;
  // the minimum, found on a 1 ms boxcar so noise does not place it
  const smooth = smoothBox(v, Math.max(1, Math.round(1e-3 / v.dx)));
  const ms = waveStats(smooth, step.on + skip, step.off);
  const rin = (steady - base) / step.amp; // ohms

  // fit from just after the onset to the minimum (the peak of the hyperpolarisation, before any sag)
  const from = step.on + skip;
  const to = Math.max(from + 20 * v.dx, ms.minLoc);
  const i1 = Math.round((from - v.x0) / v.dx);
  const i2 = Math.min(v.y.length, Math.round((to - v.x0) / v.dx));
  const n = Math.max(0, i2 - i1);
  const t = new Float64Array(n);
  const y = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    t[k] = (i1 + k) * v.dx + v.x0 - step.on;
    y[k] = v.y[i1 + k];
  }
  const f = fitExp(t, y, Math.max(v.dx, 1e-5), Math.max(10 * v.dx, (to - step.on) * 2));
  const tau = f ? f.tau : null;
  let sst = 0;
  if (n > 0) {
    let my = 0;
    for (let k = 0; k < n; k++) my += y[k];
    my /= n;
    for (let k = 0; k < n; k++) sst += (y[k] - my) ** 2;
  }
  const fitR2 = f && sst > 0 ? 1 - f.sse / sst : null;
  const bridgeOn = f ? f.c + f.a - base : null;

  // across the step's end: the voltage just before it, and the recovery fitted from after the skipped artifact and
  // carried back to the edge. The membrane cannot jump, so any difference is the electrode's.
  const w = Math.max(3 * v.dx, 0.1e-3);
  const before = mean(v, step.off - w, step.off);
  const rFrom = step.off + skip;
  const rTo = Math.min(v.x0 + (v.y.length - 1) * v.dx, step.off + Math.max(20 * v.dx, 3 * (tau ?? 0.02)));
  const j1 = Math.round((rFrom - v.x0) / v.dx);
  const j2 = Math.min(v.y.length, Math.round((rTo - v.x0) / v.dx));
  const rt = new Float64Array(Math.max(0, j2 - j1));
  const ry = new Float64Array(rt.length);
  for (let k = 0; k < rt.length; k++) {
    rt[k] = (j1 + k) * v.dx + v.x0 - step.off;
    ry[k] = v.y[j1 + k];
  }
  const rf = fitExp(rt, ry, Math.max(v.dx, 1e-5), Math.max(10 * v.dx, (rTo - step.off) * 2));
  const bridgeOff = (rf ? rf.c + rf.a : mean(v, rFrom, rFrom + w)) - before;
  let sstOff = 0;
  if (ry.length) {
    let my = 0;
    for (let k = 0; k < ry.length; k++) my += ry[k];
    my /= ry.length;
    for (let k = 0; k < ry.length; k++) sstOff += (ry[k] - my) ** 2;
  }
  const bridgeOnR = bridgeOn === null ? null : bridgeOn / step.amp;
  const bridgeOffR = -bridgeOff / step.amp;
  const lim = s.bridgeLimit_MOhm * 1e6;
  return {
    base_mV: base * 1e3,
    steady_mV: steady * 1e3,
    min_mV: ms.min * 1e3,
    minTime: ms.minLoc,
    rin_MOhm: rin / 1e6,
    tau_ms: tau === null ? null : tau * 1e3,
    cm_pF: tau === null || !(rin > 0) ? null : (tau / rin) * 1e12,
    sagRatio: base - ms.min === 0 ? 0 : (steady - ms.min) / (base - ms.min),
    bridgeOn_mV: bridgeOn === null ? null : bridgeOn * 1e3,
    bridgeOn_MOhm: bridgeOnR === null ? null : bridgeOnR / 1e6,
    bridgeOff_mV: bridgeOff * 1e3,
    bridgeOff_MOhm: bridgeOffR / 1e6,
    fitR2,
    bridgeFlag: Math.abs(bridgeOffR) > lim || (bridgeOnR !== null && Math.abs(bridgeOnR) > lim),
    fit: f ? { c: f.c, a: f.a, tau: f.tau, from, to, on: step.on } : null,
    fitOff: rf ? { c: rf.c, a: rf.a, tau: rf.tau, from: rFrom, to: rTo, on: step.off } : null,
    tauOff_ms: rf ? rf.tau * 1e3 : null,
    fitOffR2: rf && sstOff > 0 ? 1 - rf.sse / sstOff : null,
    endV: before,
  };
}

// ---------------------------------------------------------------------------
// A cell

export interface SweepStep {
  index: number;
  sweepNumber: number | null;
  step: Step | null;
  /** APs during the step at the detection level. */
  aps: number;
}

export interface CellResult {
  record: string;
  source: string;
  reading: Reading;
  rate: number | null;
  protocol: string;
  steps: SweepStep[];
  /** Index into the cell's sweeps; chosen automatically unless the person picked one. */
  rheobaseIndex: number | null;
  rheobaseChosenBy: "smallest step with an AP" | "person";
  qcIndex: number | null;
  qcChosenBy: "smallest negative step" | "person";
  ap: ApResult | null;
  qc: QcResult | null;
  rheobase_pA: number | null;
  holding_pA: number | null;
  /** The current before the QC sweep's step, pA. */
  qcHolding_pA: number | null;
  qcStep_pA: number | null;
  notes: string[];
  /** Plausibility flags: values no cell should have, most often from a wrong gain or unit. Never corrected. */
  checks: string[];
  settings: ApQcSettings;
}

export function sweepWaves(cell: CcCell, i: number, reading: Reading): { v: Wave; stim: Float32Array | null; rate: number } | null {
  const sw = cell.sweeps[i];
  const r = sw.meta.response;
  // only current clamp is measured: a voltage-clamp sweep, a TTL or a stimulus stored as a response is not a voltage
  if (!r || !sw.response || !r.rate || !isCurrentClamp(r)) return null;
  const v = wave(inUnits(r, sw.response, reading, "V"), 1 / r.rate);
  const st = sw.meta.stimulus && sw.stimulus ? inUnits(sw.meta.stimulus, sw.stimulus, reading, "A") : null;
  return { v, stim: st, rate: r.rate };
}

export function analyseCell(
  cell: CcCell,
  s: ApQcSettings,
  reading: Reading,
  pick: { rheobase?: number | null; qc?: number | null } = {},
): CellResult {
  const notes: string[] = [];
  const level = s.apLevel_mV * 1e-3;
  const steps: SweepStep[] = cell.sweeps.map((sw, index) => {
    const w = sweepWaves(cell, index, reading);
    const step = w && w.stim ? stepOf(w.stim, w.rate, s.minStep_pA * 1e-12) : null;
    const aps = w && step ? apsInStep(w.v, step, level).length : 0;
    return { index, sweepNumber: sw.meta.response?.sweepNumber ?? null, step, aps };
  });
  const pos = steps.filter((x) => x.step && x.step.amp > 0).sort((a, b) => a.step!.amp - b.step!.amp);
  const neg = steps.filter((x) => x.step && x.step.amp < 0).sort((a, b) => b.step!.amp - a.step!.amp);
  const autoR = pos.find((x) => x.aps > 0)?.index ?? null;
  const autoQ = neg[0]?.index ?? null;
  const rheobaseIndex = pick.rheobase ?? autoR;
  const qcIndex = pick.qc ?? autoQ;
  if (autoR === null) notes.push("no positive step has an AP at the detection level");
  if (autoQ === null) notes.push("no negative step");

  let ap: ApResult | null = null;
  let rheobase: number | null = null;
  let holding: number | null = null;
  if (rheobaseIndex !== null) {
    const w = sweepWaves(cell, rheobaseIndex, reading)!;
    const st = steps[rheobaseIndex].step;
    if (st) {
      ap = firstAp(w.v, st, s);
      rheobase = st.amp * 1e12;
      holding = st.base * 1e12;
      if (!ap) notes.push(`sweep ${steps[rheobaseIndex].sweepNumber} has no AP at ${s.apLevel_mV} mV during its step`);
      for (const t of ap?.thresholds ?? []) if (t.note) notes.push(`${METHOD_LABEL[t.method]}: ${t.note}`);
      if (ap && !ap.thresholds.some((t) => t.method === s.reference && t.t !== null)) notes.push(`reference method (${METHOD_LABEL[s.reference]}) found no threshold, so amplitude, half-width, AHP and latency are empty`);
    }
  }
  let qc: QcResult | null = null;
  let qcStep: number | null = null;
  let qcHolding: number | null = null;
  if (qcIndex !== null) {
    const w = sweepWaves(cell, qcIndex, reading)!;
    const st = steps[qcIndex].step;
    if (st) {
      qc = passiveQc(w.v, st, s);
      qcStep = st.amp * 1e12;
      qcHolding = st.base * 1e12;
      if (qc.bridgeFlag) notes.push(`bridge: an unbalanced electrode resistance above ${s.bridgeLimit_MOhm} MΩ`);
      if (steps[qcIndex].aps > 0) notes.push("the QC sweep has an AP during its step");
    }
  }
  const checks = plausibility(cell, s, reading, { ap, qc, rheobaseIndex, qcIndex });
  const protocol = (() => {
    const d = cell.sweeps[0]?.meta.response?.description;
    return d && typeof d === "object" && "protocol" in d ? String((d as { protocol: unknown }).protocol) : "";
  })();
  return {
    record: cell.manifest.name.replace(/_icephys$/, ""),
    source: cell.manifest.source.file,
    reading,
    rate: cell.sweeps[0]?.meta.response?.rate ?? null,
    protocol,
    steps,
    rheobaseIndex,
    rheobaseChosenBy: pick.rheobase != null ? "person" : "smallest step with an AP",
    qcIndex,
    qcChosenBy: pick.qc != null ? "person" : "smallest negative step",
    ap,
    qc,
    rheobase_pA: rheobase,
    holding_pA: holding,
    qcHolding_pA: qcHolding,
    qcStep_pA: qcStep,
    notes,
    checks,
    settings: s,
  };
}

/** The RMP an experimenter wrote in a file's comments ("RMP: -75.2 mv", "C6 RMP -63.2 mv;layer 5"), mV. */
export function rmpFromComments(comments: string[]): number | null {
  for (const raw of comments) {
    // as typed in DANDI 000292: "RMP: --59.4 mv", "RMP -63..2 mv"
    const c = raw.replace(/-+/g, "-").replace(/\.{2,}/g, ".");
    const m = /RMP\s*[:=]?\s*(-?\s*\d+(?:\.\d+)?)\s*m?v/i.exec(c);
    if (m) return Number(m[1].replace(/\s+/g, ""));
  }
  return null;
}

/** Flags for values no cell should have. Each says what was seen and what it suggests. */
/** Below this peak dV/dt a crossing of the AP level is not taken for an AP in the checks, V/s. */
const MIN_AP_DVDT = 10;

export function plausibility(
  cell: CcCell,
  s: ApQcSettings,
  reading: Reading,
  r: { ap: ApResult | null; qc: QcResult | null; rheobaseIndex: number | null; qcIndex: number | null },
): string[] {
  const c = s.check;
  const out: string[] = [];
  const gain = "check the voltage gain or unit";
  if (r.qc) {
    if (r.qc.base_mV < c.baseMin_mV || r.qc.base_mV > c.baseMax_mV) out.push(`baseline Vm ${r.qc.base_mV.toFixed(1)} mV is outside ${c.baseMin_mV} to ${c.baseMax_mV} mV: ${gain}`);
    const rmp = rmpFromComments(cell.sweeps.flatMap((x) => commentsOf(x.meta.response)));
    if (rmp !== null && Math.abs(r.qc.base_mV - rmp) > c.rmpTol_mV) out.push(`the file's comment gives RMP ${rmp} mV, the baseline here is ${r.qc.base_mV.toFixed(1)} mV: ${gain} (or a holding current)`);
  }
  if (r.ap) {
    if (r.ap.peak_mV > c.peakMax_mV) out.push(`AP peak ${r.ap.peak_mV.toFixed(1)} mV is above +${c.peakMax_mV} mV: ${gain}`);
    if (r.ap.amplitude_mV !== null && r.ap.amplitude_mV > c.ampMax_mV) out.push(`AP amplitude ${r.ap.amplitude_mV.toFixed(1)} mV is above ${c.ampMax_mV} mV: ${gain}`);
    const ref = r.ap.thresholds.find((t) => t.method === s.reference);
    if (ref?.v_mV != null && ref.v_mV > c.thrMax_mV) out.push(`threshold ${ref.v_mV.toFixed(1)} mV is above ${c.thrMax_mV} mV: ${gain}`);
    // a slow crossing of the AP level is not an AP (DANDI 001893: a cell held near 0 mV crosses it on a step)
    if (r.ap.maxDvdt_Vps < MIN_AP_DVDT) out.push(`the "AP" rises at most ${r.ap.maxDvdt_Vps.toFixed(1)} V/s, below ${MIN_AP_DVDT} V/s: not an AP; look at the rheobase sweep`);
  }
  if (r.rheobaseIndex !== null) {
    // the cell before the rheobase step: a depolarised or dead cell crosses the AP level without firing
    const w = sweepWaves(cell, r.rheobaseIndex, reading);
    const st = w?.stim ? stepOf(w.stim, w.rate, s.minStep_pA * 1e-12) : null;
    if (w && st) {
      const pre = mean(w.v, Math.max(0, st.on - 0.02), st.on) * 1e3;
      if (Number.isFinite(pre) && (pre < c.baseMin_mV || pre > c.baseMax_mV)) out.push(`the rheobase sweep sits at ${pre.toFixed(1)} mV before its step, outside ${c.baseMin_mV} to ${c.baseMax_mV} mV: ${gain} (or the cell)`);
    }
  }
  let worst = 0;
  for (const i of [r.rheobaseIndex, r.qcIndex]) {
    if (i === null) continue;
    const w = sweepWaves(cell, i, reading);
    if (!w) continue;
    for (const v of w.v.y) if (Math.abs(v) > worst) worst = Math.abs(v);
  }
  if (worst * 1e3 > c.absMax_mV) out.push(`the voltage reaches ${(worst * 1e3).toFixed(0)} mV in the sweeps used, beyond ±${c.absMax_mV} mV: ${gain}`);
  return out;
}

/** What a person should know about a record that is not wrong in it: series that are not current clamp (listed, never
 *  drawn as a voltage or measured), and samples that are NaN (DANDI 001893 pads its sweeps with NaN). */
export function importNotes(cell: CcCell): string[] {
  const out: string[] = [];
  const other = new Map<string, number>();
  for (const s of cell.sweeps) {
    if (isCurrentClamp(s.meta.response)) continue;
    const t = s.meta.response?.type || "untyped";
    other.set(t, (other.get(t) ?? 0) + 1);
  }
  if (other.size) out.push(`${[...other].map(([t, n]) => `${n} ${t}`).join(", ")} of ${cell.sweeps.length} series are not current clamp: listed, not drawn or measured`);
  let gaps = 0;
  let sweeps = 0;
  for (const s of cell.sweeps) {
    if (!isCurrentClamp(s.meta.response) || !s.response) continue;
    let g = 0;
    for (const v of s.response) if (!Number.isFinite(v)) g++;
    if (g) (gaps += g), sweeps++;
  }
  if (gaps) out.push(`${sweeps} current-clamp sweeps hold ${gaps} samples that are NaN or infinite (not recorded): drawn as gaps; a measure whose window reaches them is empty`);
  return out;
}

/** The default check limits, used at import before a person has chosen settings. */
export const DEFAULT_CHECK: ApQcSettings["check"] = { ...common.check };

/** Checks that need no settings and no analysis, run as records are opened: voltages beyond the limit anywhere,
 *  a level before the step outside the baseline range, and that level against an RMP in the file's comments. The
 *  level is the median of each sweep's first 20 ms (before the step in every protocol met so far). A record whose
 *  units contradict themselves is checked only once a person has said how to read it. */
export function importChecks(cell: CcCell, reading: Reading | null, check: ApQcSettings["check"] = DEFAULT_CHECK): string[] {
  const out: string[] = [];
  const unit = [...new Set(cell.sweeps.flatMap((s) => s.meta.flags))];
  for (const f of unit) out.push(`the file contradicts itself: ${f}`);
  for (const n of cell.manifest.notes ?? []) out.push(`the file: ${n}`);
  const cc = cell.sweeps.filter((s) => isCurrentClamp(s.meta.response));
  if (!cc.length) out.push("no current-clamp sweep: nothing here can be measured");
  else if (!cc.some((s) => s.stimulus)) out.push("no current-clamp sweep has a stimulus: no step can be found, so nothing can be measured");
  if (reading === null) return out;
  const gain = "check the voltage gain or unit";
  let worst = 0;
  let top = -Infinity;
  const levels: number[] = [];
  cell.sweeps.forEach((_, i) => {
    const w = sweepWaves(cell, i, reading);
    if (!w) return;
    for (const v of w.v.y) {
      if (Math.abs(v) > worst) worst = Math.abs(v);
      if (v > top) top = v;
    }
    const head = Array.from(w.v.y.subarray(0, Math.max(1, Math.round(0.02 * w.rate)))).filter(Number.isFinite).sort((a, b) => a - b);
    if (head.length) levels.push(head[Math.floor(head.length / 2)] * 1e3);
  });
  if (worst * 1e3 > check.absMax_mV) out.push(`the voltage reaches ${(worst * 1e3).toFixed(0)} mV, beyond ±${check.absMax_mV} mV: ${gain}`);
  else if (top * 1e3 > check.peakMax_mV) out.push(`the voltage peaks at ${(top * 1e3).toFixed(1)} mV, above +${check.peakMax_mV} mV: ${gain}`);
  if (levels.length) {
    const lv = levels.slice().sort((a, b) => a - b)[Math.floor(levels.length / 2)];
    if (lv < check.baseMin_mV || lv > check.baseMax_mV) out.push(`the level before the step is ${lv.toFixed(1)} mV, outside ${check.baseMin_mV} to ${check.baseMax_mV} mV: ${gain}`);
    const rmp = rmpFromComments(cell.sweeps.flatMap((x) => commentsOf(x.meta.response)));
    if (rmp !== null && Math.abs(lv - rmp) > check.rmpTol_mV) out.push(`the file's comment gives RMP ${rmp} mV, the level before the step is ${lv.toFixed(1)} mV: ${gain} (or a holding current)`);
  }
  return out;
}


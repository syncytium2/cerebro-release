// One AP at a time: any AP of any sweep, measured by the threshold code in apQc.ts (apAt), for a person who looks at
// each AP, picks the threshold method that suits it, sets its parameters by eye and reads the threshold off
// (docs/adr/2026-11-14-7770-ap-thresholds-are-read-one-ap-at-a-time-in-an-inspector-that.md). Nothing here finds a threshold itself: every number comes from apAt, so the 2nd-derivative
// method stays the one checked against Igor.
//
// What this adds:
// - the APs of a sweep with no step (spontaneous firing): the whole sweep stands in for the step, and says so;
// - where the backward threshold search may reach, as a setting the person sees (Igor: the step onset, for every AP);
// - whether each AP's window is kept clear of its neighbours (Igor does not);
// - a flag on a peak above a limit the person sets (+60 mV unless changed);
// - the statement of one AP's threshold, with everything needed to cite it, and a running list of them as CSV.

import {
  METHOD_LABEL, apAt, apsInStep, derivatives, stepOf, sweepWaves,
  type ApQcSettings, type ApResult, type Derivatives, type Method, type Reading, type Step,
} from "./apQc.ts";
import { toCsv, toTsv } from "./apQcTable.ts";
import type { CcCell } from "./ccSweeps.ts";
import { findLevels, waveStats, type Wave } from "./igorOps.ts";
import { ruleText, sweepSpikes, type RheobaseRule, type SpikeClass } from "./spikeClass.ts";
import { currentAt } from "./bridge.ts";

/** Where the backward search for threshold stops. */
export type SearchFrom = "step onset" | "previous AP" | "fixed";
export const SEARCH_FROM: SearchFrom[] = ["step onset", "previous AP", "fixed"];
export const SEARCH_LABEL: Record<SearchFrom, string> = {
  "step onset": "the step onset (Igor, for every AP)",
  "previous AP": "the trough after the previous AP (the step onset for the first)",
  fixed: "a fixed time before the dV/dt peak",
};

export interface InspectSettings {
  /** The threshold settings, as on the page (preset, cutoffs, box2way, AP level, windows). */
  ap: ApQcSettings;
  /** The method whose threshold is copied and listed. */
  method: Method;
  search: SearchFrom;
  /** For search "fixed": this long before the dV/dt peak, ms. */
  searchFixed_ms: number;
  /** Keep each AP's peak window between the troughs that separate it from its neighbours. */
  clip: boolean;
  /** A peak above this is flagged, mV. */
  peakFlag_mV: number;
  /** The view about each AP: before its earliest threshold and after its peak, ms. */
  viewBefore_ms: number;
  viewAfter_ms: number;
  /** Which sweeps may set rheobase, where R goes (spikeClass.ts RheobaseRule). */
  rheobase: RheobaseRule;
}

export function inspectSettings(ap: ApQcSettings): InspectSettings {
  return {
    ap: structuredClone(ap),
    method: ap.reference,
    search: "step onset",
    searchFixed_ms: 5,
    clip: true,
    peakFlag_mV: 60,
    viewBefore_ms: 3,
    viewAfter_ms: 6,
    // square steps only, an AP within the first 500 ms of a step at least that long: on the page, and in every row
    rheobase: { squareOnly: true, window_ms: 500 },
  };
}

/** A sweep, read for inspection: its voltage, derivatives, the step (or the whole sweep when it has none) and the
 *  rising crossings of the AP level within it. */
export interface InspectSweep {
  index: number;
  sweepNumber: number | null;
  v: Wave;
  rate: number;
  d: Derivatives;
  step: Step;
  /** False when the stimulus has no step, and the whole sweep was searched for APs. */
  stepFound: boolean;
  /** Rising crossings of the AP level anywhere in the sweep (before, during and after the step), s. */
  crossings: Float64Array;
  /** Each AP's class, by where its peak lies relative to the step (spikeClass.ts). */
  classes: SpikeClass[];
  /** Between each pair of neighbouring APs, the time of the lowest Vm from the earlier one's fall through the AP
   *  level to the later one's rise through it, s: troughs[k] lies between AP k and AP k + 1. */
  troughs: Float64Array;
}

/** The trough between each pair of neighbouring APs (see InspectSweep.troughs). */
export function troughsOf(v: Wave, crossings: Float64Array, level: number): Float64Array {
  const out = new Float64Array(Math.max(0, crossings.length - 1));
  const falls = findLevels(v, level, { edge: 2 });
  for (let k = 0; k + 1 < crossings.length; k++) {
    let from = crossings[k];
    for (const f of falls) if (f > crossings[k] && f < crossings[k + 1]) { from = f; break; }
    out[k] = waveStats(v, from, crossings[k + 1]).minLoc;
  }
  return out;
}

export function inspectSweep(cell: CcCell, i: number, reading: Reading, s: ApQcSettings, d?: Derivatives): InspectSweep | null {
  const w = sweepWaves(cell, i, reading);
  if (!w) return null;
  const found = w.stim ? stepOf(w.stim, w.rate, s.minStep_pA * 1e-12) : null;
  const end = w.v.x0 + (w.v.y.length - 1) * w.v.dx;
  const step = found ?? { on: w.v.x0, off: end, amp: 0, base: 0 };
  const sp = sweepSpikes(w.v, found, s.apLevel_mV * 1e-3, s.back_ms);
  const crossings = sp.crossings;
  return {
    index: i,
    sweepNumber: cell.sweeps[i].meta.response?.sweepNumber ?? null,
    v: w.v,
    rate: w.rate,
    d: d && d.dsmooth === s.dsmooth ? d : derivatives(w.v, s.dsmooth),
    step,
    stepFound: found !== null,
    crossings,
    classes: sp.classes,
    troughs: troughsOf(w.v, crossings, s.apLevel_mV * 1e-3),
  };
}

/** How many APs each sweep has during its step (or anywhere, with no step), at the AP level: for the sweep buttons. */
export function apCounts(cell: CcCell, reading: Reading, s: ApQcSettings): { aps: number; step_pA: number | null }[] {
  return cell.sweeps.map((_, i) => {
    const w = sweepWaves(cell, i, reading);
    if (!w) return { aps: 0, step_pA: null };
    const st = w.stim ? stepOf(w.stim, w.rate, s.minStep_pA * 1e-12) : null;
    const end = w.v.x0 + (w.v.y.length - 1) * w.v.dx;
    return { aps: apsInStep(w.v, st ?? { on: w.v.x0, off: end, amp: 0, base: 0 }, s.apLevel_mV * 1e-3).length, step_pA: st ? st.amp * 1e12 : null };
  });
}

export interface InspectedAp {
  /** 0-based within the sweep. */
  k: number;
  cls: SpikeClass;
  /** The stimulus current at the threshold time of the method read, and at the peak, A, relative to the current
   *  before the step: the step size within the step, zero outside it (bridge.ts currentAt). */
  iThr: number;
  iPeak: number;
  ap: ApResult;
  /** The time the backward search stopped at, and the window's clip, s. */
  searchFrom: number;
  clip: [number, number] | null;
  /** Flags: values no cell should have, and where the method's threshold came from. */
  flags: string[];
}

export function inspectAp(sw: InspectSweep, k: number, s: InspectSettings): InspectedAp | null {
  const c = sw.crossings;
  if (k < 0 || k >= c.length) return null;
  const end = sw.v.x0 + (sw.v.y.length - 1) * sw.v.dx;
  const before = k > 0 ? sw.troughs[k - 1] : null;
  const clip: [number, number] | null = s.clip ? [before ?? sw.v.x0, k + 1 < c.length ? sw.troughs[k] : end] : null;
  // the reference is the chosen method, so amplitude and half-width are measured from the threshold being read
  const settings: ApQcSettings = { ...s.ap, reference: s.method, methods: { ...s.ap.methods, [s.method]: true } };
  // An AP outside the step is measured within the stretch it lies in: an AP after the step from the step's end (so
  // the search and the onset guard start at the offset edge), an AP before it from the sweep's start to the onset.
  const cls = sw.classes[k] ?? "evoked";
  const step: Step = !sw.stepFound ? sw.step
    : cls === "after step" ? { on: sw.step.off, off: end, amp: 0, base: sw.step.base }
    : cls === "before step" ? { on: sw.v.x0, off: sw.step.on, amp: 0, base: sw.step.base }
    : sw.step;
  let searchFrom = step.on;
  if (s.search === "previous AP" && before !== null) searchFrom = Math.max(searchFrom, before);
  const first = apAt(sw.v, step, settings, c, k, { d: sw.d, clip: clip ?? undefined, searchFrom });
  if (!first) return null;
  let ap = first;
  if (s.search === "fixed") {
    searchFrom = Math.max(sw.v.x0, first.dpeakTime - s.searchFixed_ms * 1e-3);
    ap = apAt(sw.v, step, settings, c, k, { d: sw.d, clip: clip ?? undefined, searchFrom }) ?? first;
  }
  const flags: string[] = [];
  if (ap.peak_mV > s.peakFlag_mV) flags.push(`peak ${ap.peak_mV.toFixed(1)} mV is above +${s.peakFlag_mV} mV: check the voltage gain or unit`);
  const thr = ap.thresholds.find((t) => t.method === s.method);
  if (thr?.note) flags.push(`${METHOD_LABEL[s.method]}: ${thr.note}`);
  if (thr && thr.v_mV !== null && thr.v_mV > s.ap.check.thrMax_mV) flags.push(`threshold ${thr.v_mV.toFixed(1)} mV is above ${s.ap.check.thrMax_mV} mV`);
  if (!sw.stepFound) flags.push("no step in the stimulus: the whole sweep was searched, from its start");
  const realStep = sw.stepFound ? sw.step : null;
  return { k, cls, iThr: currentAt(realStep, thr?.t ?? null), iPeak: currentAt(realStep, ap.peakTime), ap, searchFrom, clip, flags };
}

/** The settings each method's threshold depends on, in words, with units. */
export function methodParams(s: InspectSettings, rate: number): [string, string][] {
  const a = s.ap;
  const m = s.method;
  const out: [string, string][] = [];
  if (m === "d1") out.push(["cutoff", `${a.d1Cutoff_Vps} V/s`]);
  if (m === "d2") out.push(["cutoff", `${a.d2Cutoff_Vps2} V/s²`]);
  if (m === "frac") out.push(["fraction of peak dV/dt", String(a.fraction)]);
  if (m === "d2max" || m === "d3max") out.push(["window before the dV/dt peak", `${a.maxWindow_ms} ms`]);
  out.push(["box2way smoothing", `${a.dsmooth} samples (${((a.dsmooth / rate) * 1e3).toPrecision(3)} ms at ${rate} Hz), after each derivative`]);
  out.push(["search back to", s.search === "fixed" ? `${s.searchFixed_ms} ms before the dV/dt peak` : SEARCH_LABEL[s.search]]);
  out.push(["peak window", `${a.front_ms} ms before to ${a.back_ms} ms after the AP-level crossing${s.clip ? ", clipped at the troughs between it and its neighbours" : " (Igor's, not clipped)"}`]);
  out.push(["AP level", `${a.apLevel_mV} mV, rising`]);
  out.push(["onset guard", `${a.onsetGuard_ms} ms`]);
  return out;
}

/** How far this AP's threshold has been checked against Igor (docs/parity.md). */
export function apIgorStatus(s: InspectSettings, k: number): string {
  if (s.method === "d2") {
    const igorWay = s.search === "step onset" && s.ap.d2Cutoff_Vps2 === 10000 && s.ap.dsmooth === 7 && s.ap.apLevel_mV === 0 && s.ap.front_ms === 10 && s.ap.back_ms === 20;
    if (k === 0 && igorWay)
      return `Igor's APpropV2_2, 2nd derivative: matches Igor on the first AP of 368 sweeps at these settings${s.clip ? " (clipping at the next AP differs from Igor only when it falls within 20 ms)" : ""}`;
    return "Igor's APpropV2_2, 2nd derivative: checked against Igor only on first APs at 10,000 V/s², box2way 7, searched back to the step onset";
  }
  if (s.method === "d1") return "Igor's APpropV2_2, 1st derivative: Igor's code path, not yet checked against Igor output";
  return "not a method in the lab's Igor code";
}

export interface ApRecord {
  /** [field, value] in the order they are written. */
  fields: [string, string][];
}

const num = (x: number | null | undefined, d: number) => (x === null || x === undefined || !Number.isFinite(x) ? "" : x.toFixed(d));

/** Everything needed to state one AP's threshold in a write-up. */
export function apRecord(
  cell: CcCell,
  sw: InspectSweep,
  a: InspectedAp,
  s: InspectSettings,
  reading: Reading,
  version: string,
  commit: string | null,
  when: string,
  /** Whether this sweep is the rheobase sweep under s.rheobase, and whether its step is square; unknown if left out. */
  extra: { rheobase?: boolean; square?: boolean | null } = {},
): ApRecord {
  const meta = cell.sweeps[sw.index].meta;
  const r = meta.response;
  const st = meta.stimulus;
  const thr = a.ap.thresholds.find((t) => t.method === s.method) ?? null;
  const others = a.ap.thresholds.filter((t) => t.method !== s.method);
  const f: [string, string][] = [
    ["threshold_mV", num(thr?.v_mV, 3)],
    ["threshold_time_s", num(thr?.t, 6)],
    ["method", s.method],
    ["method_name", METHOD_LABEL[s.method]],
    ...methodParams(s, sw.rate).map(([k, v]): [string, string] => [`param: ${k}`, v]),
    ["file", cell.manifest.source.file],
    ["file_sha256", cell.manifest.source.sha256],
    ["record", cell.manifest.name.replace(/_icephys$/, "")],
    ["sweep", String(sw.index)],
    ["sweep_number", sw.sweepNumber === null ? "" : String(sw.sweepNumber)],
    ["series", r?.name ?? ""],
    ["ap_index", String(a.k + 1)],
    ["aps_in_sweep", String(sw.crossings.length)],
    ["spike_class", a.cls],
    ["peak_time_s", num(a.ap.peakTime, 6)],
    ["peak_mV", num(a.ap.peak_mV, 3)],
    ["dvdt_max_Vps", num(a.ap.maxDvdt_Vps, 2)],
    ["dvdt_max_time_s", num(a.ap.dpeakTime, 6)],
    ["amplitude_from_threshold_mV", num(a.ap.amplitude_mV, 3)],
    ["half_width_ms", num(a.ap.halfWidth_ms, 4)],
    ["step_pA", sw.stepFound ? num(sw.step.amp * 1e12, 1) : "no step"],
    ["step_onset_s", sw.stepFound ? num(sw.step.on, 6) : ""],
    ["step_end_s", sw.stepFound ? num(sw.step.off, 6) : ""],
    ["step_shape", !sw.stepFound || extra.square == null ? "" : extra.square ? "square" : "not square (a ramp, or another changing current): step_pA is its mean"],
    ["rheobase_sweep", extra.rheobase === undefined ? "" : extra.rheobase ? "yes" : "no"],
    ["rheobase_rule", ruleText(s.rheobase)],
    ["current_at_threshold_pA", thr?.t == null ? "" : num(a.iThr * 1e12, 1)],
    ["current_at_peak_pA", num(a.iPeak * 1e12, 1)],
    ["search_from_s", num(a.searchFrom, 6)],
    ["search_note", a.cls === "after step" ? "an AP after the step: searched back no further than the step's end, the onset guard counted from it" : a.cls === "before step" ? "an AP before the step: searched from the sweep's start" : ""],
    ["sampling_rate_Hz", String(sw.rate)],
    ["reading", reading === "file" ? "the file's own units and conversion" : "stored numbers taken as mV and pA (the file contradicts itself)"],
    ["response_unit_as_stored", r ? `${r.unit}, conversion ${r.conversion}, offset ${r.offset}, ${r.dtype}` : ""],
    ["stimulus_unit_as_stored", st ? `${st.unit}, conversion ${st.conversion}, offset ${st.offset}, ${st.dtype}` : "no stimulus"],
    ["other_methods", others.map((t) => `${t.method} ${t.v_mV === null ? "none" : `${t.v_mV.toFixed(3)} mV`}`).join("; ")],
    ["flags", a.flags.join("; ")],
    ["against_igor", apIgorStatus(s, a.k)],
    ["preset", s.ap.preset || "(edited)"],
    ["cerebro", version],
    ["cerebro_commit", commit ?? ""],
    ["read_at", when],
  ];
  return { fields: f };
}

/** One AP as text: "field<TAB>value" lines, which paste as two columns. */
export function recordText(r: ApRecord): string {
  return toTsv(r.fields.map(([k, v]) => [k, v])) + "\n";
}

/** The list of APs examined, one row each, with the fields of the first as the header. */
export function listGrid(rs: ApRecord[]): string[][] {
  if (!rs.length) return [];
  const head = [...new Set(rs.flatMap((r) => r.fields.map(([k]) => k)))];
  return [head, ...rs.map((r) => { const m = new Map(r.fields); return head.map((h) => m.get(h) ?? ""); })];
}

export function listCsv(rs: ApRecord[], notes: string[]): string {
  return toCsv(listGrid(rs), notes);
}

export function listTsv(rs: ApRecord[]): string {
  return toTsv(listGrid(rs));
}

/** The key that says two records are the same AP read by the same method (a second reading replaces the first). */
export function recordKey(r: ApRecord): string {
  const m = new Map(r.fields);
  return [m.get("file"), m.get("record"), m.get("sweep"), m.get("ap_index"), m.get("method")].join("|");
}

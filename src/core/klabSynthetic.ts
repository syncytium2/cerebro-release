// A made-up imaging recording in the lab file's format (klab.ts), built from a cerebro spike file: calcium that
// follows the file's own events, so the join page's calcium view can be tried and checked without the lab's data.
// The numbers mean nothing. Each event adds a step that decays over 2 s to the first ROI; the other ROIs are noise.
// One span is blanked, one is onset-only, one ROI is recorded as dropped, and there are two regions, so every mark
// the view draws is in it. scripts/klab-synthetic.ts writes one to a file.

import { sha256 } from "./sha256.ts";
import { KLAB_FORMAT, KLAB_VERSION } from "./klab.ts";

export interface SyntheticKlabInput {
  cell: string;
  revision: number;
  sha256: string;
  times: ArrayLike<number>;
  /** null in a file made from an Igor experiment that did not say; the last event is used then. */
  duration_s: number | null;
  gaps: readonly { start_s: number; end_s: number }[];
  timeZero: { series: number | null; imaging?: readonly { recording: string; triggeredSeries: number; offset_s: number }[] };
  review?: { reviewed: boolean | null };
}

function b64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

function arrayObject(values: Float32Array | Float64Array, shape: number[]): Record<string, unknown> {
  const bytes = new Uint8Array(values.buffer, values.byteOffset, values.byteLength);
  const h = sha256();
  h.update(bytes);
  return { dtype: values instanceof Float32Array ? "float32" : "float64", shape, ...(shape.length === 2 ? { order: "column-major" } : {}), b64: b64(bytes), sha256: h.hex() };
}

/** The file as an object, ready for JSON.stringify. `slice` names the imaging recording; it is paired as the spike file says, or with t = 0. */
export function syntheticKlab(file: SyntheticKlabInput, slice: string): Record<string, unknown> {
  const paired = file.timeZero.imaging?.find((i) => i.recording === slice);
  const offset = paired?.offset_s ?? 0;
  const triggered = paired?.triggeredSeries ?? file.timeZero.series ?? 1;
  const dt = 0.1;
  const length = Math.max(10, (file.duration_s ?? (file.times.length ? file.times[file.times.length - 1] + 10 : 10)) - offset);
  const n = Math.ceil(length / dt);
  const time = new Float64Array(n);
  for (let i = 0; i < n; i++) time[i] = 0.0108 + i * dt;
  const labels = ["roi1", "roi2", "roi5"];
  const dff = new Float32Array(n * labels.length);
  // the same noise every time, so two files made from one spike file are the same bytes
  let seed = 12345;
  const noise = () => {
    seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
    return (seed / 0x7fffffff - 0.5) * 0.01;
  };
  for (let i = 0; i < dff.length; i++) dff[i] = noise();
  for (let s = 0; s < file.times.length; s++) {
    const t = file.times[s] - offset;
    for (let i = Math.max(0, Math.ceil((t - time[0]) / dt)); i < n && time[i] - t < 12; i++) dff[i] += 0.05 * Math.exp(-(time[i] - t) / 2);
  }
  const end = time[n - 1];
  const frame = (t: number) => Math.min(n, Math.max(1, Math.round((t - time[0]) / dt) + 1));
  const blank = { start_s: 0.3 * end, end_s: 0.3 * end + Math.min(20, 0.02 * end) };
  const onset = { start_s: 0.6 * end, end_s: 0.6 * end + Math.min(20, 0.02 * end) };
  const f1 = frame(blank.start_s);
  const f2 = frame(blank.end_s);
  for (let k = 0; k < labels.length; k++) for (let i = f1 - 1; i < f2; i++) dff[k * n + i] = NaN;
  const spikeTimes = Float64Array.from(file.times as ArrayLike<number>, (t) => t - offset);
  return {
    format: KLAB_FORMAT, version: KLAB_VERSION, slice_id: slice, cohort: "synthetic: made by cerebro from a spike file, not a recording",
    dt_nominal_s: dt, n_frames: n, n_roi: labels.length,
    time: arrayObject(time, [n]),
    rois: labels.map((label) => ({ label })),
    target_roi: 1,
    traces: { dff_production: arrayObject(dff, [n, labels.length]) },
    production: { f0: { t1_s: 0, t2_s: null, t4_s: 0 }, pensub_k: 0, f0_bridge: "a8d8" },
    spikes: {
      units: "s", clock: "imaging", times: arrayObject(spikeTimes, [spikeTimes.length]), n: spikeTimes.length,
      gaps: file.gaps.map((g) => ({ start_s: g.start_s - offset, end_s: g.end_s - offset })),
      source: { cell: file.cell, revision: file.revision, file: `${file.cell}.r${file.revision}.spikes.json`, sha256: file.sha256, reviewed: file.review?.reviewed ?? null, offset_s: offset, triggered_series: triggered },
    },
    regions: [{ name: "baseline", start_s: 0, end_s: 0.5 * end }, { name: "treatment", start_s: 0.5 * end, end_s: end }],
    cleaning: [
      { method: "blank", rois: "ALL", reason: "synthetic", rule: "", called_by: "", ...blank, first_frame: f1, last_frame: f2 },
      { method: "onset-only", rois: ["roi1"], reason: "synthetic", rule: "", called_by: "", ...onset, first_frame: frame(onset.start_s), last_frame: frame(onset.end_s) },
      { method: "roi-dropped", rois: ["roi3", "roi4"], reason: "synthetic", rule: "", called_by: "", start_s: null, end_s: null, first_frame: null, last_frame: null },
    ],
    provenance: { tool: "cerebro klabSynthetic", commit: null, created: null, export_run: "synthetic", dff_production: "made up: events convolved with a 2 s decay, plus noise" },
  };
}

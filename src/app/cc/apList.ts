// The list of APs examined in the inspector, as text a person pastes into a write-up, and as rows kept across reloads
// (docs/adr/2026-11-14-7770-ap-thresholds-are-read-one-ap-at-a-time-in-an-inspector-that.md, ADR e12c).
//
// Rows are the inspector's ApRecord (apInspect.ts): [field, value] pairs. Here they are
// - keyed by the file's SHA-256, so a row belongs to the bytes it was read from and not to a file name;
// - turned into one sentence, a Markdown table, and a derivation block that states each method's definition and
//   parameters, the sampling rate and the units as stored, for a ground-truth "notes" field;
// - parsed back from the CSV the page writes, so a saved or autosaved list can be loaded again.
//
// No threshold is found here: every number is a field the inspector copied from apQc.ts.

import type { ApRecord } from "../../core/apInspect.ts";
import { toCsv, toTsv } from "../../core/apQcTable.ts";

export const get = (r: ApRecord, k: string): string => r.fields.find(([f]) => f === k)?.[1] ?? "";

/** The SHA-256 of the file a row was read from: the source's, or (an export that does not carry it) the samples
 *  file's that the page opened. */
export const shaOf = (r: ApRecord): string => get(r, "file_sha256") || get(r, "opened_sha256");
export const fileId = (r: ApRecord): string => get(r, "file_sha256") || get(r, "opened_sha256") || `name:${get(r, "file")}`;

/** Same bytes, same record, same sweep, same AP, same method: a second reading replaces the first. The record is in
 *  the key because one file can hold several (a PatchMaster bundle gives one per current-clamp series, hekaSweeps.ts),
 *  each numbering its sweeps from 0; every row has carried it from the first. */
export const rowKey = (r: ApRecord): string => [fileId(r), get(r, "record"), get(r, "sweep"), get(r, "ap_index"), get(r, "method")].join("|");

/** The same AP, by any method. */
export const apKeyOf = (r: ApRecord): string => [fileId(r), get(r, "record"), get(r, "sweep"), get(r, "ap_index")].join("|");

/** Add a row, or replace the row of the same AP and method in place. */
export function upsert(list: ApRecord[], r: ApRecord): ApRecord[] {
  const k = rowKey(r);
  const i = list.findIndex((x) => rowKey(x) === k);
  return i >= 0 ? list.map((x, j) => (j === i ? r : x)) : [...list, r];
}

/** Two lists as one: a row in both is kept in its later reading (read_at). */
export function merge(a: ApRecord[], b: ApRecord[]): ApRecord[] {
  let out = a.slice();
  for (const r of b) {
    const k = rowKey(r);
    const i = out.findIndex((x) => rowKey(x) === k);
    if (i < 0) out.push(r);
    else if (get(r, "read_at") > get(out[i], "read_at")) out = out.map((x, j) => (j === i ? r : x));
  }
  return out;
}

/** Fields added to a record after the fields of apInspect.ts's own, after its last "param:" field. */
export function withFields(r: ApRecord, extra: [string, string][]): ApRecord {
  const f = r.fields.filter(([k]) => !extra.some(([e]) => e === k));
  let at = -1;
  f.forEach(([k], i) => k.startsWith("param: ") && (at = i));
  if (at < 0) at = f.length - 1;
  return { fields: [...f.slice(0, at + 1), ...extra, ...f.slice(at + 1)] };
}

const MINUS = "\u2212";
const signed = (x: string) => x.replace(/^-/, MINUS);
const fmt = (x: string, d: number) => (x === "" || !Number.isFinite(Number(x)) ? "" : signed(Number(x).toFixed(d)));
const short = (sha: string) => (sha ? sha.slice(0, 12) : "");

/** One AP as a sentence: "Threshold −38.20 mV by the 2nd derivative cutoff (…), at 0.532110 s, AP 1 of 3 …". */
export function sentence(r: ApRecord): string {
  const params = r.fields.filter(([k]) => k.startsWith("param: ")).map(([k, v]) => `${k.slice(7)} ${v}`);
  const thr = get(r, "threshold_mV");
  const step = get(r, "step_pA");
  const spread = get(r, "methods_spread_mV");
  const cls = get(r, "spike_class");
  const tc = get(r, "threshold_corrected_mV");
  const pc = get(r, "peak_corrected_mV");
  const rs = get(r, "rs_MOhm");
  const parts = [
    thr === "" ? `No threshold by ${get(r, "method_name")}` : `Threshold ${fmt(thr, 2)} mV by ${get(r, "method_name")} (${params.join("; ")})`,
    thr === "" ? "" : `, at t = ${get(r, "threshold_time_s")} s`,
    tc !== "" ? `; ${fmt(tc, 2)} mV with I·Rs removed (I ${fmt(get(r, "current_at_threshold_pA"), 0)} pA at that time, Rs ${fmt(rs, 1)} MΩ: ${get(r, "rs_source")})` : "",
    `, ${cls ? `${cls} ` : ""}AP ${get(r, "ap_index")} of ${get(r, "aps_in_sweep")} in sweep_number ${get(r, "sweep_number") || "(none)"} (sweep index ${get(r, "sweep")}${get(r, "series") ? `, series ${get(r, "series")}` : ""}`,
    step && step !== "no step" ? `, ${fmt(step, 0)} pA step` : step === "no step" ? ", no step in the stimulus" : "",
    `) of ${get(r, "file")} (SHA-256 ${short(shaOf(r))}…)`,
    `, sampled at ${get(r, "sampling_rate_Hz")} Hz, Vm stored as ${get(r, "response_unit_as_stored")}`,
    `; peak ${fmt(get(r, "peak_mV"), 1)} mV at ${get(r, "peak_time_s")} s${pc !== "" ? ` (${fmt(pc, 1)} mV with I·Rs removed)` : ""}`,
    spread !== "" ? `; methods spread ${fmt(spread, 1)} mV (${get(r, "methods_compared")})` : "",
    get(r, "flags") ? `; flags: ${get(r, "flags")}` : "",
    `. ${get(r, "cerebro")}.`,
  ];
  return parts.join("");
}

const CONCISE: [string, string, (r: ApRecord) => string][] = [
  ["file", "file", (r) => get(r, "file")],
  ["sha256", "SHA-256 (first 12)", (r) => short(shaOf(r))],
  ["sweep_number", "sweep", (r) => get(r, "sweep_number")],
  ["ap", "AP", (r) => `${get(r, "ap_index")}/${get(r, "aps_in_sweep")}`],
  ["step", "step pA", (r) => fmt(get(r, "step_pA"), 0) || get(r, "step_pA")],
  ["class", "class", (r) => get(r, "spike_class")],
  ["method", "method", (r) => get(r, "method")],
  ["thr", "threshold mV", (r) => fmt(get(r, "threshold_mV"), 2)],
  ["t", "at s", (r) => get(r, "threshold_time_s")],
  ["peak", "peak mV", (r) => fmt(get(r, "peak_mV"), 1)],
  ["i", "I at thr pA", (r) => fmt(get(r, "current_at_threshold_pA"), 0)],
  ["rs", "Rs MΩ", (r) => fmt(get(r, "rs_MOhm"), 1)],
  ["thrc", "thr − I·Rs mV", (r) => fmt(get(r, "threshold_corrected_mV"), 2)],
  ["peakc", "peak − I·Rs mV", (r) => fmt(get(r, "peak_corrected_mV"), 1)],
  ["spread", "spread mV", (r) => fmt(get(r, "methods_spread_mV"), 1)],
  ["rate", "Hz", (r) => get(r, "sampling_rate_Hz")],
  ["flags", "flags", (r) => get(r, "flags")],
];

/** The list as a Markdown table of the fields a reader needs, with the full provenance pointed to below it. */
export function markdown(rs: ApRecord[]): string {
  const esc = (x: string) => x.replace(/\|/g, "\\|").replace(/[\r\n]+/g, " ");
  const head = `| ${CONCISE.map((c) => c[1]).join(" | ")} |`;
  const rule = `|${CONCISE.map(() => "---").join("|")}|`;
  const body = rs.map((r) => `| ${CONCISE.map((c) => esc(c[2](r))).join(" | ")} |`);
  const vers = [...new Set(rs.map((r) => get(r, "cerebro")))].join("; ");
  return [head, rule, ...body, "", `${rs.length} APs read one at a time in the cerebro AP inspector (${vers}). Methods and parameters per row are in the CSV.`].join("\n") + "\n";
}

/** The concise columns, as rows: the table the page shows. */
export function concise(rs: ApRecord[]): { head: string[]; rows: string[][] } {
  return { head: CONCISE.map((c) => c[1]), rows: rs.map((r) => CONCISE.map((c) => c[2](r))) };
}

/** What each method is, in words; the parameters come from the rows (as they were used). */
export const METHOD_DEFINITION: Record<string, string> = {
  d1: "the time at which dV/dt, smoothed by box2way, crosses the cutoff, found searching backward in time from the peak of the unsmoothed dV/dt to the search start (APpropV2_2's default rule)",
  d2: "the time at which d2V/dt2 (the derivative of the unsmoothed dV/dt, smoothed by box2way) rises through the cutoff, found searching backward from the peak of the unsmoothed dV/dt to the search start (APpropV2_2 with use2ndDer=1)",
  frac: "the time at which dV/dt, smoothed by box2way, crosses the given fraction of the AP's peak unsmoothed dV/dt, found searching backward from that peak to the search start",
  d2max: "the time of the maximum of smoothed d2V/dt2 in the window from the dV/dt peak minus the window (not before the search start) to the dV/dt peak (Sekerli et al. 2004)",
  d3max: "the time of the maximum of smoothed d3V/dt3 in the window from the dV/dt peak minus the window (not before the search start) to the dV/dt peak (Henze & Buzsaki 2001)",
  ipfx: "the Allen Institute IPFX 2.1.2 rule (SpikeFeatureExtractor), ported in cerebro: dV/dt from the Bessel-filtered Vm (forward and backward); threshold is the last sample, searching back from each spike's upstroke (maximum dV/dt before its peak), where dV/dt is at or below the fraction of the mean upstroke of every spike in the step; thresholds fall on samples",
};

const COMMON = [
  "Derivatives: central differences (Igor Differentiate, approximate ends), each taken from the unsmoothed derivative below it; box2way smoothing is two boxcars run in opposite directions (Igor tonys_tools box2way), applied after each derivative.",
  "An AP is a rising crossing of the AP level during the stimulus step (the whole sweep when the stimulus has no step). The dV/dt peak is the maximum of the unsmoothed dV/dt in the peak window. The threshold voltage is Vm at the threshold time, linearly interpolated between samples (IPFX: the sample itself).",
  "Vm is read as the file stores it: the stored numbers times the conversion plus the offset, in the stored unit, unless a row's reading says otherwise. Nothing is filtered or corrected beyond what is stated.",
  "Spike class, by where the AP's peak lies relative to the current step found in the stimulus: evoked (during a positive step), after step (after the step's end: rebound), before step (spontaneous), during negative step, or no step (the stimulus has no step, or there is no stimulus). Rheobase is the smallest positive step with an evoked AP; rebound and spontaneous APs never count. An AP after the step is searched back no further than the step's end; one before it from the sweep's start.",
  "Bridge (series resistance) as the recording shows it: for each hyperpolarising sweep with no AP from 5 ms before its onset to 20 ms after its end, the jump at the onset is (mean Vm from 0.08 ms to before 0.2 ms after the stimulus edge − mean Vm over the 0.2 ms before it) / I, and at the end the same over −I, in MΩ. Rs is the cell's median onset jump unless a row says it was set by hand.",
  "With I·Rs removed: V − I(t)·Rs, where I(t) is the stimulus current at that time relative to the current before the step (the step size within the step, 0 outside it, so an AP outside the step is not changed). Applied to the threshold (at the threshold time) and to the peak (at the peak time). Shown only where Rs is known.",
];

/** One text block that states how every value in the list was derived: for a ground-truth "notes" field. */
export function derivation(rs: ApRecord[], tool: string, when: string): string {
  const out: string[] = [];
  out.push(`AP thresholds read one AP at a time in the cerebro AP inspector (current-clamp page), ${tool}. Written ${when}.`);
  out.push(`${rs.length} APs, from ${new Set(rs.map((r) => fileId(r))).size} files. Each threshold was chosen by eye: for each AP a person picked the method that suits it, adjusted its parameters while watching Vm, dV/dt and d2V/dt2, and recorded it.`);
  out.push("");
  out.push("Methods used");
  const groups = new Map<string, ApRecord[]>();
  for (const r of rs) {
    const sig = [get(r, "method"), ...r.fields.filter(([k]) => k.startsWith("param: ")).map(([k, v]) => `${k.slice(7)}: ${v}`)].join("\n");
    groups.set(sig, [...(groups.get(sig) ?? []), r]);
  }
  let n = 0;
  const label = new Map<string, string>();
  for (const [sig, g] of groups) {
    n++;
    const [m, ...ps] = sig.split("\n");
    const tag = `M${n}`;
    for (const r of g) label.set(rowKey(r), tag);
    out.push(`${tag}. ${get(g[0], "method_name")} (${m}), ${g.length} AP${g.length === 1 ? "" : "s"}: ${METHOD_DEFINITION[m] ?? "see cerebro's apQc.ts"}.`);
    for (const p of ps) out.push(`    ${p}`);
    const igor = [...new Set(g.map((r) => get(r, "against_igor")))];
    out.push(`    against Igor: ${igor.join("; ")}`);
  }
  out.push("");
  for (const c of COMMON) out.push(c);
  out.push("");
  out.push("Recordings");
  const files = new Map<string, ApRecord[]>();
  for (const r of rs) files.set(fileId(r), [...(files.get(fileId(r)) ?? []), r]);
  for (const [sha, g] of files) {
    const uniq = (k: string) => [...new Set(g.map((r) => get(r, k)))].filter(Boolean).join("; ");
    out.push(`- ${uniq("file")} (SHA-256 ${sha}): sampling rate ${uniq("sampling_rate_Hz")} Hz; Vm as stored: ${uniq("response_unit_as_stored")}; stimulus as stored: ${uniq("stimulus_unit_as_stored")}; read as: ${uniq("reading")}`);
  }
  out.push("");
  out.push("APs (time in s from the sweep's start; mV)");
  out.push(["file", "sweep_number", "sweep", "AP", "class", "step_pA", "method", "threshold_mV", "threshold_time_s", "peak_mV", "peak_time_s", "current_at_threshold_pA", "rs_MOhm", "rs_source", "threshold_corrected_mV", "peak_corrected_mV", "spread_mV", "flags"].join("\t"));
  for (const r of rs)
    out.push([get(r, "file"), get(r, "sweep_number"), get(r, "sweep"), `${get(r, "ap_index")}/${get(r, "aps_in_sweep")}`, get(r, "spike_class"), get(r, "step_pA"), label.get(rowKey(r)) ?? get(r, "method"),
      get(r, "threshold_mV"), get(r, "threshold_time_s"), get(r, "peak_mV"), get(r, "peak_time_s"), get(r, "current_at_threshold_pA"), get(r, "rs_MOhm"), get(r, "rs_source"),
      get(r, "threshold_corrected_mV"), get(r, "peak_corrected_mV"), get(r, "methods_spread_mV"), get(r, "flags")].join("\t"));
  return out.join("\n") + "\n";
}

/** The list as a grid: every field any row has, in the order first seen. */
export function grid(rs: ApRecord[]): string[][] {
  if (!rs.length) return [];
  const head = [...new Set(rs.flatMap((r) => r.fields.map(([k]) => k)))];
  return [head, ...rs.map((r) => { const m = new Map(r.fields); return head.map((h) => m.get(h) ?? ""); })];
}
export const tsv = (rs: ApRecord[]) => toTsv(grid(rs));
export const csv = (rs: ApRecord[], notes: string[]) => toCsv(grid(rs), notes);

/** Rows from the CSV the page writes (a `#` provenance block, a header of field names, a row per AP). */
export function parseCsv(text: string): ApRecord[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let q = false;
  const s = text.replace(/^\uFEFF/, "");
  let lineStart = true;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (lineStart && !q && c === "#") {
      while (i < s.length && s[i] !== "\n") i++;
      continue;
    }
    lineStart = false;
    if (q) {
      if (c === '"' && s[i + 1] === '"') (cell += '"'), i++;
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ",") (row.push(cell), (cell = ""));
    else if (c === "\r") continue;
    else if (c === "\n") {
      row.push(cell);
      rows.push(row);
      (row = []), (cell = ""), (lineStart = true);
    } else cell += c;
  }
  if (cell !== "" || row.length) (row.push(cell), rows.push(row));
  const [head, ...body] = rows.filter((r) => r.some((x) => x !== ""));
  if (!head || !head.includes("threshold_mV") || !head.includes("method")) throw new Error("not a list of APs from the cerebro inspector (no threshold_mV and method columns)");
  return body.map((r) => ({ fields: head.map((h, i): [string, string] => [h, r[i] ?? ""]) }));
}

// ---------------------------------------------------------------------------
// Kept in the browser across reloads and closed tabs (localStorage, per site), for every file read

const KEY = "cerebro.cc.apList.v2";
const OLD = "cerebro.cc.apList";

export function loadKept(): ApRecord[] {
  try {
    const now = JSON.parse(localStorage.getItem(KEY) ?? "[]") as ApRecord[];
    // the tab-only list of the first version: taken over once, then removed
    const old = JSON.parse(sessionStorage.getItem(OLD) ?? "[]") as ApRecord[];
    if (old.length) sessionStorage.removeItem(OLD);
    return merge(now, old);
  } catch {
    return [];
  }
}

/** False when the browser would not keep it (a private window, or full). */
export function saveKept(rs: ApRecord[]): boolean {
  try {
    localStorage.setItem(KEY, JSON.stringify(rs));
    return true;
  } catch {
    return false;
  }
}

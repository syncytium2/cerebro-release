// The results as two tables, one row per record: QC (passive properties from the QC sweep) and AP (the first AP of
// the rheobase sweep). Each column belongs to a group and has an id, so a person can show only what they need. The
// concise set is the default.
//
// Provenance goes with every export, whatever columns are shown: the settings, the reading of each file, the version
// that made it, and how far each measure has been checked against Igor (igorStatus). It is a caption in copied and
// printed tables, and `#` lines at the head of a CSV.

import { METHOD_LABEL, METHODS, type ApQcSettings, type CellResult, type Method } from "./apQc.ts";

export type TableKind = "qc" | "ap";

export interface Column {
  id: string;
  group: string;
  head: string;
  get: (r: CellResult) => string | number | null;
  digits?: number;
  /** In the concise set. */
  concise?: boolean;
  /** Always shown (the record). */
  locked?: boolean;
}

const thr = (r: CellResult, m: Method) => r.ap?.thresholds.find((t) => t.method === m) ?? null;

function cutoffText(s: ApQcSettings, m: Method): string {
  switch (m) {
    case "d1": return `${s.d1Cutoff_Vps} V/s`;
    case "d2": return `${s.d2Cutoff_Vps2} V/s²`;
    case "frac": return `${s.fraction} of peak`;
    case "ipfx": return `${s.ipfx.fraction} of mean upstroke, Bessel ${s.ipfx.filter_kHz ? `${s.ipfx.filter_kHz} kHz` : "none"}`;
    default: return `${s.maxWindow_ms} ms window`;
  }
}

/** How far the measures made with these settings have been checked against Igor's own output (docs/parity.md).
 *  - 2nd derivative: 368 APs in 25 of the lab's cells, all analysed in Igor by `ap2ndDer(10000,0.5,7)` (10,000 V/s²,
 *    box2way 7). Agreement to float rounding.
 *  - 1st derivative: 261 APs in 21 cells (the same cells' first analyses), all by the old macro `ap()` at 1 V/s with
 *    dV/dt unsmoothed (APpropV2_2 as at coding-project d117a88). Agreement to float rounding. The box2way-smoothed
 *    dV/dt that the current `ap2way` searches is checked on its own (the 368 APs' minThreshold), but no Igor run of
 *    `ap2way` has been found, so the two together are not. */
export function igorStatus(s: ApQcSettings): string {
  const ap =
    s.reference === "d2"
      ? s.d2Cutoff_Vps2 === 10000 && s.dsmooth === 7
        ? "AP measures match Igor's APpropV2_2 (2nd derivative, 10,000 V/s², box2way 7) on 368 APs in 25 lab cells"
        : "AP measures by Igor's method (2nd derivative), checked against Igor only at 10,000 V/s² with box2way 7"
      : s.reference === "d1"
        ? s.dsmooth <= 1
          ? s.d1Cutoff_Vps === 1
            ? "AP measures match Igor's APpropV2_2 (1st derivative, 1 V/s, dV/dt unsmoothed: the lab's ap() macro) on 261 APs in 21 lab cells"
            : "AP measures by Igor's method (1st derivative, dV/dt unsmoothed), checked against Igor only at 1 V/s"
          : "AP measures by Igor's method (1st derivative, smoothed dV/dt): checked against Igor unsmoothed (261 APs) and the smoothed dV/dt alone (368 APs), not together"
        : s.reference === "ipfx"
          ? "AP measures from IPFX's threshold (ported from IPFX 2.1.2 and checked against IPFX itself), not Igor's"
          : "AP measures from a threshold method that is not Igor's";
  // QC: no Igor output for a current-clamp Rin, τ, C or sag has been found (43 lab experiments searched; their
  // stored `_Rinput` and `_capa` are voltage clamp), and cerebro's definitions differ from Igor's CCcap and eventM.
  return `${ap}; QC measures (Rin, τ, C, sag) are cerebro's own definitions, not checked against Igor: no Igor output for them has been found`;
}

export function settingsText(s: ApQcSettings): string {
  const m = METHODS.filter((x) => s.methods[x]).join(",");
  return [
    `preset ${s.preset || "(edited)"}`,
    `AP level ${s.apLevel_mV} mV`,
    `box2way ${s.dsmooth} samples`,
    `d1 ${s.d1Cutoff_Vps} V/s`,
    `d2 ${s.d2Cutoff_Vps2} V/s²`,
    `frac ${s.fraction}`,
    `ipfx ${s.ipfx.fraction} of mean upstroke, Bessel ${s.ipfx.filter_kHz} kHz, spike ${s.ipfx.dvCutoff_Vps} V/s, height ${s.ipfx.minHeight_mV} mV, peak ${s.ipfx.minPeak_mV} mV, max interval ${s.ipfx.maxInterval_s * 1e3} ms`,
    `max window ${s.maxWindow_ms} ms`,
    `onset guard ${s.onsetGuard_ms} ms`,
    `reference ${s.reference}`,
    `methods ${m}`,
    `front ${s.front_ms} ms, back ${s.back_ms} ms, AHP ${s.ahpWindow_ms} ms`,
    `min step ${s.minStep_pA} pA`,
    `checks: baseline ${s.check.baseMin_mV} to ${s.check.baseMax_mV} mV, peak ≤ ${s.check.peakMax_mV} mV, amplitude ≤ ${s.check.ampMax_mV} mV, threshold ≤ ${s.check.thrMax_mV} mV, |V| ≤ ${s.check.absMax_mV} mV, RMP within ${s.check.rmpTol_mV} mV of a commented RMP`,
    `QC baseline ${s.qcBaseline_ms} ms, steady ${s.qcSteady_ms} ms, skip ${s.qcSkip_ms} ms, bridge limit ${s.bridgeLimit_MOhm} MΩ`,
  ].join("; ");
}

const ident: Column[] = [
  { id: "record", group: "Record", head: "Record", get: (r) => r.record, locked: true, concise: true },
  { id: "source", group: "Record", head: "Source file", get: (r) => r.source },
  { id: "reading", group: "Record", head: "Reading", get: (r) => r.reading },
  { id: "rate", group: "Record", head: "Rate (kHz)", get: (r) => (r.rate ? r.rate / 1000 : null), digits: 0 },
  { id: "protocol", group: "Record", head: "Protocol", get: (r) => r.protocol },
];

function provenance(version: string): Column[] {
  return [
    { id: "checks", group: "Checks", head: "Checks (plausibility)", get: (r) => (r.checks.length ? r.checks.join(" | ") : "ok"), concise: true },
    { id: "notes", group: "Notes and provenance", head: "Notes", get: (r) => r.notes.join(" | ") },
    { id: "settings", group: "Notes and provenance", head: "Settings", get: (r) => settingsText(r.settings) },
    { id: "version", group: "Notes and provenance", head: "Made by", get: () => version },
    { id: "igor", group: "Notes and provenance", head: "Checked against Igor", get: (r) => igorStatus(r.settings) },
  ];
}

export function qcColumns(s: ApQcSettings, version: string): Column[] {
  return [
    ...ident,
    { id: "qcSweep", group: "Sweep", head: "QC sweep", get: (r) => (r.qcIndex === null ? null : r.steps[r.qcIndex].sweepNumber), digits: 0 },
    { id: "qcChosen", group: "Sweep", head: "QC sweep chosen by", get: (r) => r.qcChosenBy },
    { id: "qcStep", group: "Sweep", head: "QC step (pA)", get: (r) => r.qcStep_pA, digits: 1 },
    { id: "holding", group: "Passive", head: "Holding current (pA)", get: (r) => r.qcHolding_pA, digits: 1, concise: true },
    { id: "base", group: "Passive", head: "Baseline Vm (mV)", get: (r) => r.qc?.base_mV ?? null, digits: 2, concise: true },
    { id: "steady", group: "Passive", head: "Steady-state Vm (mV)", get: (r) => r.qc?.steady_mV ?? null, digits: 2 },
    { id: "rin", group: "Passive", head: "Input resistance (MΩ)", get: (r) => r.qc?.rin_MOhm ?? null, digits: 1, concise: true },
    { id: "tau", group: "Passive", head: "Tau, charging (ms)", get: (r) => r.qc?.tau_ms ?? null, digits: 2, concise: true },
    { id: "tauOff", group: "Passive", head: "Tau, recovery after the step (ms)", get: (r) => r.qc?.tauOff_ms ?? null, digits: 2, concise: true },
    { id: "tauDiff", group: "Tau fit", head: "Tau recovery − tau charging (ms)", get: (r) => (r.qc?.tauOff_ms != null && r.qc?.tau_ms != null ? r.qc.tauOff_ms - r.qc.tau_ms : null), digits: 2 },
    { id: "fitR2Off", group: "Tau fit", head: "Tau fit R², recovery", get: (r) => r.qc?.fitOffR2 ?? null, digits: 4 },
    { id: "fitWin", group: "Tau fit", head: "Tau fit: single exponential, window from onset (ms)", get: (r) => (r.qc?.fit ? `${((r.qc.fit.from - r.qc.fit.on) * 1e3).toFixed(1)}–${((r.qc.fit.to - r.qc.fit.on) * 1e3).toFixed(1)}` : null) },
    { id: "fitR2", group: "Tau fit", head: "Tau fit R², charging", get: (r) => r.qc?.fitR2 ?? null, digits: 4 },
    { id: "cm", group: "Passive", head: "Capacitance, tau/R (pF)", get: (r) => r.qc?.cm_pF ?? null, digits: 1, concise: true },
    { id: "sag", group: "Passive", head: "Sag ratio", get: (r) => r.qc?.sagRatio ?? null, digits: 3 },
    { id: "rs", group: "Access", head: "Rs (MΩ), not measured: needs voltage clamp", get: () => null, concise: true },
    { id: "bridgeOn", group: "Bridge", head: "Unbalanced bridge at step onset (MΩ)", get: (r) => r.qc?.bridgeOn_MOhm ?? null, digits: 2 },
    { id: "bridgeOff", group: "Bridge", head: "Unbalanced bridge at step end (MΩ)", get: (r) => r.qc?.bridgeOff_MOhm ?? null, digits: 2 },
    { id: "bridgeFlag", group: "Bridge", head: `Bridge (> ${s.bridgeLimit_MOhm} MΩ flagged)`, get: (r) => (r.qc ? (r.qc.bridgeFlag ? "FLAG" : "ok") : null), concise: true },
    ...provenance(version),
  ];
}

export function apColumns(s: ApQcSettings, version: string): Column[] {
  const cols: Column[] = [
    ...ident,
    { id: "rheoSweep", group: "Sweep", head: "Rheobase sweep", get: (r) => (r.rheobaseIndex === null ? null : r.steps[r.rheobaseIndex].sweepNumber), digits: 0 },
    { id: "rheoChosen", group: "Sweep", head: "Rheobase sweep chosen by", get: (r) => r.rheobaseChosenBy },
    { id: "rheobase", group: "Sweep", head: "Rheobase (pA)", get: (r) => r.rheobase_pA, digits: 1, concise: true },
    { id: "holdingAp", group: "Sweep", head: "Holding current (pA)", get: (r) => r.holding_pA, digits: 1 },
    { id: "count", group: "Sweep", head: "APs in rheobase sweep", get: (r) => r.ap?.count ?? null, digits: 0 },
    { id: "thrRef", group: "Threshold", head: `Threshold, ${METHOD_LABEL[s.reference]} ${cutoffText(s, s.reference)} (mV)`, get: (r) => thr(r, r.settings.reference)?.v_mV ?? null, digits: 2, concise: true },
  ];
  for (const m of METHODS) {
    if (!s.methods[m]) continue;
    cols.push({ id: `thr_${m}`, group: "Threshold, each method", head: `Threshold: ${METHOD_LABEL[m]}, ${cutoffText(s, m)} (mV)`, get: (r) => thr(r, m)?.v_mV ?? null, digits: 2 });
    cols.push({ id: `thrT_${m}`, group: "Threshold time, each method", head: `Threshold time from step onset: ${METHOD_LABEL[m]} (ms)`, get: (r) => { const t = thr(r, m); return t?.t == null ? null : (t.t - r.steps[r.rheobaseIndex!].step!.on) * 1e3; }, digits: 3 });
  }
  cols.push(
    { id: "peak", group: "Shape", head: "AP peak (mV)", get: (r) => r.ap?.peak_mV ?? null, digits: 2 },
    { id: "amp", group: "Shape", head: "AP amplitude from threshold (mV)", get: (r) => r.ap?.amplitude_mV ?? null, digits: 2, concise: true },
    { id: "hw", group: "Shape", head: "AP half-width (ms)", get: (r) => r.ap?.halfWidth_ms ?? null, digits: 3, concise: true },
    { id: "maxdv", group: "Shape", head: "Max dV/dt (V/s)", get: (r) => r.ap?.maxDvdt_Vps ?? null, digits: 1, concise: true },
    { id: "mindv", group: "Shape", head: "Min dV/dt (V/s)", get: (r) => r.ap?.minDvdt_Vps ?? null, digits: 1 },
    { id: "ahp", group: "AHP", head: "AHP from threshold (mV)", get: (r) => r.ap?.ahp_mV ?? null, digits: 2, concise: true },
    { id: "ahpT", group: "AHP", head: "AHP time from peak (ms)", get: (r) => r.ap?.ahpTime_ms ?? null, digits: 2 },
    { id: "latency", group: "Timing", head: "Latency to threshold (ms)", get: (r) => r.ap?.latency_ms ?? null, digits: 2, concise: true },
    ...provenance(version),
  );
  return cols;
}

export const conciseIds = (cols: Column[]) => cols.filter((c) => c.concise || c.locked).map((c) => c.id);

export function cellText(c: Column, r: CellResult): string {
  const v = c.get(r);
  if (v === null || v === undefined || (typeof v === "number" && !Number.isFinite(v))) return "";
  if (typeof v === "number") return c.digits === undefined ? String(v) : v.toFixed(c.digits);
  return v;
}

export function grid(rows: CellResult[], cols: Column[]): string[][] {
  return [cols.map((c) => c.head), ...rows.map((r) => cols.map((c) => cellText(c, r)))];
}

/** What every export carries, whatever columns are shown. */
export function provenanceLines(rows: CellResult[], version: string, date: string): string[] {
  const s = rows[0]?.settings;
  const readings = [...new Set(rows.map((r) => r.reading))];
  const lines = [
    `Made by ${version}, ${date}.`,
    s ? `Against Igor: ${igorStatus(s)}.` : "",
    s ? `Settings: ${settingsText(s)}` : "",
    readings.some((x) => x !== "file") ? `Reading: ${rows.filter((r) => r.reading !== "file").map((r) => `${r.record} ${r.reading}`).join("; ")}; the rest by the file's own units.` : "Reading: every file by its own units.",
  ];
  const chosen = rows.filter((r) => r.rheobaseChosenBy === "person" || r.qcChosenBy === "person");
  if (chosen.length) lines.push(`Sweeps chosen by a person: ${chosen.map((r) => r.record).join(", ")}.`);
  return lines.filter(Boolean);
}

/** Tab-separated, for the clipboard: pastes as a table into Excel, Sheets, Word and Igor. */
export function toTsv(g: string[][]): string {
  return g.map((row) => row.map((x) => x.replace(/[\t\r\n]+/g, " ")).join("\t")).join("\n") + "\n";
}

/** CSV, with the provenance as `#` lines first (pandas: comment="#"). */
export function toCsv(g: string[][], comments: string[] = []): string {
  const q = (x: string) => (/[",\n\r]/.test(x) ? `"${x.replace(/"/g, '""')}"` : x);
  return "﻿" + comments.map((c) => `# ${c.replace(/[\r\n]+/g, " ")}\r\n`).join("") + g.map((row) => row.map(q).join(",")).join("\r\n") + "\r\n";
}

const esc = (x: string) => x.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** An HTML table with its provenance below: goes on the clipboard beside the text, so Word and Docs paste a table. */
export function toHtml(g: string[][], caption: string, notes: string[] = []): string {
  const [head, ...body] = g;
  return `<table border="1" cellspacing="0" cellpadding="3" style="border-collapse:collapse;font:10pt Arial"><caption style="text-align:left;font-weight:bold">${esc(caption)}</caption><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>${body.map((r) => `<tr>${r.map((x) => `<td>${esc(x)}</td>`).join("")}</tr>`).join("")}</tbody></table>${notes.map((n) => `<p style="font:8pt Arial">${esc(n)}</p>`).join("")}`;
}

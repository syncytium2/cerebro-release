// Current clamp: open a folder of recordings, look at them, and measure the first AP of each cell's rheobase sweep
// and passive QC from its smallest negative step, into a table that copies and exports.
//
// Nothing is measured until a person chooses settings and presses Analyse. A file that contradicts itself is not
// measured until a person says how to read it (ADR 0b3c). Every threshold names its method (ADR c89e). The table
// says what made it, and how far each measure has been checked against Igor (igorStatus, docs/parity.md).

import { AmpReview } from "./AmpReview.tsx";
import { ampOf } from "../../core/ampSettings.ts";
import { useEffect, useMemo, useState } from "react";
import { commentsOf, isCurrentClamp, protocolOf, readCcSweeps, type CcCell, type CcManifest } from "../../core/ccSweeps.ts";
import { cellFromNwb, type H5Node } from "../../core/nwbSweeps.ts";
import { blobSource } from "../../core/bytes.ts";
import { openHeka } from "../../core/heka.ts";
import { readStimTree } from "../../core/hekaStim.ts";
import { cellsFromHeka } from "../../core/hekaSweeps.ts";
import { sha256Source } from "../../core/sha256.ts";
import {
  METHOD_LABEL, METHODS, PRESETS, READINGS, analyseCell, box2way, importChecks, importNotes, inUnits, isReading, sweepWaves,
  type ApQcSettings, type CellResult, type Method, type Reading,
} from "../../core/apQc.ts";
import { differentiate } from "../../core/igorOps.ts";
import { apColumns, igorStatus, provenanceLines, qcColumns } from "../../core/apQcTable.ts";
import { TracePanel, type Curve, type Mark, type Trace } from "./TracePanel.tsx";
import { XYPanel, type XYCurve, type XYLine, type XYPoint } from "./XYPanel.tsx";
import { Fold } from "../Fold.tsx";
import { ResultsTable } from "./ResultsTable.tsx";
import { ApInspector, KEYS } from "./ApInspector.tsx";
import { canOpenFolder, folderFiles, pickFolder } from "./listFile.ts";
import type { DirHandle } from "../dataFolder.ts";
import { setOpenedSha } from "./identity.ts";
import { SiteBar } from "../SiteBar.tsx";
import { useAppVersion, versionLine, type AppVersion } from "../appVersion.ts";
import { fileProblem } from "../../core/fileProblem.ts";
import { SIMULATED_CC_NOTE, simulatedCcFiles } from "../simulatedData.ts";

// red is kept for the bridge warning, so no method draws in it
const METHOD_COLOR: Record<Method, string> = { d1: "--accent", d2: "--ok", frac: "--purple", d2max: "--flag", d3max: "--teal", ipfx: "--ink" };
/** One colour per record in the summary. */
const RECORD_COLORS = ["--accent", "--ok", "--purple", "--flag", "--teal", "--cell3", "--bad", "--ink"];
const recordColor = (i: number) => RECORD_COLORS[i % RECORD_COLORS.length];
const isBridge = (note: string) => note.startsWith("bridge");

type CellReading = Reading | "leave out" | null;

const flagged = (c: CcCell) => c.sweeps.some((s) => s.meta.flags.length > 0);
/** The first sweep that is drawn: a current-clamp one (DANDI 001893 begins with voltage-clamp sweeps). */
const firstCc = (c: CcCell) => Math.max(0, c.sweeps.findIndex((s) => isCurrentClamp(s.meta.response)));
const recordOf = (c: CcCell) => c.manifest.name.replace(/_icephys$/, "");
const notesMade = new WeakMap<CcCell, string[]>();
const notesOf = (c: CcCell) => notesMade.get(c) ?? (notesMade.set(c, importNotes(c)), notesMade.get(c)!);

async function sha256(buf: ArrayBuffer): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", buf);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function importFiles(list: File[], version: AppVersion, say: (s: string) => void): Promise<{ cells: CcCell[]; problems: string[] }> {
  const cells: CcCell[] = [];
  const problems: string[] = [];
  const byName = new Map(list.map((f) => [f.name, f]));
  const nwb = list.filter((f) => /\.nwb$/i.test(f.name));
  if (nwb.length) {
    say("Loading the NWB reader…");
    const h5wasm = (await import("h5wasm")).default;
    const Module = await h5wasm.ready;
    const tool = { name: "cerebro page, src/core/nwbSweeps.ts", ...version, line: versionLine(version) };
    for (const [i, f] of nwb.entries()) {
      say(`Reading ${f.name} (${i + 1} of ${nwb.length})…`);
      try {
        const buf = await f.arrayBuffer();
        const path = `/in_${i}.nwb`;
        Module.FS.writeFile(path, new Uint8Array(buf));
        const h = new h5wasm.File(path, "r");
        try {
          cells.push(cellFromNwb(h as unknown as H5Node, f.name, await sha256(buf), tool));
        } finally {
          h.close();
          Module.FS.unlink(path);
        }
      } catch (e) {
        problems.push(fileProblem(f.name, e));
      }
    }
  }
  const dat = list.filter((f) => /\.dat$/i.test(f.name));
  if (dat.length) {
    const tool = { name: "cerebro page, src/core/hekaSweeps.ts", ...version, line: versionLine(version) };
    for (const [i, f] of dat.entries()) {
      say(`Reading ${f.name} (${i + 1} of ${dat.length})…`);
      try {
        const src = blobSource(f);
        const heka = await openHeka(src);
        const got = await cellsFromHeka(heka, await readStimTree(heka), f.name, await sha256Source(src), tool);
        cells.push(...got.cells);
        if (!got.cells.length) problems.push(`${f.name}: no series recorded in current clamp${got.notes.length ? ` (${got.notes.join("; ").replace(`${f.name}: `, "")})` : ""}`);
      } catch (e) {
        problems.push(fileProblem(f.name, e));
      }
    }
  }
  for (const f of list.filter((f) => f.name.endsWith(".cc.json"))) {
    try {
      const m = JSON.parse(await f.text()) as CcManifest;
      const bin = byName.get(m.samples?.file);
      if (!bin) problems.push(`${f.name}: its samples file ${m.samples?.file} is not in the folder`);
      else {
        const buf = await bin.arrayBuffer();
        const c = readCcSweeps(m, buf);
        setOpenedSha(c, await sha256(buf));
        cells.push(c);
      }
    } catch (e) {
      problems.push(`${f.name}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  if (!cells.length && !problems.length) problems.push("no .dat, .nwb or .cc.json files in what was chosen");
  cells.sort((a, b) => a.manifest.name.localeCompare(b.manifest.name, undefined, { numeric: true }));
  say("");
  return { cells, problems };
}

function Num(p: { label: string; value: number; step?: number; onChange: (v: number) => void; title?: string }) {
  return (
    <label className="num" title={p.title}>
      {p.label}{" "}
      <input type="number" value={p.value} step={p.step ?? "any"} style={{ width: 72 }} onChange={(e) => { const v = Number(e.currentTarget.value); if (Number.isFinite(v)) p.onChange(v); }} />
    </label>
  );
}

export function CcPage() {
  const version = useAppVersion();
  const [cells, setCells] = useState<CcCell[]>([]);
  const [problems, setProblems] = useState<string[]>([]);
  const [busy, setBusy] = useState("");
  const [readings, setReadings] = useState<Record<string, CellReading>>({});
  // the amplifier's stored settings reviewed, per file (SHA-256), kept in this browser
  const [ampOk, setAmpOk] = useState<Record<string, boolean>>(() => {
    try { return JSON.parse(localStorage.getItem("cerebro-amp-reviewed") ?? "{}") as Record<string, boolean>; } catch { return {}; }
  });
  const ampKey = (c: CcCell) => c.manifest.source.sha256 || recordOf(c);
  const ampReviewed = (c: CcCell) => !!ampOk[ampKey(c)];
  const setAmpReviewed = (c: CcCell, v: boolean) => setAmpOk((x) => {
    const y = { ...x, [ampKey(c)]: v };
    try { localStorage.setItem("cerebro-amp-reviewed", JSON.stringify(y)); } catch { /* kept for this visit only */ }
    return y;
  });
  const [settings, setSettings] = useState<ApQcSettings | null>(null);
  const [results, setResults] = useState<Record<string, CellResult>>({});
  const [analysedWith, setAnalysedWith] = useState<string>("");
  const [picks, setPicks] = useState<Record<string, { rheobase?: number | null; qc?: number | null }>>({});
  const [ci, setCi] = useState(0);
  const [si, setSi] = useState(0);
  const [all, setAll] = useState(true);
  const [viewOf, setViewOf] = useState<{ cell: string; t: [number, number] } | null>(null);
  const [yr, setYr] = useState<Record<string, [number, number] | null>>({});
  const [mode, setMode] = useState<"record" | "summary" | "inspect">("record");
  const [supView, setSupView] = useState<[number, number] | null>(null);
  const [sumQcView, setSumQcView] = useState<[number, number] | null>(null);
  const [sumApView, setSumApView] = useState<[number, number] | null>(null);
  const [sumDelta, setSumDelta] = useState(true);
  const [folder, setFolder] = useState<DirHandle | null>(null);

  const cell = cells[ci] as CcCell | undefined;
  const rec = cell ? recordOf(cell) : "";
  const reading: CellReading = cell ? (readings[rec] ?? (flagged(cell) ? null : "file")) : null;
  const result = results[rec];
  // shown in the record view only, and made once per record: it reads every sample (NaN padding)
  const cellNotes = useMemo(() => (cell && mode === "record" ? notesOf(cell) : []), [cell, mode]);
  // a y range zoomed on one record or reading would hide a larger peak on the next: each starts autoscaled
  useEffect(() => setYr({}), [ci, reading]);

  const tMax = useMemo(() => {
    let m = 0;
    for (const s of cell?.sweeps ?? []) if (s.meta.response?.rate && isCurrentClamp(s.meta.response)) m = Math.max(m, s.meta.response.n / s.meta.response.rate);
    return m || 1;
  }, [cell]);
  const view: [number, number] = viewOf && viewOf.cell === rec ? viewOf.t : [0, tMax];
  const setView = (a: number, b: number) => setViewOf({ cell: rec, t: [a, b] });

  // the switch for a person with no data to hand: model neurons in place of records (simulatedData.ts)
  const [simulated, setSimulated] = useState(false);
  const open = async (files: FileList | File[] | null, dir: DirHandle | null = null, made = false) => {
    if (!files || !files.length) return;
    setSimulated(made);
    const r = await importFiles(Array.from(files), version, setBusy);
    setFolder(dir);
    setCells(r.cells);
    setProblems(r.problems);
    setResults({});
    setPicks({});
    setReadings({});
    setCi(0);
    setSi(r.cells[0] ? firstCc(r.cells[0]) : 0);
  };

  const useSimulated = (on: boolean) => {
    if (on) {
      setBusy("Making the simulated cells…");
      // after the page has said it is working: the cells are simulated here, and take a moment
      setTimeout(() => void open(simulatedCcFiles(version), null, true).finally(() => setBusy("")), 30);
      return;
    }
    setSimulated(false); setFolder(null); setCells([]); setProblems([]); setResults({}); setPicks({}); setReadings({}); setCi(0); setSi(0);
  };

  const readingOf = (c: CcCell): CellReading => readings[recordOf(c)] ?? (flagged(c) ? null : "file");
  // flags raised as records are opened: the file's own contradictions, and voltages no cell should have
  const imported = useMemo(() => {
    const out: Record<string, string[]> = {};
    for (const c of cells) {
      const rd = readingOf(c);
      out[recordOf(c)] = importChecks(c, isReading(rd) ? rd : null, settings?.check);
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cells, readings, settings?.check]);
  const analyse = (only?: string, pickOverride?: typeof picks) => {
    if (!settings) return;
    const next = only ? { ...results } : {};
    const pk = pickOverride ?? picks;
    for (const c of cells) {
      const r = recordOf(c);
      if (only && r !== only) continue;
      const rd = readingOf(c);
      if (!isReading(rd)) continue;
      next[r] = analyseCell(c, settings, rd, pk[r] ?? {});
    }
    setResults(next);
    setAnalysedWith(JSON.stringify(settings));
  };
  const stale = Object.keys(results).length > 0 && settings !== null && JSON.stringify(settings) !== analysedWith;

  // keys: up and down for cells, left and right for sweeps
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (!cell || mode === "inspect" || tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
      if (e.key === "ArrowRight") setSi((i) => Math.min(cell.sweeps.length - 1, i + 1));
      else if (e.key === "ArrowLeft") setSi((i) => Math.max(0, i - 1));
      else if (e.key === "ArrowDown") { const n = Math.min(cells.length - 1, ci + 1); setCi(n); setSi(firstCc(cells[n])); }
      else if (e.key === "ArrowUp") { const n = Math.max(0, ci - 1); setCi(n); setSi(firstCc(cells[n])); }
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [cell, cells, ci, mode]);

  // what to draw: only in the record view (every sweep of a large record, converted, is too much to make for a view not shown)
  const shown = useMemo(() => {
    if (!cell || mode !== "record") return null;
    const rd = isReading(reading) ? reading : null;
    return cell.sweeps.map((s, i) => {
      const r = s.meta.response;
      const st = s.meta.stimulus;
      // only current clamp is drawn as a voltage, and only with a rate (a TTL or voltage-clamp current is not Vm)
      const drawn = isCurrentClamp(r) && !!r?.rate;
      const v = drawn && r && s.response ? (rd ? inUnits(r, s.response, rd, "V") : s.response) : null;
      const a = drawn && st && s.stimulus && st.rate ? (rd ? inUnits(st, s.stimulus, rd, "A") : s.stimulus) : null;
      return { i, v, a, rate: r?.rate ?? 1, srate: st?.rate ?? r?.rate ?? 1, scaled: rd !== null };
    });
  }, [cell, reading, mode]);

  const layer = (role: "v" | "a"): Trace[] => {
    if (!shown) return [];
    const out: Trace[] = [];
    for (const x of shown) {
      const y = x[role];
      if (!y || x.i === si || !all) continue;
      out.push({ y, rate: role === "v" ? x.rate : x.srate, scale: x.scaled ? (role === "v" ? 1e3 : 1e12) : 1, color: "--quiet", width: 1 });
    }
    const c = shown[si];
    const y = c?.[role];
    if (c && y) out.push({ y, rate: role === "v" ? c.rate : c.srate, scale: c.scaled ? (role === "v" ? 1e3 : 1e12) : 1, color: "--accent", width: 1.4 });
    return out;
  };

  // marks for the rheobase sweep's AP and the QC sweep's fit
  const overlay = useMemo(() => {
    const marks: Mark[] = [];
    const curves: Curve[] = [];
    if (!result || !cell || mode !== "record") return { marks, curves, dv: null as Trace[] | null, res: null as Trace[] | null };
    let dv: Trace[] | null = null;
    let res: Trace[] | null = null;
    if (si === result.rheobaseIndex && result.ap) {
      const a = result.ap;
      for (const t of a.thresholds) if (t.t !== null && t.v_mV !== null) marks.push({ t: t.t, v: t.v_mV, color: METHOD_COLOR[t.method], shape: "dot", title: METHOD_LABEL[t.method] });
      marks.push({ t: a.peakTime, v: a.peak_mV, color: "--ink", shape: "ring", title: "peak" });
      const w = sweepWaves(cell, si, result.reading);
      if (w) {
        const sdv = box2way(differentiate(w.v), result.settings.dsmooth);
        dv = [{ y: sdv.y as Float32Array, rate: w.rate, scale: 1, color: "--accent", width: 1.2 }];
      }
    }
    if (si === result.qcIndex && result.qc?.fit) {
      const f = result.qc.fit;
      const n = 200;
      const t = new Float64Array(n);
      const v = new Float64Array(n);
      for (let k = 0; k < n; k++) {
        t[k] = f.on + ((f.to - f.on) * k) / (n - 1);
        v[k] = (f.c + f.a * Math.exp(-(t[k] - f.on) / f.tau)) * 1e3;
      }
      curves.push({ t, v, color: "--flag", dash: [5, 3] });
      const st = result.steps[si].step!;
      const s = result.settings;
      curves.push({ t: Float64Array.of(st.on - s.qcBaseline_ms * 1e-3, st.on), v: Float64Array.of(result.qc.base_mV, result.qc.base_mV), color: "--ok" });
      curves.push({ t: Float64Array.of(st.off - s.qcSteady_ms * 1e-3, st.off), v: Float64Array.of(result.qc.steady_mV, result.qc.steady_mV), color: "--ok" });
      marks.push({ t: result.qc.minTime, v: result.qc.min_mV, color: "--flag", shape: "ring", title: "minimum" });
      // the fit window's ends, and the residuals (data − fit) inside it
      const w = sweepWaves(cell, si, result.reading);
      if (w) {
        const at = (x: number) => w.v.y[Math.min(w.v.y.length - 1, Math.max(0, Math.round(x * w.rate)))] * 1e3;
        marks.push({ t: f.from, v: at(f.from), color: "--flag", shape: "tick", title: "fit starts" });
        marks.push({ t: f.to, v: at(f.to), color: "--flag", shape: "tick", title: "fit ends" });
        const r = new Float32Array(w.v.y.length).fill(NaN);
        const i1 = Math.round(f.from * w.rate);
        const i2 = Math.min(r.length, Math.round(f.to * w.rate));
        for (let i = i1; i < i2; i++) r[i] = w.v.y[i] - (f.c + f.a * Math.exp(-(i / w.rate - f.on) / f.tau));
        res = [{ y: r, rate: w.rate, scale: 1e3, color: "--flag", width: 1 }];
      }
    }
    // the recovery's own exponential, and the two edges superimposed: charging as ΔV from the baseline, recovery
    // as −ΔV from the level just before the step's end, each from its own edge
    let sup: { traces: Trace[]; curves: Curve[]; tMax: number } | null = null;
    if (si === result.qcIndex && result.qc?.fitOff && result.qc.fit) {
      const q = result.qc;
      const fo = q.fitOff!;
      const f = q.fit!;
      const n = 200;
      const t = new Float64Array(n);
      const v = new Float64Array(n);
      for (let k = 0; k < n; k++) {
        t[k] = fo.on + ((fo.to - fo.on) * k) / (n - 1);
        v[k] = (fo.c + fo.a * Math.exp(-(t[k] - fo.on) / fo.tau)) * 1e3;
      }
      curves.push({ t, v, color: "--purple", dash: [5, 3] });
      const w = sweepWaves(cell, si, result.reading);
      if (w) {
        const W = Math.min(fo.on - f.on, w.v.y.length / w.rate - fo.on, Math.max(5 * f.tau, 0.02));
        const m = Math.max(2, Math.round(W * w.rate));
        const i0 = Math.round(f.on * w.rate);
        const j0 = Math.round(fo.on * w.rate);
        const ch = new Float32Array(m);
        const rc = new Float32Array(m);
        const base = q.base_mV * 1e-3;
        for (let k = 0; k < m; k++) {
          ch[k] = w.v.y[i0 + k] - base;
          rc[k] = -(w.v.y[j0 + k] - q.endV);
        }
        const ft = new Float64Array(n), fc = new Float64Array(n), fr = new Float64Array(n);
        for (let k = 0; k < n; k++) {
          const x = (W * k) / (n - 1);
          ft[k] = x;
          fc[k] = x < f.from - f.on ? NaN : (f.c + f.a * Math.exp(-x / f.tau) - base) * 1e3;
          fr[k] = x < fo.from - fo.on ? NaN : -(fo.c + fo.a * Math.exp(-x / fo.tau) - q.endV) * 1e3;
        }
        sup = {
          traces: [
            { y: ch, rate: w.rate, scale: 1e3, color: "--flag", width: 1 },
            { y: rc, rate: w.rate, scale: 1e3, color: "--purple", width: 1 },
          ],
          curves: [
            { t: ft, v: fc, color: "--ink", dash: [5, 3] },
            { t: ft, v: fr, color: "--ink", dash: [2, 3] },
          ],
          tMax: W,
        };
      }
    }
    // the phase plot of the first AP: smoothed dV/dt against Vm, from before the earliest threshold to the AHP
    let phase: { curves: XYCurve[]; points: XYPoint[]; lines: XYLine[] } | null = null;
    if (si === result.rheobaseIndex && result.ap) {
      const a = result.ap;
      const w = sweepWaves(cell, si, result.reading);
      if (w) {
        const sdv = box2way(differentiate(w.v), result.settings.dsmooth);
        const found = a.thresholds.filter((t) => t.t !== null).map((t) => t.t!);
        const from = Math.max(0, Math.min(a.crossing, ...found) - 0.002);
        const to = a.peakTime + result.settings.ahpWindow_ms * 1e-3;
        const i1 = Math.round(from * w.rate);
        const i2 = Math.min(w.v.y.length, Math.round(to * w.rate));
        const x = new Float64Array(i2 - i1), y = new Float64Array(i2 - i1);
        for (let i = i1; i < i2; i++) (x[i - i1] = w.v.y[i] * 1e3), (y[i - i1] = sdv.y[i]);
        const at = (t: number) => { const p2 = t * w.rate; const k = Math.floor(p2); return sdv.y[k] + (sdv.y[k + 1] - sdv.y[k]) * (p2 - k); };
        const points: XYPoint[] = [];
        const lines: XYLine[] = [];
        for (const t of a.thresholds) {
          if (t.t === null || t.v_mV === null) continue;
          points.push({ x: t.v_mV, y: at(t.t), color: METHOD_COLOR[t.method], title: METHOD_LABEL[t.method] });
          // the 1st-derivative cutoff is a level of dV/dt; every other method marks a voltage
          if (t.method === "d1") lines.push({ axis: "y", at: result.settings.d1Cutoff_Vps, color: METHOD_COLOR[t.method] });
          else lines.push({ axis: "x", at: t.v_mV, color: METHOD_COLOR[t.method] });
        }
        phase = { curves: [{ x, y, color: "--accent", width: 1.3 }], points, lines };
      }
    }
    return { marks, curves, dv, res, sup, phase };
  }, [result, cell, si, mode]);

  // Summary: every record's QC sweep aligned on its step onset, and every record's first AP aligned on the threshold
  // of the method measured from
  const summary = useMemo(() => {
    if (mode !== "summary") return null;
    const qc: Trace[] = [];
    const ap: Trace[] = [];
    const phase: XYCurve[] = [];
    const legend: { record: string; color: string }[] = [];
    let qMin = 0, qMax = 0;
    cells.forEach((c, k) => {
      const r = results[recordOf(c)];
      if (!r) return;
      const color = recordColor(k);
      const selected = r.record === rec;
      legend.push({ record: r.record, color });
      const width = selected ? 2.2 : 1;
      if (r.qcIndex !== null && r.qc) {
        const w = sweepWaves(c, r.qcIndex, r.reading);
        const st = r.steps[r.qcIndex].step;
        if (w && st) {
          let y = w.v.y as Float32Array;
          if (sumDelta) {
            const b = r.qc.base_mV * 1e-3;
            y = Float32Array.from(y, (v) => v - b);
          }
          qc.push({ y, rate: w.rate, t0: -st.on, scale: 1e3, color, width });
          qMin = Math.min(qMin, -st.on);
          qMax = Math.max(qMax, w.v.y.length / w.rate - st.on);
        }
      }
      const ref = r.ap?.thresholds.find((t) => t.method === r.settings.reference && t.t !== null);
      if (r.rheobaseIndex !== null && r.ap && ref) {
        const w = sweepWaves(c, r.rheobaseIndex, r.reading);
        if (w) {
          ap.push({ y: w.v.y as Float32Array, rate: w.rate, t0: -ref.t!, scale: 1e3, color, width });
          const sdv = box2way(differentiate(w.v), r.settings.dsmooth);
          const i1 = Math.max(0, Math.round((ref.t! - 0.002) * w.rate));
          const i2 = Math.min(w.v.y.length, Math.round((r.ap.peakTime + r.settings.ahpWindow_ms * 1e-3) * w.rate));
          const x = new Float64Array(i2 - i1), yy = new Float64Array(i2 - i1);
          for (let i = i1; i < i2; i++) (x[i - i1] = w.v.y[i] * 1e3), (yy[i - i1] = sdv.y[i]);
          phase.push({ x, y: yy, color, width });
        }
      }
    });
    return { qc, ap, phase, legend, qMin, qMax };
  }, [mode, cells, results, rec, sumDelta]);

  const rows = useMemo(() => cells.map((c) => results[recordOf(c)]).filter(Boolean) as CellResult[], [cells, results]);
  const ver = versionLine(version);
  const notes = useMemo(() => provenanceLines(rows, ver, new Date().toISOString().slice(0, 10)), [rows, ver]);
  const pickRecord = (r: string) => {
    const k = cells.findIndex((c) => recordOf(c) === r);
    if (k >= 0) (setCi(k), setSi(results[r]?.rheobaseIndex ?? 0));
  };

  const needReading = cells.filter((c) => flagged(c) && readingOf(c) === null);
  const set = (patch: Partial<ApQcSettings>) => settings && setSettings({ ...settings, ...patch, preset: "" });

  const stepLabel = (i: number) => {
    const st = result?.steps[i];
    return st?.step ? `${(st.step.amp * 1e12).toFixed(0)} pA${st.aps ? `, ${st.aps} AP` : ""}` : "no step";
  };

  return (
    <div className="page" onDragOver={(e) => e.preventDefault()} onDrop={(e) => (e.preventDefault(), void open(e.dataTransfer.files))}>
      <style>{`
        .num { display: inline-block; margin: 2px 8px 2px 0; font-size: 12px; }
        .step .fold-toggle { font-size: 0.95em; }
        .stepno { display: inline-flex; align-items: center; justify-content: center; width: 1.45em; height: 1.45em; border-radius: 50%; background: var(--accent); color: var(--bg); font-weight: 700; margin-right: 4px; letter-spacing: 0; }
        .subset { border: 1px solid var(--line); border-left: 3px solid var(--accent); border-radius: 5px; padding: 4px 8px 6px; margin: 8px 0 4px; }
        .subset.warn { border-left-color: var(--flag); }
        .subset-head { font-weight: 650; font-size: 12px; text-transform: uppercase; letter-spacing: 0.04em; margin-bottom: 2px; }
        .records { height: 170px; min-height: 60px; max-height: 80vh; overflow-y: auto; resize: vertical; margin-top: 6px; border: 1px solid var(--line); border-radius: 5px; padding: 2px 4px; }
        .rec { display: flex; align-items: baseline; gap: 6px; white-space: nowrap; font-size: 12px; line-height: 1.5; }
        .rec button { padding: 0 5px; font-size: 12px; }
        .rec.cur { background: color-mix(in srgb, var(--accent) 12%, transparent); border-radius: 4px; }
        .rec .bad, button.bad { color: var(--bad); }
        .bad { color: var(--bad); }
        .modebar { display: flex; gap: 4px; margin: 4px 0; }
        .modebar button.on { font-weight: 700; background: var(--accent); border-color: var(--accent); color: var(--bg); }
        .reclegend button { margin: 0 4px 2px 0; font-size: 12px; }
        .ccres { overflow: auto; max-height: 40vh; }
        .ccres table { border-collapse: collapse; font-size: 11px; }
        .ccres th, .ccres td { border: 1px solid var(--line); padding: 2px 5px; white-space: nowrap; }
        .ccres th { position: sticky; top: 0; background: var(--card); text-align: left; }
        .ccres tr.sel td { background: color-mix(in srgb, var(--accent) 15%, transparent); }
        .legend span { margin-right: 10px; font-size: 12px; }
        .print-area { display: none; }
        .colpick summary { cursor: pointer; font-size: 12px; margin: 2px 0; }
        .colgroup { margin: 3px 0; display: flex; flex-wrap: wrap; gap: 3px; align-items: center; }
        .colgroup > .sub { min-width: 150px; font-size: 11px; }
        .chip { font-size: 11px; padding: 1px 6px; border-radius: 10px; opacity: 0.55; }
        .chip.on { opacity: 1; border-color: var(--accent); }
        @media print {
          @page { size: landscape; margin: 8mm; }
          :root { color-scheme: light; }
          html, body, #root, .page { background: #fff !important; }
          body * { visibility: hidden; }
          body[data-print="qc"] .print-area[data-print-kind="qc"], body[data-print="qc"] .print-area[data-print-kind="qc"] *,
          body[data-print="ap"] .print-area[data-print-kind="ap"], body[data-print="ap"] .print-area[data-print-kind="ap"] * { visibility: visible; }
          body[data-print="qc"] .print-area[data-print-kind="qc"], body[data-print="ap"] .print-area[data-print-kind="ap"] { display: block; position: absolute; left: 0; top: 0; width: 100%; }
          .print-area, .print-area * { color: #000 !important; background: #fff !important; }
          .print-area p { font: 8pt Arial; white-space: normal; }
          .print-area table { font-size: 8pt; width: 100%; }
          .print-area td, .print-area th { white-space: normal; overflow-wrap: anywhere; border: 1px solid #999 !important; }
        }
      `}</style>
      <SiteBar area="aps">
        <span className="sub">open a folder, look, choose settings, Analyse. AP properties and QC by record.</span>
      </SiteBar>

      <div className="detect">
        <div className="side">
          <Fold className="step" title={<><span className="stepno">1</span> Open records</>} summary={cells.length ? `${cells.length} records${needReading.length ? `, ${needReading.length} to read` : ""}` : "choose a folder"}>
            <p className="sub">A folder of PatchMaster <code>.dat</code> files (each current-clamp series a record), of <code>.nwb</code> files, or of <code>.cc.json</code> and <code>.cc.f32</code> exports. Read on this computer; nothing is uploaded.</p>
            {canOpenFolder() && (
              <p><button className="go" aria-label="Open a folder the list is saved into" onClick={() => void pickFolder().then(async (d) => { setBusy(`Listing ${d.name}…`); await open(await folderFiles(d), d); }, (e) => { if (!(e instanceof DOMException && e.name === "AbortError")) setProblems([String(e)]); })}>Open folder…</button>{" "}
                <span className="sub">{folder ? <>open: <strong>{folder.name}</strong>; the AP inspector writes its list into it as it grows</> : "Chrome or Edge: the AP inspector's list is then written into the folder as it grows (cerebro-ap-list.csv)"}</span></p>
            )}
            <p>Folder: <input type="file" {...({ webkitdirectory: "" } as Record<string, string>)} multiple onChange={(e) => void open(e.currentTarget.files)} aria-label="Choose a data folder" /></p>
            <p className="sub">or files: <input type="file" multiple accept=".dat,.nwb,.json,.f32" onChange={(e) => void open(e.currentTarget.files)} aria-label="Choose files" /></p>
            <p><button type="button" className={simulated ? "on" : undefined} aria-pressed={simulated} data-simulated={simulated ? "on" : "off"}
              title="No recording to hand? This simulates two model neurons in the page and opens them as records, so every step can be tried. Press again to take them away."
              onClick={() => useSimulated(!simulated)}>{simulated ? "Simulated data: on" : "Use simulated data"}</button>
              {" "}<span className="sub">{simulated ? "" : "no recording to hand? try the page on model neurons"}</span></p>
            {simulated && <p className="flag" data-simulated-note><strong>Simulated data.</strong> <span className="sub">{SIMULATED_CC_NOTE}</span></p>}
            {busy && <p>{busy}</p>}
            {problems.map((p) => <p key={p} className="flag">{p}</p>)}
            {needReading.length > 0 && (
              <div className="subset warn">
                <strong className="flag">{needReading.length} records contradict themselves</strong>
                <p>Their files contradict their own units, kinds or sizes: a voltage with a picoampere conversion, a current-clamp response with a voltage-clamp stimulus, pA labelled amperes, a response with no stimulus. They are not measured until you say how to read them (each record's reasons are in red beside its traces).</p>
                <button onClick={() => setReadings((r) => ({ ...r, ...Object.fromEntries(needReading.map((c) => [recordOf(c), "stored mV, pA" as const])) }))}>Read their stored numbers as mV and pA</button>{" "}
                <button onClick={() => setReadings((r) => ({ ...r, ...Object.fromEntries(needReading.map((c) => [recordOf(c), "leave out" as const])) }))}>Leave them out</button>
                <p className="sub">Look at a few first: as stored, the voltage of a cell at rest should sit near −60 to −80.</p>
              </div>
            )}
            {cells.length > 0 && (
              <>
              <div className="records" aria-label="Records">
                {cells.map((c, i) => {
                  const r = recordOf(c);
                  const rd = readingOf(c);
                  const rates = [...new Set(c.sweeps.map((s) => s.meta.response?.rate))].map((x) => (x ? `${x / 1000}k` : "?")).join(",");
                  const why = [...(imported[r] ?? []), ...(results[r]?.checks ?? []), ...(results[r]?.qc?.bridgeFlag ? ["bridge: an unbalanced electrode resistance above the limit"] : [])];
                  const bad = why.length > 0;
                  return (
                    <div key={r} className={`rec${i === ci ? " cur" : ""}`} title={bad ? why.join("\n") : `${c.sweeps.length} sweeps at ${rates}Hz`}>
                      <button className={bad ? "bad" : ""} onClick={() => (setCi(i), setSi(results[r]?.rheobaseIndex ?? firstCc(c)), setMode((m) => (m === "summary" ? "record" : m)))} style={{ fontWeight: i === ci ? 700 : 400 }}>{r}</button>
                      <span className="sub">{c.sweeps.length} sw · {rates}</span>
                      {flagged(c) && <span className="flag">{rd === null ? "read?" : rd === "leave out" ? "left out" : rd === "file" ? "as the file says" : `as ${rd}`}</span>}
                      {bad && <span className="bad">● {why.length}</span>}
                      {c.amp && <span className={ampReviewed(c) ? "sub" : "flag"} title={`amplifier settings stored in the file${ampReviewed(c) ? ", reviewed" : ": not reviewed yet"}\n${ampOf(c)?.lines.join("\n") ?? ""}`}>{ampReviewed(c) ? "amp ✓" : "amp?"}</span>}
                    </div>
                  );
                })}
              </div>
              {mode === "inspect"
                ? <p className="sub" aria-label="Keys for this view">AP inspector keys: {KEYS.map(([k, w]) => `${k} ${w.split(/[(:;,]/)[0].trim()}`).join(" · ")} · red: flagged (hover for why)</p>
                : <p className="sub" aria-label="Keys for this view">↑ ↓ record · ← → sweep · red: flagged on opening or after Analyse (hover for why) · drag the corner to resize</p>}
              </>
            )}
          </Fold>

          {cells.length > 0 && (
            <Fold className="step" title={<><span className="stepno">2</span> Settings</>} summary={settings ? settings.preset || "edited" : "choose a preset"}>
              <select value={settings?.preset && PRESETS[settings.preset] ? settings.preset : ""} onChange={(e) => { const p = PRESETS[e.currentTarget.value]; if (p) setSettings(structuredClone(p)); }} aria-label="Settings preset">
                <option value="">{settings ? "(edited)" : "Choose settings…"}</option>
                {Object.keys(PRESETS).map((k) => <option key={k} value={k}>{k}</option>)}
              </select>
              {settings && (
                <>
                  <div className="subset">
                    <div className="subset-head">AP: the rheobase sweep</div>
                    <p className="sub">Threshold methods (each named in the table; none falls back to another)</p>
                    {METHODS.map((m) => (
                      <label key={m} style={{ display: "block", fontSize: 12 }}>
                        <input type="checkbox" checked={settings.methods[m]} onChange={(e) => set({ methods: { ...settings.methods, [m]: e.currentTarget.checked } })} />{" "}
                        <span style={{ color: `var(${METHOD_COLOR[m]})` }}>●</span> {METHOD_LABEL[m]}
                      </label>
                    ))}
                    <Num label="d1 cutoff V/s" value={settings.d1Cutoff_Vps} onChange={(v) => set({ d1Cutoff_Vps: v })} />
                    <Num label="d2 cutoff V/s²" value={settings.d2Cutoff_Vps2} onChange={(v) => set({ d2Cutoff_Vps2: v })} />
                    <Num label="fraction" value={settings.fraction} onChange={(v) => set({ fraction: v })} />
                    {settings.methods.ipfx && (
                      <div title="IPFX 2.1.2 SpikeFeatureExtractor settings (ipfx.ts): thresh_frac of the mean upstroke; Bessel filter (0: none); spike dV/dt cutoff; min height; min peak; max threshold-to-peak interval. IPFX refuses a filter at or above the Nyquist frequency: its 10 kHz default does not run at 20 kHz">
                        <Num label="IPFX fraction" value={settings.ipfx.fraction} onChange={(v) => set({ ipfx: { ...settings.ipfx, fraction: v } })} />
                        <Num label="IPFX Bessel kHz" value={settings.ipfx.filter_kHz} onChange={(v) => set({ ipfx: { ...settings.ipfx, filter_kHz: Math.max(0, v) } })} />
                        <Num label="IPFX spike V/s" value={settings.ipfx.dvCutoff_Vps} onChange={(v) => set({ ipfx: { ...settings.ipfx, dvCutoff_Vps: v } })} />
                        <Num label="IPFX height mV" value={settings.ipfx.minHeight_mV} onChange={(v) => set({ ipfx: { ...settings.ipfx, minHeight_mV: v } })} />
                        <Num label="IPFX peak mV" value={settings.ipfx.minPeak_mV} onChange={(v) => set({ ipfx: { ...settings.ipfx, minPeak_mV: v } })} />
                        <Num label="IPFX thr→peak ms" value={settings.ipfx.maxInterval_s * 1e3} onChange={(v) => set({ ipfx: { ...settings.ipfx, maxInterval_s: v * 1e-3 } })} />
                      </div>
                    )}
                    <Num label="box2way samples" value={settings.dsmooth} step={1} onChange={(v) => set({ dsmooth: Math.max(1, Math.round(v)) })} title="Igor's dsmooth: two boxcars in opposite directions, after each derivative" />
                    <Num label="peak window ms" value={settings.maxWindow_ms} onChange={(v) => set({ maxWindow_ms: v })} title="d2max and d3max look this far before the dV/dt peak" />
                    <Num label="onset guard ms" value={settings.onsetGuard_ms} onChange={(v) => set({ onsetGuard_ms: v })} />
                    <Num label="AP level mV" value={settings.apLevel_mV} onChange={(v) => set({ apLevel_mV: v })} />
                    <label className="num">Measure from{" "}
                      <select value={settings.reference} onChange={(e) => set({ reference: e.currentTarget.value as Method })}>
                        {METHODS.filter((m) => settings.methods[m]).map((m) => <option key={m} value={m}>{METHOD_LABEL[m]}</option>)}
                      </select>
                    </label>
                    <Num label="AHP window ms" value={settings.ahpWindow_ms} onChange={(v) => set({ ahpWindow_ms: v })} />
                  </div>
                  <div className="subset">
                    <div className="subset-head">QC: the smallest negative step</div>
                    <Num label="baseline ms" value={settings.qcBaseline_ms} onChange={(v) => set({ qcBaseline_ms: v })} />
                    <Num label="steady ms" value={settings.qcSteady_ms} onChange={(v) => set({ qcSteady_ms: v })} />
                    <Num label="edge skip ms" value={settings.qcSkip_ms} onChange={(v) => set({ qcSkip_ms: v })} />
                    <Num label="min step pA" value={settings.minStep_pA} onChange={(v) => set({ minStep_pA: v })} title="smaller or shorter than 5 ms is not a step: a 0 pA sweep's noise is not" />
                    <Num label="bridge limit MΩ" value={settings.bridgeLimit_MOhm} onChange={(v) => set({ bridgeLimit_MOhm: v })} />
                  </div>
                  <div className="subset warn">
                    <div className="subset-head">Checks: values no cell should have</div>
                    <p className="sub">Flagged in red, never corrected. A wrong voltage gain or unit shows here first.</p>
                    <Num label="baseline from mV" value={settings.check.baseMin_mV} onChange={(v) => set({ check: { ...settings.check, baseMin_mV: v } })} />
                    <Num label="to mV" value={settings.check.baseMax_mV} onChange={(v) => set({ check: { ...settings.check, baseMax_mV: v } })} />
                    <Num label="AP peak ≤ mV" value={settings.check.peakMax_mV} onChange={(v) => set({ check: { ...settings.check, peakMax_mV: v } })} />
                    <Num label="AP amplitude ≤ mV" value={settings.check.ampMax_mV} onChange={(v) => set({ check: { ...settings.check, ampMax_mV: v } })} />
                    <Num label="threshold ≤ mV" value={settings.check.thrMax_mV} onChange={(v) => set({ check: { ...settings.check, thrMax_mV: v } })} />
                    <Num label="|V| ≤ mV" value={settings.check.absMax_mV} onChange={(v) => set({ check: { ...settings.check, absMax_mV: v } })} />
                    <Num label="RMP comment ± mV" value={settings.check.rmpTol_mV} onChange={(v) => set({ check: { ...settings.check, rmpTol_mV: v } })} title="baseline further than this from an RMP written in the file's comments" />
                  </div>
                </>
              )}
            </Fold>
          )}

          {cells.length > 0 && (
            <Fold className="step" title={<><span className="stepno">3</span> Analyse</>} summary={rows.length ? `${rows.length} records analysed${stale ? ", settings changed since" : ""}` : settings ? "ready" : "choose settings first"}>
              <button className="on" disabled={!settings} onClick={() => analyse()} style={{ fontWeight: 700 }}>Analyse all records</button>{" "}
              {stale && <span className="flag">settings changed since the last Analyse</span>}
              {!settings && <p className="sub">Choose settings in step 2 first.</p>}
              {needReading.length > 0 && <p className="sub flag">{needReading.length} records are left out until you say how to read them (step 1).</p>}
            </Fold>
          )}
        </div>

        <div className="main">
          {!cell && <div className="card muted">Choose a data folder (step 1).</div>}
          {cell && (
            <div className="modebar" role="tablist" aria-label="View">
              <button role="tab" aria-selected={mode === "record"} className={mode === "record" ? "on" : ""} onClick={() => setMode("record")}>Record: {rec}</button>
              {rows.length > 0 && <button role="tab" aria-selected={mode === "summary"} className={mode === "summary" ? "on" : ""} onClick={() => setMode("summary")}>Summary: all {rows.length} records</button>}
              <button role="tab" aria-selected={mode === "inspect"} className={mode === "inspect" ? "on" : ""} onClick={() => setMode("inspect")}>Inspect APs, one at a time</button>
            </div>
          )}
          {/* kept mounted, so its list of APs survives a look at another view */}
          {cell && (
            <div>
              <ApInspector cells={cells} ci={ci} onRecord={(i) => (setCi(i), setSi(0))} readingOf={readingOf} pageSettings={settings} version={version} active={mode === "inspect"}
                folder={folder} rheobaseOf={(c) => results[recordOf(c)]?.rheobaseIndex ?? null}
                ampReviewed={ampReviewed} onAmpReviewed={setAmpReviewed} />
            </div>
          )}
          {cell && shown && mode === "record" && (
            <>
              <div className="card">
                <h2>{rec} <span className="sub">from {cell.manifest.source.file}</span></h2>
                <p className="sub">
                  Protocol: {[...new Set(cell.sweeps.map((s) => protocolOf(s.meta.response) ?? "(none named)"))].join("; ")}
                  {(() => { const c = [...new Set(cell.sweeps.flatMap((s) => commentsOf(s.meta.response)))]; return c.length ? <> · In the file: {c.join(" | ")}</> : null; })()}
                </p>
                <AmpReview cell={cell} reviewed={ampReviewed(cell)} onReviewed={(v) => setAmpReviewed(cell, v)} />
                {(imported[rec] ?? []).filter((f) => !f.startsWith("the file contradicts itself")).length > 0 && (
                  <ul className="todo">
                    {(imported[rec] ?? []).filter((f) => !f.startsWith("the file contradicts itself")).map((f) => <li key={f} className="bad">{f}</li>)}
                    <li className="sub">Found on opening, before any analysis. Flagged, not corrected: the file is read exactly as it stores its values (checked against pynwb).</li>
                  </ul>
                )}
                {flagged(cell) && (
                  <ul className="todo">
                    {[...new Set(cell.sweeps.flatMap((s) => s.meta.flags))].map((f) => <li key={f} className="bad">{f}</li>)}
                    <li>
                      Read as:{" "}
                      <select value={reading ?? ""} onChange={(e) => { const v = (e.currentTarget.value || null) as CellReading; setReadings((r) => ({ ...r, [rec]: v })); }}>
                        <option value="">not chosen (drawn as stored)</option>
                        {READINGS.map((x) => <option key={x.value} value={x.value}>{x.label}</option>)}
                        <option value="leave out">leave out</option>
                      </select>
                    </li>
                  </ul>
                )}
                {cellNotes.length > 0 && (
                  <ul className="todo" aria-label="Notes on the file">
                    {cellNotes.map((f) => <li key={f} className="sub">{f}</li>)}
                  </ul>
                )}
                <div className="tools">
                  <span>Sweep</span>
                  {cell.sweeps.map((s, i) => (
                    <button key={i} onClick={() => setSi(i)} title={isCurrentClamp(s.meta.response) ? (result ? stepLabel(i) : s.meta.response?.name) : `${s.meta.response?.name}: ${s.meta.response?.type || "untyped"}, not current clamp, not drawn`}
                      style={{ opacity: isCurrentClamp(s.meta.response) ? 1 : 0.4, fontWeight: i === si ? 700 : 400, color: i === si ? "var(--accent)" : i === result?.rheobaseIndex ? "var(--ok)" : i === result?.qcIndex ? "var(--flag)" : undefined }}>
                      {s.meta.response?.sweepNumber ?? i}
                    </button>
                  ))}
                  <label style={{ marginLeft: 8 }}><input type="checkbox" checked={all} onChange={(e) => setAll(e.currentTarget.checked)} /> all sweeps behind</label>
                </div>
                {result && (
                  <div className="tools">
                    <button onClick={() => setSi(result.rheobaseIndex ?? si)} style={{ color: "var(--ok)" }}>Rheobase sweep</button>
                    {result.ap && <button onClick={() => (setSi(result.rheobaseIndex!), setAll(false), setView(Math.max(0, result.ap!.peakTime - 0.006), result.ap!.peakTime + 0.012), setYr({}))}>Zoom to AP</button>}
                    <button onClick={() => setSi(result.qcIndex ?? si)} style={{ color: "var(--flag)" }}>QC sweep</button>
                    {result.qc?.fit && (
                      <button onClick={() => { const f = result.qc!.fit!; setSi(result.qcIndex!); setAll(false); setView(Math.max(0, f.on - 0.01), Math.min(tMax, f.to + 0.3 * (f.to - f.on) + 0.01)); setYr({}); }}>QC fit</button>
                    )}
                    <label>Rheobase sweep{" "}
                      <select value={picks[rec]?.rheobase ?? ""} onChange={(e) => { const v = e.currentTarget.value === "" ? null : Number(e.currentTarget.value); const p = { ...picks, [rec]: { ...picks[rec], rheobase: v } }; setPicks(p); analyse(rec, p); }}>
                        <option value="">automatic</option>
                        {result.steps.filter((x) => x.step && x.step.amp > 0).map((x) => <option key={x.index} value={x.index}>{x.sweepNumber}: {stepLabel(x.index)}</option>)}
                      </select>
                    </label>
                    <label>QC sweep{" "}
                      <select value={picks[rec]?.qc ?? ""} onChange={(e) => { const v = e.currentTarget.value === "" ? null : Number(e.currentTarget.value); const p = { ...picks, [rec]: { ...picks[rec], qc: v } }; setPicks(p); analyse(rec, p); }}>
                        <option value="">automatic</option>
                        {result.steps.filter((x) => x.step && x.step.amp < 0).map((x) => <option key={x.index} value={x.index}>{x.sweepNumber}: {stepLabel(x.index)}</option>)}
                      </select>
                    </label>
                  </div>
                )}
                {result && result.checks.length > 0 && (
                  <ul className="todo checks">
                    {result.checks.map((n) => <li key={n} className="bad">{n}</li>)}
                    <li className="sub">Flagged, not corrected: the file is read exactly as it stores its values (checked against pynwb). The limits are in step 2.</li>
                  </ul>
                )}
                {result && result.notes.length > 0 && <ul className="todo">{result.notes.map((n) => <li key={n} className={isBridge(n) ? "bad" : undefined}>{n}</li>)}</ul>}
                {result?.qc?.fit && si === result.qcIndex && (
                  <p className="legend">
                    <span style={{ color: "var(--flag)" }}>
                      - - single exponential, V = c + a·e^(−t/τ): τ {result.qc.tau_ms?.toFixed(2)} ms, fitted {((result.qc.fit.from - result.qc.fit.on) * 1e3).toFixed(1)}–{((result.qc.fit.to - result.qc.fit.on) * 1e3).toFixed(1)} ms after onset (to the minimum), R² {result.qc.fitR2?.toFixed(4)}
                    </span>
                    {result.qc.tauOff_ms != null && (
                      <span style={{ color: "var(--purple)" }}>
                        - - recovery after the step: τ {result.qc.tauOff_ms.toFixed(2)} ms, R² {result.qc.fitOffR2?.toFixed(4)}
                      </span>
                    )}
                    <span style={{ color: "var(--ok)" }}>— baseline and steady state</span>
                    {result.qc.bridgeFlag && <span className="bad">bridge: {result.qc.bridgeOn_MOhm?.toFixed(1)} MΩ at onset, {result.qc.bridgeOff_MOhm.toFixed(1)} MΩ at the end</span>}
                  </p>
                )}
                {result?.ap && si === result.rheobaseIndex && (
                  <p className="legend">{result.ap.thresholds.map((t) => <span key={t.method} style={{ color: `var(${METHOD_COLOR[t.method]})` }}>● {METHOD_LABEL[t.method]}: {t.v_mV === null ? "none" : `${t.v_mV.toFixed(2)} mV`}</span>)}</p>
                )}
              </div>
              <div className="card">
                <p className="sub">Vm, {shown[si]?.scaled ? `mV, read as ${reading}` : "as stored (choose how to read this file to measure it)"}</p>
                <TracePanel label="membrane potential" unit={shown[si]?.scaled ? "mV" : ""} height={340} traces={layer("v")} marks={overlay.marks} curves={overlay.curves}
                  t1={view[0]} t2={view[1]} tMax={tMax} onView={setView} y={yr.v ?? null} onY={(y) => setYr((r) => ({ ...r, v: y }))} />
                {overlay.res && (
                  <>
                    <p className="sub">Residuals of the exponential fit (data − fit), mV: a shape here, not noise, means one exponential is not enough</p>
                    <TracePanel label="fit residuals" unit="mV" height={120} traces={overlay.res} t1={view[0]} t2={view[1]} tMax={tMax} onView={setView} y={yr.r ?? null} onY={(y) => setYr((r) => ({ ...r, r: y }))} />
                  </>
                )}
                {overlay.sup && (
                  <>
                    <p className="sub">Charging and recovery superimposed, each from its own edge: <span style={{ color: "var(--flag)" }}>charging, ΔV from baseline</span> · <span style={{ color: "var(--purple)" }}>recovery, flipped (−ΔV from the level before the end)</span> · dashed: their fits. In a passive cell they lie on one another.</p>
                    <TracePanel label="charging and recovery" unit="mV" height={170} traces={overlay.sup.traces} curves={overlay.sup.curves}
                      t1={supView?.[0] ?? 0} t2={Math.min(supView?.[1] ?? overlay.sup.tMax, overlay.sup.tMax)} tMax={overlay.sup.tMax} onView={(a, b) => setSupView([a, b])} y={yr.s ?? null} onY={(y) => setYr((r) => ({ ...r, s: y }))} />
                  </>
                )}
                {overlay.dv && (
                  <>
                    <p className="sub">dV/dt, box2way {result!.settings.dsmooth} samples, V/s</p>
                    <TracePanel label="dV/dt" unit="V/s" height={150} traces={overlay.dv} t1={view[0]} t2={view[1]} tMax={tMax} onView={setView} y={yr.d ?? null} onY={(y) => setYr((r) => ({ ...r, d: y }))} />
                  </>
                )}
                {overlay.phase && (
                  <>
                    <p className="sub">Phase plot of the first AP: dV/dt (box2way {result!.settings.dsmooth} samples) against Vm. The 1st-derivative cutoff is a level of dV/dt (horizontal line); every other method marks its threshold voltage (vertical line). Drag a box to zoom; double-click for all.</p>
                    <XYPanel label="phase plot" xUnit="mV" yUnit="V/s" height={300} curves={overlay.phase.curves} points={overlay.phase.points} lines={overlay.phase.lines} />
                  </>
                )}
                <p className="sub">Stimulus, {shown[si]?.scaled ? "pA" : "as stored"}</p>
                <TracePanel label="stimulus" unit={shown[si]?.scaled ? "pA" : ""} height={120} traces={layer("a")} t1={view[0]} t2={view[1]} tMax={tMax} onView={setView} y={yr.a ?? null} onY={(y) => setYr((r) => ({ ...r, a: y }))} />
                <p className="sub">Drag a box for Igor's zoom menu · shift-drag pans · double-click shows all · wheel or pinch zooms time.</p>
              </div>
            </>
          )}

          {mode === "summary" && summary && (
            <div className="card">
              <h3>Summary <span className="sub">every analysed record, one colour each; click a name to pick it out</span></h3>
              <p className="reclegend">
                {summary.legend.map((l) => (
                  <button key={l.record} onClick={() => pickRecord(l.record)} style={{ color: `var(${l.color})`, fontWeight: l.record === rec ? 700 : 400, borderColor: l.record === rec ? `var(${l.color})` : undefined }}>
                    ● {l.record}
                  </button>
                ))}
              </p>
              <p className="sub">
                QC sweeps, aligned on the step onset (t = 0){" "}
                <label><input type="checkbox" checked={sumDelta} onChange={(e) => setSumDelta(e.currentTarget.checked)} /> as ΔV from each baseline</label>
              </p>
              <TracePanel label="QC sweeps, all records" unit="mV" height={260} traces={summary.qc}
                t1={sumQcView?.[0] ?? Math.max(summary.qMin, -0.05)} t2={sumQcView?.[1] ?? summary.qMax} tMin={summary.qMin} tMax={summary.qMax}
                onView={(a, b) => setSumQcView([a, b])} y={yr.sq ?? null} onY={(y) => setYr((r) => ({ ...r, sq: y }))} />
              <p className="sub">First APs, aligned on the threshold of the method measured from ({rows[0] ? METHOD_LABEL[rows[0].settings.reference] : ""}) at t = 0</p>
              <TracePanel label="first APs, all records" unit="mV" height={260} traces={summary.ap}
                t1={sumApView?.[0] ?? -0.003} t2={sumApView?.[1] ?? 0.012} tMin={-0.05} tMax={0.1}
                onView={(a, b) => setSumApView([a, b])} y={yr.sa ?? null} onY={(y) => setYr((r) => ({ ...r, sa: y }))} />
              <p className="sub">Phase plots of the first APs, dV/dt against Vm</p>
              <XYPanel label="phase plots, all records" xUnit="mV" yUnit="V/s" height={300} curves={summary.phase} />
            </div>
          )}

          {rows.length > 0 && settings && (
            <>
              <ResultsTable kind="qc" title="QC by record" rows={rows} cols={qcColumns(rows[0].settings, ver)} notes={notes} selected={rec} onPick={pickRecord} stale={stale} />
              <ResultsTable kind="ap" title="AP properties by record" rows={rows} cols={apColumns(rows[0].settings, ver)} notes={notes} selected={rec} onPick={pickRecord} stale={stale} />
            </>
          )}
          <p className="sub">{versionLine(version)} · {settings ? igorStatus(settings) : "AP measures match Igor by the 2nd-derivative method (368 APs, 25 lab cells) and by the 1st with dV/dt unsmoothed (261 APs, 21 cells); QC measures are not checked against Igor (no Igor output for them found)"} (docs/parity.md) · <a href="/LICENSE.txt" target="_blank" rel="noopener">License</a>: BSD 3-Clause; the <code>ipfx</code> method is a port of the Allen Institute’s IPFX, under their license</p>
        </div>
      </div>
    </div>
  );
}

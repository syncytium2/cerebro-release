// The AP inspector: any AP of any sweep, one at a time, with its voltage, dV/dt and d2V/dt2 on one time axis and its
// phase plot, every threshold method marked, and every setting the threshold depends on in view and live
// (docs/adr/2026-11-14-7770-ap-thresholds-are-read-one-ap-at-a-time-in-an-inspector-that.md). The person picks the
// method that suits the AP, sets it by eye and copies the threshold with everything needed to cite it; each copy joins
// a list that is kept in the browser and written to a file as it grows, keyed by each file's SHA-256 (ADR e12c).
//
// Keys (not while typing in a field): see KEYS below; the page shows them, and ? opens them as an overlay.
//
// Every number comes from apQc.ts (apAt, through apInspect.ts). Nothing here finds a threshold.

import { AmpReview } from "./AmpReview.tsx";
import { ampFields, ampOf } from "../../core/ampSettings.ts";
import { useEffect, useMemo, useRef, useState } from "react";
import type { CcCell } from "../../core/ccSweeps.ts";
import { METHOD_LABEL, METHODS, PRESETS, isReading, valueAt, type ApQcSettings, type Method, type Reading, type Threshold } from "../../core/apQc.ts";
import {
  SEARCH_FROM, SEARCH_LABEL, apIgorStatus, apRecord, inspectAp, inspectSettings, methodParams,
  recordText, type ApRecord, type InspectSettings, type InspectSweep, type InspectedAp,
} from "../../core/apInspect.ts";
import { TracePanel, type Curve, type Mark, type Trace } from "./TracePanel.tsx";
import { XYPanel, type XYLine, type XYPoint } from "./XYPanel.tsx";
import { versionLine, type AppVersion } from "../appVersion.ts";
import type { DirHandle } from "../dataFolder.ts";
import { fileIdOf, openedShaOf } from "./identity.ts";
import { hasSweep, sweepOf, whenIdle } from "./inspectCache.ts";
import { countsFrom, hasSummary, summaryOf } from "./cellSummaryCache.ts";
import { CLASS_LETTER, classSummary, rheobaseAp, rheobaseExcluded, rheobaseLeftOut, ruleText, type RheobaseRule, type RheobaseSweep, type SpikeClass } from "../../core/spikeClass.ts";
import { bridgeOfCell, corrected, fitLine, peaksVsCurrent } from "../../core/bridge.ts";
import { BridgeView, PeakVsCurrent } from "./BridgeView.tsx";
import { apKeyOf, concise, csv, derivation, fileId, get, loadKept, markdown, merge, parseCsv, rowKey, saveKept, sentence, tsv, upsert, withFields } from "./apList.ts";
import { allowWrite, canKeepFile, canWrite, listIn, pickListFile, readList, rememberListFile, rememberedListFile, writeList, type ListFile } from "./listFile.ts";

export const METHOD_COLOR: Record<Method, string> = { d1: "--accent", d2: "--ok", frac: "--purple", d2max: "--flag", d3max: "--teal", ipfx: "--ink" };
const colorOf = (m: Method) => METHOD_COLOR[m] ?? "--ink";

/** The keyboard map, shown on the page, in the left panel and in the ? overlay. */
export const KEYS: [string, string][] = [
  ["← →", "previous / next AP (on into the next sweep with APs)"],
  ["N", "next AP that needs attention: methods disagree, a method found none, a flag, or low confidence; skips APs already in the list"],
  ["↑ ↓", "previous / next sweep"],
  ["[ ]", "previous / next record"],
  ["R", "first evoked AP of the rheobase sweep (rebound and spontaneous APs never count)"],
  ["B", "bridge view: the step's edges, every spike-free hyperpolarising sweep overlaid, and the jump in MΩ"],
  [`1–${METHODS.length}`, "method read"],
  ["C", "copy the threshold with every field, and add it to the list"],
  ["S", "copy the threshold as a sentence, and add it to the list"],
  ["M", "copy the list as a Markdown table"],
  ["D", "copy the derivation (methods, parameters, rates, units, APs)"],
  ["Z", "back to the AP's own view (forgets the zoom kept for this AP shape)"],
  ["?", "this help · Esc closes it"],
];

function N(p: { label: string; value: number; step?: number; onChange: (v: number) => void; title?: string; width?: number; aria?: string }) {
  return (
    <label className="num" title={p.title}>
      {p.label}{" "}
      <input type="number" aria-label={p.aria ?? p.label} value={p.value} step={p.step ?? "any"} style={{ width: p.width ?? 70 }}
        onChange={(e) => { const v = Number(e.currentTarget.value); if (Number.isFinite(v) && e.currentTarget.value !== "") p.onChange(v); }} />
    </label>
  );
}

function download(name: string, text: string, type: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

/** A per-AP confidence, when the threshold code gives one (0–1); null when it does not. */
const confidenceOf = (t: Threshold): number | null => {
  const c = (t as Threshold & { confidence?: unknown }).confidence;
  return typeof c === "number" && Number.isFinite(c) ? c : null;
};

/** The thresholds found, and how far apart they lie. */
export function agreement(a: InspectedAp | null): { spread: number | null; lo: Threshold | null; hi: Threshold | null; found: Threshold[] } {
  const found = (a?.ap.thresholds ?? []).filter((t) => t.v_mV !== null);
  if (found.length < 2) return { spread: null, lo: found[0] ?? null, hi: found[0] ?? null, found };
  let lo = found[0], hi = found[0];
  for (const t of found) (t.v_mV! < lo.v_mV! && (lo = t)), (t.v_mV! > hi.v_mV! && (hi = t));
  return { spread: hi.v_mV! - lo.v_mV!, lo, hi, found };
}

/** Why an AP needs a person's attention; empty when it does not. */
function attentionOf(a: InspectedAp, s: InspectSettings, tol: number, minConf: number): string[] {
  const why: string[] = [];
  const g = agreement(a);
  if (g.spread !== null && g.spread > tol) why.push(`methods spread ${g.spread.toFixed(1)} mV`);
  const none = a.ap.thresholds.filter((t) => t.v_mV === null).map((t) => t.method);
  if (none.length) why.push(`no threshold by ${none.join(", ")}`);
  const low = a.ap.thresholds.filter((t) => { const c = confidenceOf(t); return c !== null && c < minConf; }).map((t) => t.method);
  if (low.length) why.push(`low confidence: ${low.join(", ")}`);
  if (a.flags.length) why.push(...a.flags);
  void s;
  return why;
}

/** A coarse class of AP shape, for keeping a zoom: the half-width in octave bins. */
const shapeOf = (a: InspectedAp) => {
  const w = a.ap.halfWidth_ms;
  if (w == null || !(w > 0)) return "?";
  return String(Math.round(Math.log2(w) * 2) / 2);
};

/** Each class's colour: on the Vm trace, in the readout and in the sweep overview. */
export const CLASS_COLOR: Record<SpikeClass, string> = { evoked: "--ok", "after step": "--purple", "before step": "--teal", "during negative step": "--flag", "no step": "--teal" };

/** The rheobase AP: the first evoked AP of the smallest positive step that has one, among the sweeps the rule lets
 *  count (spikeClass.ts). Rebound and spontaneous APs never count, so the page's own Analyse choice is not used here.
 *  With no counted evoked AP anywhere, the first AP of the first sweep that has one. */
function rheobaseIn(counts: (RheobaseSweep & { aps: number })[], rule: RheobaseRule): { sweep: number; k: number; evoked: boolean } {
  const r = rheobaseAp(counts, rule);
  if (r) return { ...r, evoked: true };
  return { sweep: Math.max(0, counts.findIndex((c) => c.aps > 0)), k: 0, evoked: false };
}

interface Zoom { dt: [number, number]; v: [number, number] | null; d1: [number, number] | null; d2: [number, number] | null; d3: [number, number] | null }

export function ApInspector(p: {
  cells: CcCell[];
  ci: number;
  onRecord: (i: number) => void;
  /** How each record is read; null until a person has said, for a file that contradicts itself. */
  readingOf: (c: CcCell) => Reading | "leave out" | null;
  /** The page's settings, if chosen: the inspector starts from them. */
  pageSettings: ApQcSettings | null;
  /** The rheobase sweep the page's Analyse chose for a record, if it has been analysed. */
  rheobaseOf?: (c: CcCell) => number | null;
  /** Whether a person has reviewed the record's stored amplifier settings, and the way to say so (CcPage). */
  ampReviewed?: (c: CcCell) => boolean;
  onAmpReviewed?: (c: CcCell, v: boolean) => void;
  /** A folder opened with write access: the list is written into it. */
  folder?: DirHandle | null;
  version: AppVersion;
  active: boolean;
}) {
  const cell = p.cells[p.ci] as CcCell | undefined;
  const rd = cell ? p.readingOf(cell) : null;
  const reading: Reading | null = isReading(rd) ? rd : null;
  const rec = cell ? cell.manifest.name.replace(/_icephys$/, "") : "";

  const [s, setS] = useState<InspectSettings>(() => inspectSettings(p.pageSettings ?? PRESETS["Lab, other cells (2 V/s)"]));
  const [si, setSi] = useState(0);
  const [k, setK] = useState(0);
  const [view, setView] = useState<[number, number] | null>(null);
  const [yr, setYr] = useState<Record<string, [number, number] | null>>({});
  const [showD3, setShowD3] = useState(false);
  const [msg, setMsg] = useState("");
  const [help, setHelp] = useState(false);
  const [tol, setTol] = useState(2);
  const [minConf] = useState(0.5);
  const [others, setOthers] = useState(false);

  // ---- the list: every row read in this browser, kept across reloads; shown for the files open
  const [kept, setKept] = useState<ApRecord[]>(() => loadKept());
  const [keepOk, setKeepOk] = useState(true);
  useEffect(() => setKeepOk(saveKept(kept)), [kept]);
  const open = useMemo(() => new Set(p.cells.map((c) => fileIdOf(c))), [p.cells]);
  const isOpen = (r: ApRecord) => open.has(fileId(r));
  const list = useMemo(() => kept.filter((r) => others || isOpen(r)), [kept, open, others]); // eslint-disable-line react-hooks/exhaustive-deps
  const elsewhere = useMemo(() => kept.filter((r) => !isOpen(r)), [kept, open]); // eslint-disable-line react-hooks/exhaustive-deps
  const elsewhereFiles = useMemo(() => [...new Set(elsewhere.map((r) => get(r, "file")))], [elsewhere]);
  const decided = useMemo(() => new Set(kept.map(apKeyOf)), [kept]);

  // ---- the file the list is written to as it grows
  const [target, setTarget] = useState<ListFile | null>(null);
  const [targetState, setTargetState] = useState<"none" | "ok" | "allow" | "error">("none");
  const [targetErr, setTargetErr] = useState("");
  const [written, setWritten] = useState<ApRecord[] | null>(null);
  const merged = useRef<ListFile | null>(null);
  useEffect(() => {
    if (!canKeepFile()) return;
    void rememberedListFile().then(async (f) => {
      if (!f) return;
      setTarget((t) => t ?? f);
      setTargetState((st) => (st === "none" ? "allow" : st));
      try {
        if (await canWrite(f.handle)) setTargetState("ok");
      } catch {
        // asked again on the first copy
      }
    });
  }, []);
  useEffect(() => {
    if (!p.folder) return;
    void listIn(p.folder).then((f) => (setTarget(f), setTargetState("ok"), void rememberListFile(f)), (e) => (setTargetState("error"), setTargetErr(String(e))));
  }, [p.folder]);
  const ver = versionLine(p.version);
  const csvNotes = (n: number) => [`APs examined one at a time in the cerebro AP inspector; ${ver}; ${n} rows; written ${new Date().toISOString()}`];
  // written shortly after each change; a list already in the file is read and merged in before the first write
  useEffect(() => {
    if (!target || targetState !== "ok" || kept === written) return;
    const h = setTimeout(async () => {
      try {
        let rows = kept;
        if (merged.current !== target) {
          merged.current = target;
          const text = await readList(target.handle);
          if (text.trim()) {
            const before = parseCsv(text);
            rows = merge(kept, before);
            if (rows.length !== kept.length) {
              setKept(rows);
              setMsg(`Read ${before.length} rows already in ${target.label}; the list now has ${rows.length}.`);
              return;
            }
          }
        }
        await writeList(target.handle, csv(rows, csvNotes(rows.length)));
        setWritten(rows);
        setTargetErr("");
      } catch (e) {
        setTargetState("error");
        setTargetErr(e instanceof Error ? e.message : String(e));
      }
    }, 150);
    return () => clearTimeout(h);
  }, [kept, target, targetState, written]); // eslint-disable-line react-hooks/exhaustive-deps
  const unsaved = kept.length > 0 && kept !== written;
  const live2 = useRef({ unsaved, target, targetState });
  live2.current = { unsaved, target, targetState };
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (!live2.current.unsaved) return;
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);
  const keepInFile = async () => {
    try {
      const f = await pickListFile(`cerebro-ap-list-${new Date().toLocaleDateString("en-CA")}.csv`);
      merged.current = null;
      setTarget(f);
      setTargetState("ok");
      setWritten(null);
      await rememberListFile(f);
    } catch (e) {
      if (!(e instanceof DOMException && e.name === "AbortError")) (setTargetState("error"), setTargetErr(String(e)));
    }
  };
  const allow = async () => {
    if (!target) return;
    if (await allowWrite(target.handle).catch(() => false)) (setTargetState("ok"), setWritten(null));
  };
  const loadFile = async (f: File | undefined) => {
    if (!f) return;
    try {
      const rows = parseCsv(await f.text());
      setKept((k0) => merge(k0, rows));
      setMsg(`Loaded ${rows.length} rows from ${f.name}.`);
    } catch (e) {
      setMsg(`${f.name}: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const setAp = (patch: Partial<ApQcSettings>) => setS((x) => ({ ...x, ap: { ...x.ap, ...patch, preset: "" } }));
  const set = (patch: Partial<InspectSettings>) => setS((x) => ({ ...x, ...patch }));

  // the AP counts of every sweep, for the sweep list and for stepping on to the next sweep with APs; made only while
  // the inspector is in view (a hidden one costs every record change in the other views)
  const summary = useMemo(() => (p.active && cell && reading ? summaryOf(cell, reading, s.ap) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [p.active, cell, reading, s.ap.apLevel_mV, s.ap.minStep_pA, s.ap.back_ms]);
  const counts = useMemo(() => countsFrom(summary), [summary]);
  const bridge = useMemo(() => bridgeOfCell(summary), [summary]);
  const [showBridge, setShowBridge] = useState(false);
  // Rs for the I·Rs correction: per record, the median onset jump unless a person typed another (or cleared it)
  const [rsHand, setRsHand] = useState<Record<string, number | null>>({});
  const rsAuto = bridge.medianOnset_MOhm;
  const rsByHand = rec in rsHand;
  const rs: number | null = rsByHand ? rsHand[rec] : rsAuto;
  const rsSource = rs === null ? "none: no spike-free hyperpolarising sweep to measure"
    : rsByHand ? "set by hand" : `median onset jump, ${bridge.sweeps.length} sweep${bridge.sweeps.length === 1 ? "" : "s"}`;
  const [peakCorr, setPeakCorr] = useState(false);
  const firstWithAps = (from: number, dir: 1 | -1) => {
    for (let i = from; i >= 0 && i < counts.length; i += dir) if (counts[i].aps > 0) return i;
    return -1;
  };
  /** The rheobase sweep: the page's choice if analysed, else the smallest positive step with an AP, else the first
   *  sweep with an AP. */
  const rheobase = () => rheobaseIn(counts, s.rheobase);
  const goRheobase = () => { const r = rheobase(); setSi(r.sweep); setK(r.k); if (!r.evoked) setMsg(`No sweep has an evoked AP that counts for rheobase (${ruleText(s.rheobase)}): R went to the first AP of the first sweep with one.`); };

  // a new record (or a record newly given a reading): the first AP of its rheobase sweep, set during this render so
  // no frame shows the new record at the old one's sweep; or where N asked to go
  // (only once the counts are made, in view: a look at another view and back keeps the place)
  const recKey = `${rec}|${reading}`;
  const [shownRec, setShownRec] = useState("");
  const pending = useRef<{ rec: string; si: number; k: number } | null>(null);
  if (shownRec !== recKey && p.active && counts.length > 0) {
    setShownRec(recKey);
    const go = pending.current && pending.current.rec === rec ? pending.current : null;
    pending.current = null;
    const r0 = rheobase();
    setSi(go ? go.si : r0.sweep);
    setK(go ? go.k : r0.k);
    setView(null);
  }

  const placed = shownRec === recKey;
  const sw = useMemo(() => (p.active && placed && cell && reading && si < cell.sweeps.length ? sweepOf(cell, si, reading, s.ap) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [p.active, placed, cell, reading, si, s.ap.dsmooth, s.ap.apLevel_mV, s.ap.minStep_pA]);
  const kk = sw ? Math.min(k, Math.max(0, sw.crossings.length - 1)) : 0;
  const a = useMemo(() => (sw ? inspectAp(sw, kk, s) : null), [sw, kk, s]);
  const thr = a?.ap.thresholds.find((t) => t.method === s.method) ?? null;
  const corr = { thr: a ? corrected(thr?.v_mV ?? null, a.iThr, rs) : null, peak: a ? corrected(a.ap.peak_mV, a.iPeak, rs) : null };
  const agree = useMemo(() => agreement(a), [a]);
  const attention = useMemo(() => (a ? attentionOf(a, s, tol, minConf) : []), [a, s, tol, minConf]);
  const sha = cell ? fileIdOf(cell) : "";
  const inList = sw ? kept.filter((r) => fileId(r) === sha && get(r, "record") === rec && get(r, "sweep") === String(sw.index) && get(r, "ap_index") === String(kk + 1)) : [];

  // the view follows the AP, not the settings: tuning a cutoff keeps the person's zoom. A zoom is kept per record and
  // AP shape (half-width class), relative to the AP's dV/dt peak and threshold, and used again on the next AP like it.
  const zooms = useRef(new Map<string, Zoom>());
  const shapeKey = a ? `${rec}|${shapeOf(a)}` : "";
  const apKey = `${rec}|${si}|${kk}`;
  const lastKey = useRef("");
  const home = (): [number, number] | null => {
    if (!a || !sw) return null;
    const found = a.ap.thresholds.filter((t) => t.t !== null).map((t) => t.t!);
    const from = Math.min(a.ap.crossing, ...found) - s.viewBefore_ms * 1e-3;
    return [Math.max(sw.v.x0, from), a.ap.peakTime + s.viewAfter_ms * 1e-3];
  };
  const ref0 = () => (thr?.v_mV ?? a?.ap.peak_mV ?? 0);
  const keepZoom = (patch: Partial<{ t: [number, number] } & Record<"v" | "d1" | "d2" | "d3", [number, number] | null>>) => {
    if (!a) return;
    const z = zooms.current.get(shapeKey) ?? { dt: ((view ?? home() ?? [0, 0]).map((x) => x - a.ap.dpeakTime) as [number, number]), v: null, d1: null, d2: null, d3: null };
    if (patch.t) z.dt = [patch.t[0] - a.ap.dpeakTime, patch.t[1] - a.ap.dpeakTime];
    if ("v" in patch) z.v = patch.v ? [patch.v[0] - ref0(), patch.v[1] - ref0()] : null;
    if ("d1" in patch) z.d1 = patch.d1 ? [patch.d1[0] / a.ap.maxDvdt_Vps, patch.d1[1] / a.ap.maxDvdt_Vps] : null;
    if ("d2" in patch) z.d2 = patch.d2 ?? null;
    if ("d3" in patch) z.d3 = patch.d3 ?? null;
    zooms.current.set(shapeKey, z);
  };
  const [kept0, setKept0] = useState(false);
  useEffect(() => {
    if (apKey === lastKey.current || !a) return;
    lastKey.current = apKey;
    const z = zooms.current.get(shapeKey);
    if (z && sw) {
      const end = sw.v.x0 + (sw.v.y.length - 1) * sw.v.dx;
      setView([Math.max(sw.v.x0, a.ap.dpeakTime + z.dt[0]), Math.min(end, a.ap.dpeakTime + z.dt[1])]);
      setYr({
        v: z.v ? [z.v[0] + ref0(), z.v[1] + ref0()] : null,
        d1: z.d1 ? [z.d1[0] * a.ap.maxDvdt_Vps, z.d1[1] * a.ap.maxDvdt_Vps] : null,
        d2: z.d2, d3: z.d3,
      });
      setKept0(true);
    } else {
      setView(home());
      setYr({});
      setKept0(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apKey, a]);
  // read ahead while the person looks: the next sweep with APs, then the next record's AP counts
  useEffect(() => {
    if (!p.active || !cell || !reading || !sw) return;
    const cancels: (() => void)[] = [];
    const j = counts.findIndex((c, i) => i > si && c.aps > 0);
    if (j >= 0 && !hasSweep(cell, j, reading, s.ap)) cancels.push(whenIdle(() => void sweepOf(cell, j, reading, s.ap)));
    const next = p.cells[p.ci + 1];
    const rn = next ? p.readingOf(next) : null;
    if (next && isReading(rn)) {
      const ahead = () => {
        const r0 = rheobaseIn(countsFrom(summaryOf(next, rn, s.ap)), s.rheobase).sweep;
        if (!hasSweep(next, r0, rn, s.ap)) cancels.push(whenIdle(() => void sweepOf(next, r0, rn, s.ap)));
      };
      if (!hasSummary(next, rn, s.ap)) cancels.push(whenIdle(ahead));
      else ahead();
    }
    return () => cancels.forEach((c) => c());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.active, cell, reading, sw, counts]);
  const goHome = () => {
    zooms.current.delete(shapeKey);
    setView(home());
    setYr({});
    setKept0(false);
  };

  const nSweeps = cell?.sweeps.length ?? 0;
  const goSweep = (i: number) => {
    if (i < 0 || i >= nSweeps) return;
    setSi(i);
    setK(0);
  };
  const nextAp = (dir: 1 | -1) => {
    if (!sw) return;
    const n = sw.crossings.length;
    if (dir === 1 && kk + 1 < n) return setK(kk + 1);
    if (dir === -1 && kk > 0) return setK(kk - 1);
    const j = firstWithAps(si + dir, dir);
    if (j < 0) return setMsg(dir === 1 ? "no later sweep has an AP (] for the next record)" : "no earlier sweep has an AP");
    setSi(j);
    setK(dir === 1 ? 0 : Math.max(0, counts[j].aps - 1));
  };
  /** On to the next AP that needs attention and is not in the list yet: this record from the AP after this one, then
   *  the records after it. Stops after 4 s of searching and says how far it got. */
  const nextAttention = () => {
    if (!cell || !sw) return;
    const t0 = performance.now();
    let looked = 0;
    for (let c = p.ci; c < p.cells.length; c++) {
      const cc = p.cells[c];
      const r0 = p.readingOf(cc);
      if (!isReading(r0)) continue;
      const shaC = fileIdOf(cc);
      const recC = cc.manifest.name.replace(/_icephys$/, "");
      const cn = c === p.ci ? counts : countsFrom(summaryOf(cc, r0, s.ap));
      for (let j = c === p.ci ? si : 0; j < cn.length; j++) {
        if (!cn[j].aps) continue;
        const w: InspectSweep | null = c === p.ci && j === si ? sw : sweepOf(cc, j, r0, s.ap);
        if (!w) continue;
        for (let q = c === p.ci && j === si ? kk + 1 : 0; q < w.crossings.length; q++) {
          looked++;
          if (decided.has([shaC, recC, String(j), String(q + 1)].join("|"))) continue;
          const x = inspectAp(w, q, s);
          if (!x) continue;
          const why = attentionOf(x, s, tol, minConf);
          if (!why.length) continue;
          if (c === p.ci) (setSi(j), setK(q));
          else ((pending.current = { rec: recC, si: j, k: q }), p.onRecord(c));
          setMsg(`Needs attention (${looked} APs looked at): ${why.join("; ")}`);
          return;
        }
        if (performance.now() - t0 > 4000) return setMsg(`Searched ${looked} APs for 4 s up to ${cc.manifest.name} sweep ${j}; press N again to go on.`);
      }
    }
    setMsg(`No AP after this one needs attention (${looked} looked at; spread above ${tol} mV, a method with none, a flag or low confidence; APs in the list skipped).`);
  };

  const record = (): ApRecord | null => {
    if (!cell || !sw || !a || !reading) return null;
    const r = apRecord(cell, sw, a, s, reading, ver, p.version.commit ?? null, new Date().toISOString(), { rheobase: rheobase().evoked && rheobase().sweep === sw.index, square: counts[sw.index]?.square ?? null });
    const extra: [string, string][] = [];
    const op = openedShaOf(cell);
    if (op) extra.push(["opened_sha256", op]);
    if (s.method === "ipfx") {
      const x = s.ap.ipfx;
      extra.push(["param: IPFX thresh_frac", String(x.fraction)], ["param: IPFX Bessel filter", x.filter_kHz ? `${x.filter_kHz} kHz` : "none"],
        ["param: IPFX dv_cutoff", `${x.dvCutoff_Vps} V/s`], ["param: IPFX min_height", `${x.minHeight_mV} mV`], ["param: IPFX min_peak", `${x.minPeak_mV} mV`],
        ["param: IPFX max_interval", `${x.maxInterval_s} s`]);
    }
    extra.push(["methods_spread_mV", agree.spread === null ? "" : agree.spread.toFixed(3)]);
    extra.push(["methods_compared", agree.found.map((t) => `${t.method} ${t.v_mV!.toFixed(2)}`).join(", ")]);
    const conf = thr ? confidenceOf(thr) : null;
    if (conf !== null) extra.push(["confidence", conf.toFixed(3)]);
    extra.push(["attention", attention.join("; ")]);
    extra.push(...ampFields(ampOf(cell)));
    extra.push(["amp_settings_reviewed", p.ampReviewed ? (p.ampReviewed(cell) ? "yes" : "no") : ""]);
    extra.push(["rs_MOhm", rs === null ? "" : rs.toFixed(2)]);
    extra.push(["rs_source", rsSource]);
    extra.push(["threshold_corrected_mV", corr.thr === null ? "" : corr.thr.toFixed(3)]);
    extra.push(["peak_corrected_mV", corr.peak === null ? "" : corr.peak.toFixed(3)]);
    extra.push(["correction", "V − I·Rs, with I the stimulus current at that time relative to before the step (the step size within the step, 0 outside it)"]);
    return withFields(r, extra);
  };
  const add = async (how: "fields" | "sentence") => {
    if (target && targetState === "allow") await allow(); // a key or click: the one the browser needs to allow writing
    const r = record();
    if (!r) return;
    setKept((l) => upsert(l, r));
    try {
      await navigator.clipboard.writeText(how === "fields" ? recordText(r) : sentence(r) + "\n");
      setMsg(`Copied ${how === "fields" ? "every field" : "the sentence"}: ${rec} sweep ${sw?.sweepNumber ?? si} AP ${kk + 1}, ${s.method} ${thr?.v_mV == null ? "none" : `${thr.v_mV.toFixed(2)} mV`}. In the list.`);
    } catch (e) {
      setMsg(`In the list; the browser would not copy: ${String(e)}`);
    }
  };
  const copyText = (what: string, text: string) => void navigator.clipboard.writeText(text).then(() => setMsg(`Copied ${what}.`), (e) => setMsg(String(e)));
  const copyMd = () => list.length ? copyText(`the list of ${list.length} as a Markdown table`, markdown(list)) : setMsg("The list is empty.");
  const derivText = () => derivation(list, ver, new Date().toISOString());
  const copyDeriv = () => list.length ? copyText(`the derivation of ${list.length} APs`, derivText()) : setMsg("The list is empty: copy an AP first (C or S).");
  const saveCsv = () => {
    download(`cerebro-aps-${new Date().toLocaleDateString("en-CA")}.csv`, csv(list, csvNotes(list.length)), "text/csv;charset=utf-8");
    if (!others && elsewhere.length === 0) setWritten(kept);
  };

  const live = useRef({ nextAp, nextAttention, goSweep, add, set, copyMd, copyDeriv, goHome, si, ci: p.ci, n: p.cells.length, onRecord: p.onRecord, goRheobase, setHelp, setShowBridge });
  live.current = { nextAp, nextAttention, goSweep, add, set, copyMd, copyDeriv, goHome, si, ci: p.ci, n: p.cells.length, onRecord: p.onRecord, goRheobase, setHelp, setShowBridge };
  useEffect(() => {
    if (!p.active) return;
    const key = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA" || e.metaKey || e.ctrlKey || e.altKey) return;
      const L = live.current;
      const k0 = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      if (k0 === "ArrowRight") L.nextAp(1);
      else if (k0 === "ArrowLeft") L.nextAp(-1);
      else if (k0 === "ArrowDown") L.goSweep(L.si + 1);
      else if (k0 === "ArrowUp") L.goSweep(L.si - 1);
      else if (k0 === "]") L.ci + 1 < L.n && L.onRecord(L.ci + 1);
      else if (k0 === "[") L.ci > 0 && L.onRecord(L.ci - 1);
      else if (k0 >= "1" && k0 <= "9" && Number(k0) <= METHODS.length) L.set({ method: METHODS[Number(k0) - 1] });
      else if (k0 === "c") void L.add("fields");
      else if (k0 === "s") void L.add("sentence");
      else if (k0 === "n") L.nextAttention();
      else if (k0 === "r") L.goRheobase();
      else if (k0 === "b") L.setShowBridge((x) => !x);
      else if (k0 === "m") L.copyMd();
      else if (k0 === "d") L.copyDeriv();
      else if (k0 === "z") L.goHome();
      else if (k0 === "?") L.setHelp((h) => !h);
      else if (k0 === "Escape") L.setHelp(false);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [p.active]);

  // what to draw
  const draw = useMemo(() => {
    if (!sw || !a) return null;
    const vMarks: Mark[] = [];
    const d1Marks: Mark[] = [];
    const d2Marks: Mark[] = [];
    const d3Marks: Mark[] = [];
    for (const t of a.ap.thresholds) {
      if (t.t === null || t.v_mV === null) continue;
      const chosen = t.method === s.method;
      const c = colorOf(t.method);
      const title = METHOD_LABEL[t.method];
      vMarks.push({ t: t.t, v: t.v_mV, color: c, shape: "dot", title });
      d1Marks.push({ t: t.t, v: valueAt(sw.d.sdv, t.t), color: c, shape: "dot", title });
      d2Marks.push({ t: t.t, v: valueAt(sw.d.sddv, t.t), color: c, shape: "dot", title });
      d3Marks.push({ t: t.t, v: valueAt(sw.d.sdddv, t.t), color: c, shape: "dot", title });
      if (chosen) for (const [ms, v] of [[vMarks, t.v_mV], [d1Marks, valueAt(sw.d.sdv, t.t)], [d2Marks, valueAt(sw.d.sddv, t.t)], [d3Marks, valueAt(sw.d.sdddv, t.t)]] as [Mark[], number][]) {
        ms.push({ t: t.t, v, color: c, shape: "ring", title });
        ms.push({ t: t.t, v, color: c, shape: "tick", title });
      }
    }
    const sp = summary[si]?.spikes;
    if (sp) for (let j = 0; j < sp.crossings.length; j++)
      vMarks.push({ t: sp.peakTimes[j], v: sp.peaks_mV[j] + 4, color: CLASS_COLOR[sp.classes[j]], shape: "tick", title: `AP ${j + 1}: ${sp.classes[j]}` },
        { t: sp.peakTimes[j], v: sp.peaks_mV[j] + 4, color: CLASS_COLOR[sp.classes[j]], shape: "dot", title: `AP ${j + 1}: ${sp.classes[j]}` });
    vMarks.push({ t: a.ap.peakTime, v: a.ap.peak_mV, color: a.ap.peak_mV > s.peakFlag_mV ? "--bad" : "--ink", shape: "ring", title: "peak" });
    d1Marks.push({ t: a.ap.dpeakTime, v: a.ap.maxDvdt_Vps, color: "--ink", shape: "ring", title: "dV/dt peak (unsmoothed)" });
    const end = sw.v.x0 + (sw.v.y.length - 1) * sw.v.dx;
    const hline = (y: number, color: string, dash = [6, 4], t1 = sw.v.x0, t2 = end): Curve => ({ t: Float64Array.of(t1, t2), v: Float64Array.of(y, y), color, dash });
    const vCurves: Curve[] = [];
    if (thr?.v_mV != null) vCurves.push(hline(thr.v_mV, colorOf(s.method), [2, 3]));
    // the spread across methods: a bracket from the lowest to the highest threshold, just before the earliest one
    if (agree.spread !== null && agree.lo && agree.hi) {
      const ts = agree.found.map((t) => t.t!);
      const tA = Math.min(...ts), tB = Math.max(...ts);
      const pad = Math.max((tB - tA) * 0.3, 0.0003);
      const x = tA - pad;
      const col = agree.spread > tol ? "--bad" : "--quiet";
      vCurves.push({ t: Float64Array.of(x + pad / 3, x, x, x + pad / 3), v: Float64Array.of(agree.lo.v_mV!, agree.lo.v_mV!, agree.hi.v_mV!, agree.hi.v_mV!), color: col });
      vCurves.push(hline(agree.lo.v_mV!, col, [1, 3], x, tB + pad), hline(agree.hi.v_mV!, col, [1, 3], x, tB + pad));
    }
    if (s.ap.apLevel_mV !== 0) vCurves.push(hline(s.ap.apLevel_mV, "--quiet"));
    const d1Curves: Curve[] = [hline(s.ap.d1Cutoff_Vps, METHOD_COLOR.d1)];
    if (s.ap.methods.frac || s.method === "frac") d1Curves.push(hline(s.ap.fraction * a.ap.maxDvdt_Vps, METHOD_COLOR.frac, [2, 3]));
    const d2Curves: Curve[] = [hline(s.ap.d2Cutoff_Vps2, METHOD_COLOR.d2)];
    // where the backward search stopped
    vMarks.push({ t: a.searchFrom, v: valueAt(sw.v, a.searchFrom) * 1e3, color: "--quiet", shape: "tick", title: "search start" });
    const tr = (y: ArrayLike<number>, color: string, scale = 1, width = 1.3): Trace => ({ y: y as Float32Array, rate: sw.rate, t0: sw.v.x0, scale, color, width });
    // phase plot over the view
    const [t1, t2] = view ?? home() ?? [sw.v.x0, end];
    const i1 = Math.max(0, Math.round((t1 - sw.v.x0) * sw.rate));
    const i2 = Math.min(sw.v.y.length, Math.round((t2 - sw.v.x0) * sw.rate));
    const x = new Float64Array(Math.max(0, i2 - i1)), y = new Float64Array(Math.max(0, i2 - i1));
    for (let i = i1; i < i2; i++) (x[i - i1] = sw.v.y[i] * 1e3), (y[i - i1] = sw.d.sdv.y[i]);
    const points: XYPoint[] = [];
    const lines: XYLine[] = [{ axis: "y", at: s.ap.d1Cutoff_Vps, color: METHOD_COLOR.d1 }];
    for (const t of a.ap.thresholds) {
      if (t.t === null || t.v_mV === null) continue;
      points.push({ x: t.v_mV, y: valueAt(sw.d.sdv, t.t), color: colorOf(t.method), title: METHOD_LABEL[t.method] });
      if (t.method === s.method && t.method !== "d1") lines.push({ axis: "x", at: t.v_mV, color: colorOf(t.method) });
    }
    return {
      v: [tr(sw.v.y, "--accent", 1e3, 1.4)], vMarks, vCurves,
      d1: [tr(sw.d.dv.y, "--quiet", 1, 1), tr(sw.d.sdv.y, "--accent")], d1Marks, d1Curves,
      d2: [tr(sw.d.sddv.y, "--ok")], d2Marks, d2Curves,
      d3: [tr(sw.d.sdddv.y, "--teal")], d3Marks,
      phase: { curves: [{ x, y, color: "--accent", width: 1.3 }], points, lines },
      end,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sw, a, s, view, thr, agree, tol, summary, si]);

  if (!p.active) return null;
  if (!cell) return <div className="card muted">Choose a data folder (step 1).</div>;
  if (!reading) {
    return (
      <div className="card">
        <h2>{rec}</h2>
        <p className="flag">{rd === "leave out" ? "This record is left out." : "This file contradicts itself. Say how to read it (step 1, or the Record view) before its APs can be measured."}</p>
      </div>
    );
  }
  const tMax = draw?.end ?? 1;
  const tMin = sw?.v.x0 ?? 0;
  const [t1, t2] = view ?? home() ?? [tMin, tMax];
  const onView = (x1: number, x2: number) => (setView([x1, x2]), keepZoom({ t: [x1, x2] }), setKept0(false));
  const onY = (which: "v" | "d1" | "d2" | "d3") => (y: [number, number] | null) => (setYr((x) => ({ ...x, [which]: y })), keepZoom({ [which]: y }));
  const r = cell.sweeps[si]?.meta.response;
  const nAps = sw?.crossings.length ?? 0;
  const rheo = rheobase();
  const sumHere = summary[si] ?? null;
  const pvc = peaksVsCurrent(summary);
  const params = sw ? methodParams(s, sw.rate) : [];
  const fileState = !canKeepFile() && !p.folder
    ? <span className="flag">This browser cannot write files as the list grows (Chrome or Edge can): the list is kept in this browser; save it with Save CSV.</span>
    : targetState === "ok" && target ? <span className="ok-text">Written to <strong>{target.label}</strong> as it grows{unsaved ? " (writing…)" : ` (${written?.length ?? 0} rows)`}.</span>
    : targetState === "allow" && target ? <><span className="flag">The list goes to {target.label}: the browser needs one click to allow writing again.</span> <button className="go" onClick={() => void allow()}>Allow</button></>
    : targetState === "error" ? <><span className="bad">Could not write {target?.label}: {targetErr}</span> <button onClick={() => void keepInFile()}>Choose another file…</button></>
    : <span className="flag">Kept in this browser only.</span>;

  return (
    <div className="apinspect" data-inspector>
      <style>{`
        .apinspect .bar { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; margin: 3px 0; }
        .apinspect .bar .grp { display: inline-flex; gap: 3px; align-items: center; padding-right: 8px; border-right: 1px solid var(--line); }
        .apinspect .big { font-size: 20px; font-weight: 700; }
        .apinspect .big2 { font-size: 17px; font-weight: 700; color: var(--ink); }
        .apinspect .cls { color: var(--bg); font-weight: 700; border-radius: 4px; padding: 1px 7px; font-size: 13px; }
        .apinspect .meth button { font-size: 12px; padding: 1px 7px; }
        .apinspect .meth button.on { color: var(--bg); font-weight: 700; }
        .apinspect .meth label { font-size: 11px; margin-left: -2px; margin-right: 4px; }
        .apinspect .apparams { border: 1px solid var(--line); border-left: 3px solid var(--accent); border-radius: 5px; padding: 3px 8px; margin: 4px 0; }
        .apinspect .flags li { color: var(--bad); }
        .apinspect .attn { border-left: 3px solid var(--bad); padding-left: 6px; }
        .apinspect .grid2 { display: grid; grid-template-columns: minmax(0, 2fr) minmax(260px, 1fr); gap: 10px; }
        .apinspect .aplist { overflow: auto; max-height: 30vh; }
        .apinspect .aplist table { border-collapse: collapse; font-size: 11px; }
        .apinspect .aplist th, .apinspect .aplist td { border: 1px solid var(--line); padding: 1px 5px; white-space: nowrap; }
        .apinspect .aplist th { position: sticky; top: 0; background: var(--card); text-align: left; }
        .apinspect .aplist tr.away td { opacity: 0.6; }
        .apinspect kbd { font-size: 11px; border: 1px solid var(--line); border-radius: 3px; padding: 0 3px; }
        .apinspect .keys { font-size: 11px; color: var(--muted); display: flex; flex-wrap: wrap; row-gap: 2px; }
        .apinspect .keys span { margin-right: 9px; white-space: nowrap; }
        .apinspect .ok-text { color: var(--ok); }
        .apinspect .helpbg { position: fixed; inset: 0; background: color-mix(in srgb, var(--bg) 70%, transparent); z-index: 50; display: flex; align-items: center; justify-content: center; }
        .apinspect .help { background: var(--card); border: 1px solid var(--line); border-radius: 8px; padding: 12px 18px; max-width: 720px; box-shadow: 0 8px 30px rgba(0,0,0,.35); }
        .apinspect .help table { width: 100%; border-collapse: collapse; }
        .apinspect .help td { padding: 2px 10px 2px 0; vertical-align: top; font-size: 13px; white-space: normal; border: none; }
        .apinspect .help td:first-child { white-space: nowrap; }
      `}</style>
      {help && (
        <div className="helpbg" onClick={() => setHelp(false)} role="dialog" aria-label="Inspector keys">
          <div className="help" onClick={(e) => e.stopPropagation()}>
            <h3>Keys in the AP inspector</h3>
            <table><tbody>{KEYS.map(([k2, w]) => <tr key={k2}><td><kbd>{k2}</kbd></td><td>{w}</td></tr>)}</tbody></table>
            <p className="sub">Mouse: drag a box on any trace for Igor's zoom menu · shift-drag pans · double-click shows the whole sweep · wheel zooms time. A zoom is kept for APs of the same shape in this record (the half-width class), so the next AP like it opens at the same zoom; <kbd>Z</kbd> forgets it.</p>
            <p className="sub">The list is kept in this browser, keyed by each file's SHA-256, and written to the file named under the list as it grows. Keys do nothing while typing in a field: click the page first.</p>
            <button onClick={() => setHelp(false)}>Close (Esc)</button>
          </div>
        </div>
      )}
      <div className="card">
        <div className="bar">
          <span className="grp"><strong>{rec}</strong> <span className="sub">{cell.manifest.source.file}</span></span>
          <span className="grp">
            <button onClick={() => p.ci > 0 && p.onRecord(p.ci - 1)} title="previous record ([)" aria-label="Previous record">◀ rec</button>
            <button onClick={() => p.ci + 1 < p.cells.length && p.onRecord(p.ci + 1)} title="next record (])" aria-label="Next record">rec ▶</button>
          </span>
          <span className="grp">
            <button onClick={() => goSweep(si - 1)} title="previous sweep (↑)" aria-label="Previous sweep">◀</button>
            <select aria-label="Sweep" value={si} onChange={(e) => goSweep(Number(e.currentTarget.value))}>
              {cell.sweeps.map((x, i) => (
                <option key={i} value={i}>
                  sweep {x.meta.response?.sweepNumber ?? i}{!x.stimulus ? ", no stimulus" : counts[i]?.step_pA != null ? `, ${counts[i].step_pA! > 0 ? "+" : ""}${counts[i].step_pA!.toFixed(0)} pA${counts[i].square === false ? " mean, not square" : ""}${counts[i].step ? `, ${Math.round((counts[i].step!.off - counts[i].step!.on) * 1e3)} ms` : ""}` : ", no step"}, {classSummary(counts[i]?.classes ?? [])}{i === rheo.sweep && rheo.evoked ? " (rheobase)" : counts[i] && counts[i].step_pA! > 0 && counts[i].classes.includes("evoked") && rheobaseExcluded(counts[i], s.rheobase) ? ` (not counted for rheobase: ${rheobaseExcluded(counts[i], s.rheobase)})` : ""}
                </option>
              ))}
            </select>
            <button onClick={() => goSweep(si + 1)} title="next sweep (↓)" aria-label="Next sweep">▶</button>
            <button onClick={goRheobase} title={`first evoked AP of the rheobase sweep (R): ${ruleText(s.rheobase)}`}>rheobase</button>
            <button onClick={() => setShowBridge((x) => !x)} aria-pressed={showBridge} title="bridge view (B)">bridge (B)</button>
          </span>
          <span className="grp">
            <button onClick={() => nextAp(-1)} title="previous AP (←)" aria-label="Previous AP">◀ AP</button>
            <span aria-label="AP position">{nAps ? `AP ${kk + 1} of ${nAps}` : "no AP"}</span>
            <button onClick={() => nextAp(1)} title="next AP (→)" aria-label="Next AP">AP ▶</button>
            <button onClick={nextAttention} title="next AP that needs attention (N)" aria-label="Next AP that needs attention">needs attention ▶</button>
          </span>
          <button onClick={() => setHelp(true)} title="keys (?)" aria-label="Help">?</button>
        </div>
        <div className="bar" aria-label="Rheobase rule">
          <span className="sub">Rheobase (R):</span>
          <label className="num" title="ramps and other changing currents never set rheobase: a ramp's step size is its mean current">
            <input type="checkbox" aria-label="square steps only" checked={s.rheobase.squareOnly} onChange={(e) => set({ rheobase: { ...s.rheobase, squareOnly: e.currentTarget.checked } })} /> square steps only
          </label>
          <label className="num" title="only steps at least this long count, and only an AP within this long after the onset; blank: any length, an AP anywhere in the step">
            window ms{" "}
            <input aria-label="rheobase window ms" type="number" min={1} step={50} style={{ width: 60 }} value={s.rheobase.window_ms ?? ""}
              onChange={(e) => { const v = e.currentTarget.value.trim(); const n = Number(v); set({ rheobase: { ...s.rheobase, window_ms: v === "" || !(n > 0) ? null : n } }); }} />
          </label>
          <span className="sub" aria-label="Rheobase rule in words">
            {ruleText(s.rheobase)}{rheo.evoked ? `: sweep ${cell.sweeps[rheo.sweep]?.meta.response?.sweepNumber ?? rheo.sweep}, ${counts[rheo.sweep]?.step_pA?.toFixed(0)} pA` : ": no sweep qualifies"}
            {(() => { const lo = rheobaseLeftOut(counts, s.rheobase); const parts = Object.entries(lo).map(([w, n]) => `${n} ${w}`); return parts.length ? ` · sweeps with an evoked AP left out: ${parts.join(", ")}` : ""; })()}
          </span>
        </div>
        <div className="keys" aria-label="Keys">{KEYS.map(([k2, w]) => <span key={k2}><kbd>{k2}</kbd> {w.split(/[(:;,]/)[0].trim()}</span>)}</div>
        <div className="bar meth" role="radiogroup" aria-label="Threshold method">
          <span className="sub">Method read:</span>
          {METHODS.map((m, i) => (
            <span key={m} style={{ display: "inline-flex", alignItems: "center" }}>
              <button role="radio" aria-checked={s.method === m} className={s.method === m ? "on" : ""}
                style={s.method === m ? { background: `var(${colorOf(m)})`, borderColor: `var(${colorOf(m)})` } : { color: `var(${colorOf(m)})` }}
                onClick={() => set({ method: m })} title={`key ${i + 1}`}>
                {i + 1} {METHOD_LABEL[m]}
              </button>
              <label title={`compare ${m}: mark it and count it in the spread`}>
                <input type="checkbox" aria-label={`compare ${m}`} checked={s.ap.methods[m] || s.method === m} disabled={s.method === m}
                  onChange={(e) => setS((x) => ({ ...x, ap: { ...x.ap, methods: { ...x.ap.methods, [m]: e.currentTarget.checked } } }))} />
              </label>
            </span>
          ))}
        </div>
        <div className="apparams" aria-label="Threshold settings">
          <label className="num">Preset{" "}
            <select aria-label="Inspector preset" value={s.ap.preset && PRESETS[s.ap.preset] ? s.ap.preset : ""} onChange={(e) => { const q = PRESETS[e.currentTarget.value]; if (q) setS((x) => ({ ...x, ap: structuredClone(q) })); }}>
              <option value="">(edited)</option>
              {Object.keys(PRESETS).map((x) => <option key={x} value={x}>{x}</option>)}
            </select>
          </label>
          <N label="d1 cutoff V/s" value={s.ap.d1Cutoff_Vps} onChange={(v) => setAp({ d1Cutoff_Vps: v })} />
          <N label="d2 cutoff V/s²" value={s.ap.d2Cutoff_Vps2} step={500} width={80} onChange={(v) => setAp({ d2Cutoff_Vps2: v })} />
          <N label="fraction" value={s.ap.fraction} step={0.01} onChange={(v) => setAp({ fraction: v })} />
          <N label="box2way samples" value={s.ap.dsmooth} step={1} width={50} onChange={(v) => setAp({ dsmooth: Math.max(1, Math.round(v)) })}
            title="Igor's dsmooth: two boxcars in opposite directions after each derivative" />
          <span className="sub">{sw ? `= ${((s.ap.dsmooth / sw.rate) * 1e3).toPrecision(3)} ms at ${sw.rate / 1000} kHz` : ""}</span>
          <N label="d2max/d3max window ms" value={s.ap.maxWindow_ms} onChange={(v) => setAp({ maxWindow_ms: v })} />
          {(s.ap.methods.ipfx || s.method === "ipfx") && (
            <>
              <span className="sub" data-ipfx-credit>IPFX method: ported from the Allen Institute’s IPFX 2.1.2 (© 2018 Allen Institute), under the <a href="/LICENSE.txt" target="_blank" rel="noopener">Allen Institute Software License</a></span>
              <N label="IPFX fraction" value={s.ap.ipfx.fraction} step={0.01} onChange={(v) => setAp({ ipfx: { ...s.ap.ipfx, fraction: v } })} />
              <N label="IPFX Bessel kHz" value={s.ap.ipfx.filter_kHz} width={50} onChange={(v) => setAp({ ipfx: { ...s.ap.ipfx, filter_kHz: Math.max(0, v) } })}
                title="IPFX refuses a filter at or above the Nyquist frequency: its 10 kHz default does not run at 20 kHz" />
              <N label="IPFX spike V/s" value={s.ap.ipfx.dvCutoff_Vps} width={50} onChange={(v) => setAp({ ipfx: { ...s.ap.ipfx, dvCutoff_Vps: v } })} />
            </>
          )}
          <label className="num">Search back to{" "}
            <select aria-label="Search back to" value={s.search} onChange={(e) => set({ search: e.currentTarget.value as InspectSettings["search"] })}>
              {SEARCH_FROM.map((x) => <option key={x} value={x}>{SEARCH_LABEL[x]}</option>)}
            </select>
          </label>
          {s.search === "fixed" && <N label="ms before dV/dt peak" value={s.searchFixed_ms} onChange={(v) => set({ searchFixed_ms: Math.max(0, v) })} />}
          <N label="AP level mV" value={s.ap.apLevel_mV} onChange={(v) => setAp({ apLevel_mV: v })} />
          <N label="window ms before" value={s.ap.front_ms} onChange={(v) => setAp({ front_ms: v })} width={50} />
          <N label="after" value={s.ap.back_ms} onChange={(v) => setAp({ back_ms: v })} width={50} />
          <label className="num" title="Igor does not clip: a taller AP within the window after the crossing can be taken for this one">
            <input type="checkbox" checked={s.clip} onChange={(e) => set({ clip: e.currentTarget.checked })} /> clip at neighbouring APs
          </label>
          <N label="onset guard ms" value={s.ap.onsetGuard_ms} onChange={(v) => setAp({ onsetGuard_ms: v })} width={50} />
          <N label="flag peak above mV" value={s.peakFlag_mV} onChange={(v) => set({ peakFlag_mV: v })} width={55} />
          <N label="attention: spread above mV" aria="attention spread mV" value={tol} onChange={(v) => setTol(Math.max(0, v))} width={50}
            title="N stops at an AP whose methods spread wider than this (or that is flagged, or where a method finds none)" />
          <N label="view before ms" value={s.viewBefore_ms} onChange={(v) => set({ viewBefore_ms: v })} width={50} />
          <N label="after ms" value={s.viewAfter_ms} onChange={(v) => set({ viewAfter_ms: v })} width={50} />
          <button onClick={() => setS(inspectSettings(p.pageSettings ?? PRESETS["Lab, other cells (2 V/s)"]))} title="back to the page's settings, or the 2 V/s preset">Reset</button>
        </div>
        {a && thr && (
          <div className="bar">
            <span className="cls" style={{ background: `var(${CLASS_COLOR[a.cls]})` }} aria-label="Spike class" title={`AP ${kk + 1}: ${a.cls}`}>{CLASS_LETTER[a.cls]} · {a.cls}</span>
            <span className="big" style={{ color: `var(${colorOf(s.method)})` }} aria-label="Threshold">
              {thr.v_mV === null ? "no threshold" : `${thr.v_mV.toFixed(2)} mV`}
            </span>
            {corr.thr !== null && thr.v_mV !== null && (
              <span className="big2" aria-label="Corrected threshold" title="V_thr − I(t_thr)·Rs">
                {corr.thr.toFixed(2)} mV <span className="sub">− I·Rs ({(a.iThr * 1e12).toFixed(0)} pA × {rs!.toFixed(1)} MΩ)</span>
              </span>
            )}
            <span className="sub">
              {METHOD_LABEL[s.method]} · at {thr.t === null ? "—" : `${thr.t.toFixed(5)} s`} · peak {a.ap.peak_mV.toFixed(1)} mV at {a.ap.peakTime.toFixed(5)} s · dV/dt max {a.ap.maxDvdt_Vps.toFixed(0)} V/s · half-width {a.ap.halfWidth_ms?.toFixed(3) ?? "—"} ms · {sw?.rate} Hz · {r?.unit}, conversion {r?.conversion}
            </span>
            <button className="go" onClick={() => void add("fields")} style={{ fontWeight: 700 }} aria-label="Copy threshold">Copy threshold (C)</button>
            <button onClick={() => void add("sentence")} aria-label="Copy sentence">Copy as a sentence (S)</button>
            {inList.length > 0 && <span className="ok-text" aria-label="In the list">✓ in the list by {inList.map((x) => get(x, "method")).join(", ")}</span>}
          </div>
        )}
        {a && (
          <div className="bar rsbar" aria-label="Series resistance">
            <label className="num" title="Rs for V − I·Rs: starts at this record's median onset jump (bridge view, B); type another, or clear it for none">
              Rs MΩ{" "}
              <input type="number" aria-label="Rs MOhm" step="any" style={{ width: 70 }} value={rs === null ? "" : Number(rs.toFixed(2))}
                onChange={(e) => { const t = e.currentTarget.value; const v = Number(t); setRsHand((x) => ({ ...x, [rec]: t === "" ? null : Number.isFinite(v) ? v : (x[rec] ?? null) })); }} />
            </label>
            <span className="sub" aria-label="Rs source">{rs === null ? "Rs: none (no spike-free hyperpolarising sweep to measure); no corrected values" : `Rs ${rs.toFixed(1)} MΩ: ${rsSource}`}</span>
            {rsByHand && <button onClick={() => setRsHand((x) => { const y = { ...x }; delete y[rec]; return y; })} title="back to the median onset jump">median jump{rsAuto === null ? " (none)" : ` ${rsAuto.toFixed(1)}`}</button>}
            <span className="sub" aria-label="Current at threshold">
              step {sw?.stepFound ? `${sw.step.amp > 0 ? "+" : ""}${(sw.step.amp * 1e12).toFixed(0)} pA` : cell.sweeps[si]?.stimulus ? "none" : "none (no stimulus)"} · I at threshold {(a.iThr * 1e12).toFixed(0)} pA · peak {a.ap.peak_mV.toFixed(1)} mV{corr.peak !== null ? `, corrected ${corr.peak.toFixed(1)} mV (I ${(a.iPeak * 1e12).toFixed(0)} pA)` : ""}
            </span>
            <span className="sub">{sumHere ? classSummary(sumHere.spikes.classes) : ""}</span>
          </div>
        )}
        {a && cell && (
          <AmpReview compact cell={cell} reviewed={p.ampReviewed?.(cell) ?? false} onReviewed={(v) => p.onAmpReviewed?.(cell, v)} rsMeasured={rsAuto} />
        )}
        {a && (
          <p className="legend" aria-label="Method agreement">
            <strong style={{ color: agree.spread !== null && agree.spread > tol ? "var(--bad)" : undefined }}>
              {agree.spread === null ? "one method only" : `spread ${agree.spread.toFixed(1)} mV`}
            </strong>{" "}
            {agree.spread !== null && <span className="sub">({agree.lo!.method} {agree.lo!.v_mV!.toFixed(1)} … {agree.hi!.method} {agree.hi!.v_mV!.toFixed(1)}) </span>}
            {a.ap.thresholds.map((t) => {
              const c = confidenceOf(t);
              const d = thr?.v_mV != null && t.v_mV !== null && t.method !== s.method ? t.v_mV - thr.v_mV : null;
              return (
                <span key={t.method} style={{ color: `var(${colorOf(t.method)})`, fontWeight: t.method === s.method ? 700 : 400 }} title={t.note || METHOD_LABEL[t.method]}>
                  ● {t.method} {t.v_mV === null ? "none" : `${t.v_mV.toFixed(2)} mV`}{d !== null ? ` (${Math.abs(d) < 0.05 ? "±0.0" : `${d > 0 ? "+" : ""}${d.toFixed(1)}`})` : ""}{c !== null ? ` · conf ${c.toFixed(2)}` : ""}
                </span>
              );
            })}
            <span className="sub">{apIgorStatus(s, kk)}</span>
          </p>
        )}
        {attention.length > 0 && <p className="sub attn" aria-label="Attention">Needs attention: {attention.join("; ")}</p>}
        {a && a.flags.length > 0 && <ul className="todo flags" aria-label="AP flags">{a.flags.map((f) => <li key={f}>{f}</li>)}</ul>}
        {sw && !nAps && <p className="flag">No AP crosses {s.ap.apLevel_mV} mV {sw.stepFound ? "during this sweep's step" : "in this sweep"}.</p>}
        {msg && <p className="sub" aria-live="polite" aria-label="Message">{msg}</p>}
        <p className="sub">{params.map(([k2, v]) => `${k2}: ${v}`).join(" · ")}</p>
      </div>

      {showBridge && <BridgeView bridge={bridge} summary={summary} skipped={summary.flatMap((x) => (x?.bridgeSkip ? [`sweep ${x.sweepNumber ?? x.index} (${x.step_pA?.toFixed(0)} pA): ${x.bridgeSkip}`] : []))} />}
      {draw && sw && (
        <div className="card grid2">
          <div>
            <p className="sub">Vm, mV · dots: every method's threshold · dotted: the {s.method} threshold · bracket: the spread across methods{agree.spread !== null && agree.spread > tol ? <span className="bad"> (above {tol} mV)</span> : null} · ring: peak{a && a.ap.peak_mV > s.peakFlag_mV ? <span className="bad"> (above +{s.peakFlag_mV} mV)</span> : null}{kept0 ? <span> · zoom kept from the last AP of this shape (<kbd>Z</kbd>: this AP's own view)</span> : null}</p>
            <TracePanel label="inspect membrane potential" unit="mV" height={260} traces={draw.v} marks={draw.vMarks} curves={draw.vCurves}
              t1={t1} t2={t2} tMin={tMin} tMax={tMax} onView={onView} y={yr.v ?? null} onY={onY("v")} />
            <p className="sub">dV/dt, V/s · grey: unsmoothed · blue: box2way {s.ap.dsmooth} · line: d1 cutoff {s.ap.d1Cutoff_Vps} V/s{s.ap.methods.frac || s.method === "frac" ? ` · dotted: ${s.ap.fraction} of peak` : ""}</p>
            <TracePanel label="inspect dV/dt" unit="V/s" height={170} traces={draw.d1} marks={draw.d1Marks} curves={draw.d1Curves}
              t1={t1} t2={t2} tMin={tMin} tMax={tMax} onView={onView} y={yr.d1 ?? null} onY={onY("d1")} />
            <p className="sub">d2V/dt2, V/s², box2way {s.ap.dsmooth} of the unsmoothed dV/dt's derivative · line: d2 cutoff {s.ap.d2Cutoff_Vps2} V/s²{" "}
              <label><input type="checkbox" checked={showD3} onChange={(e) => setShowD3(e.currentTarget.checked)} /> show d3V/dt3</label>
            </p>
            <TracePanel label="inspect d2V/dt2" unit="V/s²" height={170} traces={draw.d2} marks={draw.d2Marks} curves={draw.d2Curves}
              t1={t1} t2={t2} tMin={tMin} tMax={tMax} onView={onView} y={yr.d2 ?? null} onY={onY("d2")} />
            {showD3 && (
              <TracePanel label="inspect d3V/dt3" unit="V/s³" height={140} traces={draw.d3} marks={draw.d3Marks}
                t1={t1} t2={t2} tMin={tMin} tMax={tMax} onView={onView} y={yr.d3 ?? null} onY={onY("d3")} />
            )}
            <p className="sub">One time axis for all. Drag a box for Igor's zoom menu · shift-drag pans · double-click shows the whole sweep · <kbd>Z</kbd> back to the AP.</p>
          </div>
          <div>
            <p className="sub">Phase plot over the view: dV/dt (box2way {s.ap.dsmooth}) against Vm</p>
            <XYPanel label="inspect phase plot" xUnit="mV" yUnit="V/s" height={330} curves={draw.phase.curves} points={draw.phase.points} lines={draw.phase.lines} />
            <PeakVsCurrent points={pvc} rs={rs} corrected={peakCorr} onCorrected={setPeakCorr} fit={fitLine}
              here={a && a.cls === "evoked" && sw ? { step_pA: sw.step.amp * 1e12, peak_mV: a.ap.peak_mV, label: `this AP (sweep ${sw.sweepNumber ?? sw.index}, AP ${kk + 1})` } : null} />
          </div>
        </div>
      )}

      <div className="card" data-aplist>
        <h3>APs examined <span className="sub" aria-label="List count">{list.length} from the files open · one row per AP and method; copying the same AP by the same method again replaces its row</span></h3>
        <p className="sub" aria-label="List file">{fileState} {canKeepFile() && targetState !== "ok" && <button onClick={() => void keepInFile()} aria-label="Keep the list in a file">Keep the list in a file…</button>}{canKeepFile() && targetState === "ok" && <button onClick={() => void keepInFile()}>Another file…</button>}{!keepOk && <span className="bad"> The browser would not keep the list (private window, or full): keep it in a file.</span>}</p>
        <div className="bar">
          <button disabled={!list.length} onClick={() => copyText(`the list of ${list.length} as TSV`, tsv(list))} aria-label="Copy list">Copy TSV</button>
          <button disabled={!list.length} onClick={() => copyText(`the list of ${list.length} as CSV`, csv(list, csvNotes(list.length)))} aria-label="Copy list as CSV">Copy CSV</button>
          <button disabled={!list.length} onClick={copyMd} aria-label="Copy list as Markdown">Copy Markdown (M)</button>
          <button disabled={!list.length} onClick={copyDeriv} aria-label="Copy derivation" style={{ fontWeight: 700 }}>Export the derivation (D)</button>
          <button disabled={!list.length} onClick={() => download(`cerebro-ap-derivation-${new Date().toLocaleDateString("en-CA")}.txt`, derivText(), "text/plain;charset=utf-8")} aria-label="Save derivation">Save derivation .txt</button>
          <button disabled={!list.length} onClick={saveCsv} aria-label="Save list as CSV">Save CSV</button>
          <label className="num" title="A CSV this page wrote, or the list file: its rows are added to the list">Load a list… <input type="file" accept=".csv,text/csv" aria-label="Load a list" onChange={(e) => void loadFile(e.currentTarget.files?.[0])} /></label>
          <button disabled={!list.length} className="danger" onClick={() => window.confirm(`Clear the ${list.length} rows shown? (They stay in ${target?.label ?? "no file"} until it is next written.)`) && setKept((l) => l.filter((x) => !list.includes(x)))}>Clear</button>
        </div>
        {elsewhere.length > 0 && (
          <p className="sub" aria-label="Rows from other files">
            {elsewhere.length} more rows in this browser are from {elsewhereFiles.length} file{elsewhereFiles.length === 1 ? "" : "s"} not open ({elsewhereFiles.slice(0, 4).join(", ")}{elsewhereFiles.length > 4 ? ", …" : ""}): kept, written to the list file, and left out of what is shown and copied.{" "}
            <label><input type="checkbox" checked={others} onChange={(e) => setOthers(e.currentTarget.checked)} /> show and copy them too</label>{" "}
            <button className="danger" onClick={() => window.confirm(`Forget the ${elsewhere.length} rows from files not open?`) && setKept((l) => l.filter(isOpen))}>Forget them</button>
          </p>
        )}
        {list.length > 0 && (
          <div className="aplist">
            <table>
              <thead><tr><th></th>{concise(list).head.map((h) => <th key={h}>{h}</th>)}</tr></thead>
              <tbody>
                {list.map((x) => {
                  const c = concise([x]).rows[0];
                  return (
                    <tr key={rowKey(x)} className={isOpen(x) ? undefined : "away"} title={isOpen(x) ? sentence(x) : `from a file not open: ${get(x, "file")}`}>
                      <td><button onClick={() => setKept((l) => l.filter((y) => y !== x))} title="remove this row" aria-label="Remove row">×</button></td>
                      {c.map((v, j) => <td key={j} className={j === c.length - 1 && v ? "bad" : undefined}>{v}</td>)}
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <p className="sub">The CSV, TSV and the list file carry every field: {(tsv(list).split("\n")[0] ?? "").split("\t").length} columns, from the file, its SHA-256 and its units as stored to the method's parameters and the cerebro version. Hover a row for its sentence.</p>
          </div>
        )}
      </div>
    </div>
  );
}

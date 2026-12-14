// The smart-concatenate page: choose which of a cell's detected series to join,
// see the events on one time axis with the gaps between series marked, count
// them in bins, and save the cell's spike file.
//
// Igor's panel (JP_smartConcInt_vAGG.ipf) has a list of series to select, the
// cut-out events drawn against time with the gaps as green bars, a histogram
// whose bins are highlighted where they meet a gap, and "Before", "After",
// "Bin" and "Gap size" settings. Those are here. Its shuffle, burst-window and
// cluster parts are not.
//
// t = 0 is the series confirmed on the Collector page, so that series cannot
// be left out here.

import { useEffect, useMemo, useRef, useState } from "react";
import { hms, unitsOf, type CellPlan, type RecordingUnit } from "../core/collect.ts";
import { binEvents, cutEvents, cutWindow, type CutWindow, type EventCut } from "../core/concView.ts";
import { cellSpikeFile, type DetectedSeries } from "../core/exportCell.ts";
import { readTraceAsIgorWave, type HekaFile } from "../core/heka.ts";
import { reviewedEvents } from "../core/review.ts";
import { smartConc } from "../core/smartConc.ts";
import type { ByteSource } from "../core/bytes.ts";
import { sha256Source } from "../core/sha256.ts";
import { buildSpikeFile, nextRevision, parseSpikeFile, seriesDropped, serializeSpikeFile, spikeFileName } from "../core/spikeFile.ts";
import { partDir, type DataFolder } from "./dataFolder.ts";
import { currentVersion } from "./appVersion.ts";
import { CellNote, noteKey, type Notes } from "./CellNote.tsx";
import { pairingsOf, usePairing } from "./pairingTable.ts";
import { isAnotherCells } from "../core/pairing.ts";
import { TimeCanvas, type DrawArea } from "./TimeCanvas.tsx";
import { CalciumView, type LeftOutSeries, type PlacedEnvelope } from "./CalciumView.tsx";
import { minMaxEnvelope, type Envelope } from "../core/envelope.ts";
import type { CellAsSaved } from "../core/klab.ts";

/** How much trace is kept on either side of each event, s. The view can be narrower, not wider. */
const REACH_S = 0.02;
/** The calcium view's continuous trace keeps each series' lowest and highest sample over this long, s. */
const ENVELOPE_S = 0.005;
/** A gap before a series longer than this is pointed out, s. */
const LONG_GAP_S = 600;

/** Recordings already fingerprinted in this visit: a recording does not change while it is open. */
const HASHED = new WeakMap<ByteSource, Promise<string>>();
function recordingHash(src: ByteSource, onProgress: (fraction: number) => void): Promise<string> {
  let h = HASHED.get(src);
  if (!h) {
    h = sha256Source(src, onProgress);
    HASHED.set(src, h);
    h.catch(() => HASHED.delete(src));
  }
  return h;
}

type Results = Readonly<Record<string, DetectedSeries | undefined>>;

interface CutSet {
  /** What the cuts were made from; a new detection or review makes them stale. */
  events: DetectedSeries["events"];
  review: DetectedSeries["review"];
  x0: number;
  dx: number;
  cuts: EventCut[];
  /** The whole series as lows and highs, for the calcium view's continuous trace. */
  env: Envelope;
}

/** The series of a cell that are joined, given the ones a person left out. */
export function joinedUnits(cell: CellPlan, results: Results, leftOut: ReadonlySet<string>): RecordingUnit[] {
  return cell.units.filter((u, i) => results[u.wave] && (i === cell.zero || !leftOut.has(u.wave)));
}

/** The cell as it is saved: only the joined series, the others recorded as left out with the reason. */
export function cellAsJoined(cell: CellPlan, results: Results, leftOut: ReadonlySet<string>): CellPlan {
  const units = joinedUnits(cell, results, leftOut);
  const dropped = cell.units.filter((u) => !units.includes(u)).map((u) => ({
    series: u.series.index, wave: u.wave, label: u.series.label,
    reason: results[u.wave] ? "left out on the smart-concatenate page" : "not detected",
  }));
  return { ...cell, units, leftOut: [...(cell.leftOut ?? []), ...dropped] };
}

const num = (text: string, fallback: number, min: number, max: number) => {
  const v = Number(text);
  return text.trim() !== "" && Number.isFinite(v) && v >= min && v <= max ? v : fallback;
};

export function SmartConc(props: {
  cells: CellPlan[];
  files: Map<string, HekaFile>;
  results: Results;
  reviewer: string;
  onBack: () => void;
  /** Back to the cell list, offered once the files are saved. */
  onNextCell?: () => void;
  /** The data folder, when one is open: spike files go to its spikes folder with no dialog. */
  folder?: DataFolder | null;
  /** Told the cells whose files were just saved. */
  onSaved?: (cells: string[]) => void;
  /** The notes on the cells (CellNote.tsx): shown beside each cell and written into its file. */
  notes?: Notes;
  onNote?: (key: string, text: string) => void;
}) {
  const { cells, results } = props;
  const pairing = usePairing();
  const [current, setCurrent] = useState(0);
  const [leftOut, setLeftOut] = useState<ReadonlySet<string>>(new Set());
  const [beforeText, setBeforeText] = useState("1");
  const [afterText, setAfterText] = useState("1");
  const [binText, setBinText] = useState("120");
  const [gapText, setGapText] = useState("0.0001");
  const [view, setView] = useState<[number, number] | null>(null);
  const [cutSets, setCutSets] = useState<Record<string, CutSet>>({});
  const [cutting, setCutting] = useState<string | null>(null);
  const [saved, setSaved] = useState<string[]>([]);
  /** When and where the last save went, in words. */
  const [savedAt, setSavedAt] = useState("");
  const [saveProblem, setSaveProblem] = useState<string | null>(null);
  /** A save stopped because it would replace a file holding other series (another cell's, usually): what it would drop. */
  const [replaceWarning, setReplaceWarning] = useState<string[] | null>(null);
  /** While a recording's SHA-256 is worked out before saving: which, and how far. */
  const [hashing, setHashing] = useState<string | null>(null);
  const busy = useRef(false);

  const cell: CellPlan | undefined = cells[Math.min(current, cells.length - 1)];
  const zeroUnit = cell?.units[cell.zero];
  const zeroDetected = !!zeroUnit && !!results[zeroUnit.wave];
  const units = useMemo(() => (cell && zeroDetected ? joinedUnits(cell, results, leftOut) : []), [cell, zeroDetected, results, leftOut]);

  const conc = useMemo(() => {
    if (units.length === 0) return null;
    return smartConc(units.map((u) => {
      const r = results[u.wave]!;
      return { name: u.wave, start: u.start, duration: u.duration, peakTimes: reviewedEvents(r.events, r.review).map((e) => e.peakTime) };
    }));
  }, [units, results]);

  // Igor's defaults: 1 ms before and after, 120 s bins, gaps under 0.1 ms not shown
  const before_s = num(beforeText, 1, 0.05, REACH_S * 1000) / 1000;
  const after_s = num(afterText, 1, 0.05, REACH_S * 1000) / 1000;
  const binSize = num(binText, 120, 0.1, 1e6);
  const minGap = num(gapText, 0.0001, 0, 1e9);

  // the view follows the cell and the series joined
  const duration = conc?.duration ?? 0;
  // With an imaging recording drawn (CalciumView), the axis reaches as far as the imaging does, before t = 0 or past the last series.
  const [calciumSpan, setCalciumSpan] = useState<[number, number] | null>(null);
  // Series of this cell that are not joined (left out here or on the cells page, or never detected), placed on the
  // cell's axis by their own start times. The calcium view draws them greyed (Tony, 2026-12-06); nothing else uses them.
  const outUnits = useMemo(() => {
    if (!cell || units.length === 0) return [];
    const t0 = units[0].start;
    const joined = new Set(units.map((u) => u.wave));
    const file = props.files.get(cell.stem);
    const inFile = file ? unitsOf(file, cell.stem) : [];
    const out: { unit: RecordingUnit; reason: string; offset: number }[] = [];
    for (const u of cell.units) {
      if (!joined.has(u.wave)) out.push({ unit: u, reason: results[u.wave] ? "left out on this page" : "not detected", offset: u.start - t0 });
    }
    for (const l of cell.leftOut ?? []) {
      const u = inFile.find((x) => x.wave === l.wave);
      if (u && !joined.has(u.wave) && !out.some((o) => o.unit.wave === u.wave)) out.push({ unit: u, reason: l.reason, offset: u.start - t0 });
    }
    return out.sort((a, b) => a.offset - b.offset);
  }, [cell, units, results, props.files]);
  const [outEnvs, setOutEnvs] = useState<Record<string, Envelope>>({});
  const [outProblem, setOutProblem] = useState<string | null>(null);
  // The axis reaches forward to a series not joined, but not back past t = 0 and the imaging's start: an abandoned
  // run an hour before t = 0 would squeeze the picture to nothing. Series wholly before that are named, not drawn.
  const axisMin = Math.min(0, calciumSpan?.[0] ?? 0);
  const outDrawn = useMemo(() => outUnits.filter((o) => o.offset + o.unit.duration > axisMin), [outUnits, axisMin]);
  const axisMax = Math.max(duration, calciumSpan?.[1] ?? 0, ...(calciumSpan ? outDrawn.map((o) => o.offset + o.unit.duration) : []));
  useEffect(() => setView(null), [cell?.name, duration, axisMin, axisMax]);
  const [t1, t2] = view ?? [axisMin, axisMax > axisMin ? axisMax : axisMin + 1];

  // Cut the events out of each joined series. One series is read at a time and let go.
  useEffect(() => {
    if (busy.current) return;
    const stale = units.find((u) => {
      const r = results[u.wave]!;
      const have = cutSets[u.wave];
      return !have || have.events !== r.events || have.review !== r.review;
    });
    if (!stale) return;
    const file = props.files.get(stale.stem);
    if (!file) {
      setCutting(`The file for ${stale.stem} is no longer open, so its events cannot be drawn.`);
      return;
    }
    busy.current = true;
    const r = results[stale.wave]!;
    setCutting(`Cutting ${r.events.length} events out of series ${stale.series.index}…`);
    readTraceAsIgorWave(file, stale.trace)
      .then((w) => {
        const cuts = cutEvents(w, reviewedEvents(r.events, r.review).map((e) => e.peakTime), REACH_S);
        const env = minMaxEnvelope(w.y, w.x0, w.dx, Math.max(1, Math.round(ENVELOPE_S / w.dx)));
        setCutSets((all) => ({ ...all, [stale.wave]: { events: r.events, review: r.review, x0: w.x0, dx: w.dx, cuts, env } }));
        setCutting(null);
      })
      .catch((e: unknown) => setCutting(`Could not read series ${stale.series.index}: ${e instanceof Error ? e.message : String(e)}`))
      .finally(() => {
        busy.current = false;
      });
  }, [units, results, cutSets, outEnvs, props.files]);

  // The series not joined are read only while an imaging recording is drawn, one at a time, after the joined ones.
  useEffect(() => {
    if (busy.current || !calciumSpan) return;
    if (units.some((u) => !cutSets[u.wave])) return;
    const next = outDrawn.find((o) => !outEnvs[o.unit.wave]);
    if (!next) return;
    const file = props.files.get(next.unit.stem);
    if (!file) {
      setOutProblem(`The file for ${next.unit.stem} is no longer open, so the series left out cannot be drawn.`);
      return;
    }
    busy.current = true;
    readTraceAsIgorWave(file, next.unit.trace)
      .then((w) => {
        const env = minMaxEnvelope(w.y, w.x0, w.dx, Math.max(1, Math.round(ENVELOPE_S / w.dx)));
        setOutEnvs((all) => ({ ...all, [next.unit.wave]: env }));
        setOutProblem(null);
      })
      .catch((e: unknown) => {
        setOutProblem(`Could not read series ${next.unit.series.index}: ${e instanceof Error ? e.message : String(e)}`);
        // an empty envelope, so the others are still read
        setOutEnvs((all) => ({ ...all, [next.unit.wave]: { x0: 0, dt: ENVELOPE_S, min: new Float32Array(0), max: new Float32Array(0) } }));
      })
      .finally(() => {
        busy.current = false;
      });
  }, [calciumSpan, units, cutSets, outDrawn, outEnvs, props.files]);

  // every event on the concatenated axis, at the width asked for
  const drawn = useMemo(() => {
    const out: (CutWindow & { dx: number })[] = [];
    let lo = 0;
    let hi = 0;
    if (!conc) return { windows: out, lo, hi, missing: 0 };
    let missing = 0;
    units.forEach((u, i) => {
      const r = results[u.wave]!;
      const set = cutSets[u.wave];
      if (!set || set.events !== r.events || set.review !== r.review) {
        missing++;
        return;
      }
      if (conc.series[i].nEvents === 0) return; // smart conc dropped them (first peak at exactly 0)
      for (const c of set.cuts) {
        const win = cutWindow(c, set, before_s, after_s);
        if (!win) continue;
        out.push({ ...win, t0: win.t0 + conc.series[i].offset, dx: set.dx });
        if (win.min < lo) lo = win.min;
        if (win.max > hi) hi = win.max;
      }
    });
    return { windows: out, lo, hi, missing };
  }, [conc, units, results, cutSets, before_s, after_s]);

  const bins = useMemo(
    () => (conc ? binEvents(conc.times, conc.duration, binSize, conc.gapStarts, conc.gapEnds, minGap) : null),
    [conc, binSize, minGap],
  );
  const shownGaps = useMemo(
    () => (conc ? conc.gapStarts.map((g, i) => [g, conc.gapEnds[i]] as const).filter(([a, b]) => b - a > 0 && b - a >= minGap) : []),
    [conc, minGap],
  );

  const drawGaps = (a: DrawArea) => {
    a.g.fillStyle = a.color("--flag");
    a.g.globalAlpha = 0.16;
    for (const [gs, ge] of shownGaps) {
      const x = a.X(gs);
      a.g.fillRect(x, 0, Math.max(1, a.X(ge) - x), a.plotH);
    }
    a.g.globalAlpha = 1;
  };

  const drawEvents = (a: DrawArea) => {
    const { g, X, plotH } = a;
    drawGaps(a);
    const pad = 0.05 * (drawn.hi - drawn.lo || 1e-12);
    const lo = drawn.lo - pad;
    const hi = drawn.hi + pad;
    const Y = (v: number) => plotH - ((v - lo) / (hi - lo)) * plotH;
    // where each series starts
    g.fillStyle = a.color("--muted");
    g.strokeStyle = a.color("--line");
    units.forEach((u, i) => {
      const x = X(conc!.series[i].offset);
      g.beginPath();
      g.moveTo(x + 0.5, 0);
      g.lineTo(x + 0.5, plotH);
      g.stroke();
      g.fillText(`series ${u.series.index}`, x + 4, 11);
    });
    g.strokeStyle = a.color("--line");
    g.beginPath();
    g.moveTo(a.left, Y(0));
    g.lineTo(a.left + a.plotW, Y(0));
    g.stroke();
    g.strokeStyle = a.color("--ink");
    g.lineWidth = 1;
    g.beginPath();
    const perPixel = (t2 - t1) / a.plotW;
    for (const w of drawn.windows) {
      const end = w.t0 + (w.y.length - 1) * w.dx;
      if (end < t1 || w.t0 > t2) continue;
      if ((end - w.t0) / perPixel < 3) {
        // too narrow to draw as a curve: its lowest to its highest
        const x = Math.round(X((w.t0 + end) / 2)) + 0.5;
        g.moveTo(x, Y(w.max) - 0.5);
        g.lineTo(x, Y(w.min) + 0.5);
      } else {
        for (let k = 0; k < w.y.length; k++) {
          const x = X(w.t0 + k * w.dx);
          if (k === 0) g.moveTo(x, Y(w.y[k]));
          else g.lineTo(x, Y(w.y[k]));
        }
      }
    }
    g.stroke();
    return { top: `${(hi * 1e12).toPrecision(3)} pA`, bottom: (lo * 1e12).toPrecision(3) };
  };

  const drawBins = (a: DrawArea) => {
    const { g, X, plotH } = a;
    drawGaps(a);
    if (!bins) return { top: "", bottom: "" };
    const most = Math.max(1, ...bins.counts);
    const first = Math.max(0, Math.floor(t1 / bins.binSize_s));
    const last = Math.min(bins.counts.length - 1, Math.floor(t2 / bins.binSize_s));
    for (let i = first; i <= last; i++) {
      const x1 = X(i * bins.binSize_s);
      const x2 = X(Math.min(duration, (i + 1) * bins.binSize_s));
      const wide = Math.max(1, x2 - x1 - (x2 - x1 > 4 ? 1 : 0));
      if (bins.gap[i] === "all") continue; // nothing was recorded: the gap shading says so
      const h = (bins.counts[i] / most) * (plotH - 14);
      g.fillStyle = a.color(bins.gap[i] === "part" ? "--flag" : "--accent");
      g.fillRect(x1, plotH - h, wide, h);
      // a bin that meets a gap is marked along the bottom, so it shows even with no events in it
      if (bins.gap[i] === "part") g.fillRect(x1, plotH - 4, wide, 4);
    }
    return { top: `${most} events`, bottom: "0" };
  };

  const zoom = (k: number) => {
    const mid = (t1 + t2) / 2;
    const half = Math.min(((t2 - t1) * k) / 2, (axisMax - axisMin) / 2);
    const a = Math.max(axisMin, Math.min(mid - half, axisMax - 2 * half));
    setView([a, a + 2 * half]);
  };
  const pan = (f: number) => {
    const span = t2 - t1;
    const a = Math.max(axisMin, Math.min(t1 + f * span, axisMax - span));
    setView([a, a + span]);
  };

  const centreOn = (t: number) => {
    const span = t2 - t1;
    const a = Math.max(axisMin, Math.min(t - span / 2, axisMax - span));
    setView([a, a + span]);
  };
  // an event counts as "the next one" only if it is not already near the middle of the view
  const mid = (t1 + t2) / 2;
  const times = conc?.times;
  let nextEvent: number | undefined;
  let previousEvent: number | undefined;
  if (times) {
    for (let i = 0; i < times.length; i++) {
      const t = times[i];
      if (t > mid + (t2 - t1) * 0.01 && (nextEvent === undefined || t < nextEvent)) nextEvent = t;
      if (t < mid - (t2 - t1) * 0.01 && (previousEvent === undefined || t > previousEvent)) previousEvent = t;
    }
  }

  // --- the calcium view (CalciumView.tsx): what it needs of this cell
  // The cell as it would be saved now, so an imaging file can be checked against it. Built the way the save builds it.
  const [asSaved, setAsSaved] = useState<CellAsSaved | { problem: string } | null>(null);
  useEffect(() => {
    let stale = false;
    if (!cell || !zeroDetected) {
      setAsSaved(cell ? { problem: `series ${zeroUnit?.series.index} is t = 0 and has not been detected.` } : null);
      return;
    }
    (async () => {
      try {
        const joined = cellAsJoined(cell, results, leftOut);
        const file = await buildSpikeFile(cellSpikeFile(joined, results, {
          revision: 0, source: cell.source ?? { file: `${cell.stem}.dat`, bytes: null, version: null }, excluded: joined.leftOut ?? [],
          tool: "cerebro app", commit: null, created: "", reviewer: props.reviewer.trim() || "(not named)", reviewedAt: "",
          pairing: pairing.table ? { rows: pairing.rows, table: pairing.table } : undefined,
        }));
        if (!stale) setAsSaved({ cell: file.cell, sha256: file.sha256, n: file.n, zeroSeries: file.timeZero.series, imaging: file.timeZero.imaging ?? [], gaps: file.gaps });
      } catch (e) {
        if (!stale) setAsSaved({ problem: e instanceof Error ? e.message : String(e) });
      }
    })();
    return () => {
      stale = true;
    };
  }, [cell, zeroDetected, zeroUnit, results, leftOut, pairing, props.reviewer]);

  const envelopes = useMemo<PlacedEnvelope[]>(() => {
    if (!conc) return [];
    return units.flatMap((u, i) => {
      const set = cutSets[u.wave];
      return set ? [{ series: u.series.index, offset: conc.series[i].offset, env: set.env }] : [];
    });
  }, [conc, units, cutSets]);
  const leftOutShown = useMemo<LeftOutSeries[]>(
    () => outUnits.map((o) => ({ series: o.unit.series.index, reason: o.reason, offset: o.offset, duration: o.unit.duration, drawn: outDrawn.includes(o), env: outEnvs[o.unit.wave] ?? null })),
    [outUnits, outDrawn, outEnvs],
  );
  const marks = useMemo(() => {
    const rejected: number[] = [];
    const added: number[] = [];
    if (conc) {
      units.forEach((u, i) => {
        const rv = results[u.wave]?.review;
        if (!rv) return;
        for (const t of rv.rejected) rejected.push(t + conc.series[i].offset);
        for (const e of rv.added) added.push(e.peakTime + conc.series[i].offset);
      });
    }
    return { rejected, added };
  }, [conc, units, results]);

  // --- saving
  const canPickFolder = !!props.folder || (typeof window !== "undefined" && "showDirectoryPicker" in window);
  const readyCells = cells.filter((c) => results[c.units[c.zero]?.wave]);
  const allConfirmed = (c: CellPlan) => joinedUnits(c, results, leftOut).every((u) => results[u.wave]?.review?.confirmed);
  const needsName = props.reviewer.trim() === "" && readyCells.some(allConfirmed);

  /**
   * One spike file per cell, into a folder the user picks. Never overwrites: the next revision is used. A new revision
   * that leaves out series the newest file joins would replace that file for every reader, so the save stops and says
   * so first, unless `replacing` (the person pressed "Save anyway").
   */
  async function saveSpikeFiles(replacing = false) {
    setSaveProblem(null);
    setReplaceWarning(null);
    try {
      type Dir = { keys(): AsyncIterable<string>; getFileHandle(n: string, o?: { create: boolean }): Promise<{ getFile(): Promise<{ text(): Promise<string> }>; createWritable(): Promise<{ write(t: string): Promise<void>; close(): Promise<void> }> }> };
      // what a spike file says, apart from which revision it is and when it was made
      const substance = (text: string, withoutSeriesMarks = false) => {
        const f = JSON.parse(text) as { revision?: number; provenance?: unknown; review?: { at?: unknown }; series?: { confirmed?: boolean }[] };
        delete f.revision;
        delete f.provenance;
        if (f.review) delete f.review.at;
        if (withoutSeriesMarks) for (const s of f.series ?? []) delete s.confirmed;
        return JSON.stringify(f);
      };
      // a file from before each series carried its own "confirmed" says the same through review.reviewed
      const lacksSeriesMarks = (text: string) => !((JSON.parse(text) as { series?: { confirmed?: boolean }[] }).series ?? []).some((s) => s.confirmed !== undefined);
      // with a data folder the files go to its spikes folder; without one, a folder is asked for
      const dir: Dir = props.folder
        ? await partDir(props.folder, "spikes")
        : (await (window as unknown as { showDirectoryPicker(o: { mode: string }): Promise<Dir> }).showDirectoryPicker({ mode: "readwrite" }));
      const names: string[] = [];
      for await (const n of dir.keys()) names.push(n);
      if (!replacing) {
        const warnings: string[] = [];
        for (const c of readyCells) {
          const revision = nextRevision(c.name, names);
          const latest = spikeFileName(c.name, revision - 1);
          if (revision === 1 || !names.includes(latest)) continue;
          const held = JSON.parse(await (await (await dir.getFileHandle(latest)).getFile()).text());
          const saving = joinedUnits(c, results, leftOut).map((u) => u.series.index);
          const d = seriesDropped(held, saving);
          if (d.series.length === 0) continue;
          warnings.push(
            `${latest} joins series ${d.series.join(", ")}${d.imaging.length ? ` (paired with imaging ${d.imaging.join(", ")})` : ""}, ` +
              `which this save of ${c.name} (series ${saving.join(", ")}) leaves out. Saved, it becomes the newest ${c.name} ` +
              `and replaces ${latest} for every reader.`,
          );
        }
        if (warnings.length > 0) {
          setReplaceWarning(warnings);
          return;
        }
      }
      const written: string[] = [];
      // asked now, not taken from when the page loaded: the code under a dev server changes while it runs
      const v = await currentVersion();
      // each recording's SHA-256, so a later check knows it has the same recording; worked out once per file
      const recordingSha = new Map<string, string | null>();
      for (const c of readyCells) {
        if (recordingSha.has(c.stem)) continue;
        const src = props.files.get(c.stem)?.source;
        recordingSha.set(c.stem, src ? await recordingHash(src, (f) => setHashing(`Fingerprinting ${c.stem}.dat (SHA-256): ${Math.round(f * 100)} %`)) : null);
      }
      setHashing(null);
      for (const c of readyCells) {
        const joined = cellAsJoined(c, results, leftOut);
        const revision = nextRevision(c.name, names);
        const file = await buildSpikeFile(cellSpikeFile(joined, results, {
          revision,
          source: { ...(c.source ?? { file: `${c.stem}.dat`, bytes: null, version: null }), sha256: recordingSha.get(c.stem) ?? null },
          excluded: joined.leftOut ?? [],
          tool: "cerebro app", commit: v.commit, version: v, created: new Date().toISOString(),
          note: props.notes?.[noteKey(c)]?.trim() || null,
          reviewer: props.reviewer.trim() || null, reviewedAt: new Date().toISOString(),
          pairing: pairing.table ? { rows: pairing.rows, table: pairing.table } : undefined,
        }));
        const text = serializeSpikeFile(file);
        await parseSpikeFile(text); // what is written must read back intact
        // a cell saved again with nothing changed keeps its revision: no second copy
        if (revision > 1) {
          const latest = spikeFileName(c.name, revision - 1);
          const held = names.includes(latest) ? await (await (await dir.getFileHandle(latest)).getFile()).text() : null;
          const older = held !== null && lacksSeriesMarks(held) && (JSON.parse(held) as { review?: { reviewed?: unknown } }).review?.reviewed === true;
          if (held !== null && substance(held, older) === substance(text, older)) {
            written.push(`${latest} already holds this (${file.n} events); nothing written`);
            continue;
          }
        }
        const name = spikeFileName(c.name, revision);
        const w = await (await dir.getFileHandle(name, { create: true })).createWritable();
        await w.write(text);
        await w.close();
        // Nothing is called saved on the strength of the write alone: the file is opened again from the
        // folder and must hold these events.
        let back: Awaited<ReturnType<typeof parseSpikeFile>>;
        try {
          back = await parseSpikeFile(await (await (await dir.getFileHandle(name)).getFile()).text());
        } catch (e) {
          throw new Error(`${name} was written but could not be read back from the folder (${e instanceof Error ? e.message : String(e)}). ${written.length ? `Before it: ${written.join(", ")}.` : "Nothing is saved."}`);
        }
        if (back.n !== file.n || back.sha256 !== file.sha256 || back.cell !== c.name) {
          throw new Error(`${name} was written, but what the folder holds is not what was saved (${back.n} events against ${file.n}). ${written.length ? `Before it: ${written.join(", ")}.` : ""}`);
        }
        names.push(name);
        written.push(`${name} (${file.n} events)`);
      }
      setSaved(written);
      setSavedAt(`${new Date().toLocaleTimeString()}, in ${props.folder ? `${props.folder.name}/${props.folder.dirs.spikes}` : "the folder chosen"}, each read back from the folder`);
      props.onSaved?.(readyCells.map((c) => c.name));
    } catch (e) {
      setHashing(null);
      if (e instanceof DOMException && e.name === "AbortError") return; // the folder dialog was closed
      setSaveProblem(e instanceof Error ? e.message : String(e));
    }
  }

  /** What the saved file will say about the imaging recording, for one cell; `flag` when a known pairing will not be in it. */
  const imagingText = (c: CellPlan): { text: string; flag: boolean } => {
    // no pairing table at all: pairing is optional, and there is nothing to say about it
    if (!pairing.table) return { text: "", flag: false };
    const rows = pairingsOf(pairing, c.stem);
    // a person's own start table names recordings of any kind; the lab's table names imaging recordings
    const own = pairing.starts.length > 0;
    const named = (r: { slice: string }) => (own ? r.slice : `Imaging ${r.slice}`);
    if (rows.length === 0) return { text: own ? "No row of the pairing table started with a series of this recording, so the file will not name one." : "No settled imaging pairing is known for this recording, so the file will not name an imaging recording.", flag: false };
    const joined = joinedUnits(c, results, leftOut);
    // A recording that holds two cells has an imaging recording for each. One that started with a series of
    // another cell on this page is that cell's to name, and is not this cell's loss.
    const others = cells.filter((o) => o !== c && o.stem === c.stem).flatMap((o) => joinedUnits(o, results, leftOut).map((u) => u.series.index));
    const held = c.units.map((u) => u.series.index);
    const mine = rows.filter((r) => !others.includes(r.triggeredSeries) && !isAnotherCells(r, pairing.sliceRows, c.name, held));
    if (mine.length === 0) return { text: "No imaging recording started with a series of this cell (those of this recording belong to its other cell), so the file will not name one.", flag: false };
    const parts = mine.map((r) => {
      if (joined[0]?.series.index === r.triggeredSeries) return { text: `${named(r)} started with series ${r.triggeredSeries}, which is t = 0: the times are on ${own ? "its" : "the imaging"} clock.`, flag: false };
      if (joined.some((u) => u.series.index === r.triggeredSeries)) return { text: `${named(r)} started with series ${r.triggeredSeries}, after t = 0: the file will give the offset to subtract.`, flag: false };
      return { text: `${named(r)} started with series ${r.triggeredSeries}, which is not among the series joined: the file will carry no pairing for it${own ? "" : ", and interface2 will not read it for that recording"}.`, flag: true };
    });
    return { text: parts.map((p) => p.text).join(" "), flag: parts.some((p) => p.flag) };
  };

  const describe = (c: CellPlan) => {
    const joined = joinedUnits(c, results, leftOut);
    const out = c.units.filter((u) => !joined.includes(u));
    const touched = joined.some((u) => {
      const rv = results[u.wave]?.review;
      return !!rv && (rv.rejected.length > 0 || rv.added.length > 0 || rv.confirmed);
    });
    return `${c.name}: series ${joined.map((u) => u.series.index).join(", ")}` +
      (out.length ? ` (series ${out.map((u) => u.series.index).join(", ")} left out)` : "") +
      `, ${allConfirmed(c) ? "reviewed" : touched ? "partly reviewed, so saved as not reviewed" : "raw detection, not reviewed"}`;
  };

  const flaggedBins = bins ? bins.gap.filter((x) => x === "part").length : 0;

  return (
    <div>
      <section className="card">
        <p className="tools">
          <strong>Join and save</strong>
          <button type="button" onClick={props.onBack}>◀ Detection</button>
          {cells.length > 1 && cells.map((c, i) => (
            <button key={c.name} type="button" className={c === cell ? "on" : undefined} onClick={() => setCurrent(i)}>{c.name}</button>
          ))}
          <span className="sep" />
          <button type="button" className="go" disabled={readyCells.length === 0 || !canPickFolder || needsName} onClick={() => void saveSpikeFiles()}
            title="One spike file per cell: the event times from t = 0 at full precision, with the settings, the series joined and what t = 0 is. Events turned down in review are left out and events added are put in. Saved as the next revision; nothing is replaced.">
            Save {readyCells.length} spike file{readyCells.length === 1 ? "" : "s"} {props.folder ? `to ${props.folder.name}/${props.folder.dirs.spikes}` : "to a folder…"}
          </button>
          {saved.length > 0 && props.onNextCell && <button type="button" className="on" onClick={props.onNextCell}>Next cell ▶</button>}
          {!canPickFolder && <span className="sub">Saving needs Chrome or Edge.</span>}
        </p>
        {needsName && <p className="flag">Name the reviewer on the detection page before saving a confirmed cell.</p>}
        {hashing && <p className="sub" data-hashing>{hashing}</p>}
        {saveProblem && <p className="flag">Not saved: {saveProblem}</p>}
        {replaceWarning && (
          <div className="flag" data-replace-warning role="alert">
            <p><strong>Not saved: this would replace another file.</strong></p>
            <ul>{replaceWarning.map((w) => <li key={w}>{w}</li>)}</ul>
            <p>
              If these series are another cell (a second cell patched into the same recording), go back to <em>1 Cells</em>,
              keep the earlier series ticked, and press <em>New cell</em> at the gap before this cell's first series.
              It is then saved under its own name (the recording's name and that series' number, as 20250101as3 for series 3 of 20250101a), and the
              other file stays as it is. If you mean to replace the file (a series left out on review), save anyway.
            </p>
            <p className="tools">
              <button type="button" onClick={() => setReplaceWarning(null)}>Cancel</button>
              <button type="button" data-save-anyway onClick={() => void saveSpikeFiles(true)}>Save anyway, replacing it</button>
            </p>
          </div>
        )}
        {saved.length > 0 && <p className="ready" data-saved>Saved: {saved.join(", ")}. <span className="sub">At {savedAt}.</span></p>}
        {readyCells.length === 0 ? <p className="sub">Nothing is ready yet.</p> : <ul>{readyCells.map((c) => {
          const im = imagingText(c);
          return (
            <li key={c.name}>
              {describe(c)}. <span className={im.flag ? "flag" : "sub"}>{im.text}</span>
              {props.notes && props.onNote && <CellNote cell={c} notes={props.notes} onNote={props.onNote} />}
            </li>
          );
        })}</ul>}
        {cell && (
          <>
            <p className="sub">
              The series ticked are joined for <strong>{cell.name}</strong>, counted from the start of series {zeroUnit?.series.index} (t = 0, confirmed on the cells page).
            </p>
            <table>
              <thead>
                <tr><th>Join</th><th>Series</th><th>Label</th><th>Starts at</th><th>Length</th><th>Not recorded before it</th><th>Events</th><th>Review</th></tr>
              </thead>
              <tbody>
                {cell.units.map((u, i) => {
                  const r = results[u.wave];
                  const isZero = i === cell.zero;
                  const at = units.indexOf(u);
                  const info = at >= 0 && conc ? conc.series[at] : null;
                  const rv = r?.review;
                  return (
                    <tr key={u.wave} className={info ? undefined : "out"}>
                      <td>
                        <input type="checkbox" aria-label={`Join series ${u.series.index}`} checked={!!info} disabled={!r || isZero || !zeroDetected}
                          onChange={(e) => setLeftOut((s) => {
                            const next = new Set(s);
                            if (e.target.checked) next.delete(u.wave);
                            else next.add(u.wave);
                            return next;
                          })} />
                      </td>
                      <td>series {u.series.index}{isZero ? " (t = 0)" : ""}</td>
                      <td>{u.series.label}</td>
                      <td>{info ? `${info.offset.toFixed(3)} s` : ""}</td>
                      <td>{hms(u.duration)}</td>
                      <td className={info && info.gapBefore > LONG_GAP_S ? "flag" : undefined}>
                        {info && at > 0 ? `${hms(info.gapBefore)}${info.gapBefore > LONG_GAP_S ? ", a long gap" : ""}${info.gapBefore < 0 ? ": overlaps the series before" : ""}` : ""}
                      </td>
                      <td>
                        {!r ? "not detected" : info ? info.nEvents : reviewedEvents(r.events, r.review).length}
                        {r && info && info.nEvents === 0 && reviewedEvents(r.events, r.review).length > 0 ? " (dropped: first peak at exactly 0 s, as in Igor)" : ""}
                      </td>
                      <td>{rv?.confirmed ? "confirmed" : rv && (rv.rejected.length || rv.added.length) ? "changed, not confirmed" : r ? "not reviewed" : ""}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {!zeroDetected && <p className="flag">Series {zeroUnit?.series.index} is t = 0 and has not been detected. Detect it first.</p>}
            {conc && (
              <p className="ready">
                {conc.times.length} events in {hms(conc.duration)} from t = 0: {hms(conc.recDuration)} recorded
                {conc.gapStarts.length > 0 ? `, ${hms(conc.gapDuration)} not recorded in ${conc.gapStarts.length} gap${conc.gapStarts.length === 1 ? "" : "s"}` : ", no gaps"}.
              </p>
            )}
          </>
        )}
      </section>

      {conc && (
        <section className="card">
          <p className="tools" title={`Each event is cut from ${before_s * 1000} ms before its peak to ${after_s * 1000} ms after (up to ${REACH_S * 1000} ms), with the mean of its first 0.5 ms taken off. Shaded stretches were not recorded. Wheel zooms, drag moves; both displays move together.`}>
            <strong>Events against time</strong>
            <button type="button" onClick={() => pan(-0.5)}>◀</button>
            <button type="button" onClick={() => pan(0.5)}>▶</button>
            <button type="button" onClick={() => zoom(0.5)}>Zoom in</button>
            <button type="button" onClick={() => zoom(2)}>Zoom out</button>
            <button type="button" onClick={() => setView(null)}>Whole stream</button>
            <button type="button" disabled={previousEvent === undefined} onClick={() => previousEvent !== undefined && centreOn(previousEvent)}>◀ event</button>
            <button type="button" disabled={nextEvent === undefined} onClick={() => nextEvent !== undefined && centreOn(nextEvent)}>event ▶</button>
            <label className="goto"> Before <input type="text" inputMode="decimal" value={beforeText} onChange={(e) => setBeforeText(e.target.value)} aria-label="Before the peak in ms" /> ms</label>
            <label className="goto"> After <input type="text" inputMode="decimal" value={afterText} onChange={(e) => setAfterText(e.target.value)} aria-label="After the peak in ms" /> ms</label>
            <label className="goto"> Bin <input type="text" inputMode="decimal" value={binText} onChange={(e) => setBinText(e.target.value)} aria-label="Bin size in seconds" /> s</label>
            <label className="goto"> Gap size <input type="text" inputMode="decimal" value={gapText} onChange={(e) => setGapText(e.target.value)} aria-label="Smallest gap shown in seconds" /> s</label>
          </p>
          {cutting && <p className={cutting.startsWith("Cutting") ? "sub" : "flag"}>{cutting.startsWith("Cutting") && <progress aria-label="Cutting events" style={{ width: 70 }} />} {cutting}</p>}
          <TimeCanvas t1={t1} t2={t2} tMin={axisMin} tMax={axisMax} minSpan={0.002} height={200} label="Events against time"
            onView={(a, b) => setView([a, b])} draw={drawEvents} />
          <TimeCanvas t1={t1} t2={t2} tMin={axisMin} tMax={axisMax} minSpan={0.002} height={120} label="Events in bins"
            onView={(a, b) => setView([a, b])} draw={drawBins} />
          {bins && (
            <p className="sub">
              {bins.counts.length} bins of {binSize} s.{" "}
              {flaggedBins > 0
                ? <><span style={{ color: "var(--flag)" }}>■</span> {flaggedBins} bin{flaggedBins === 1 ? " meets" : "s meet"} a gap: part of it was not recorded, so its count is low. </>
                : "No bin meets a gap. "}
              {bins.gap.includes("all") && "Bins wholly inside a gap are left empty. "}
              {drawn.missing > 0 && !cutting && "Some series are still to be cut."}
            </p>
          )}
          <CalciumView cell={asSaved} t1={t1} t2={t2} tMin={axisMin} tMax={axisMax} onView={(a, b) => setView([a, b])} onSpan={setCalciumSpan}
            envelopes={envelopes} pending={units.length - envelopes.length} gaps={shownGaps} leftOut={leftOutShown} leftOutProblem={outProblem} kept={conc.times} rejected={marks.rejected} added={marks.added} />
        </section>
      )}

    </div>
  );
}

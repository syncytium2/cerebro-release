// The detection page: tune settings by eye on two linked displays, then run
// each series in full. Igor's standalone detection panel showed the raw trace
// with its baseline and peak threshold, and the derivative with its threshold,
// and needed a button pressed to recompute. Here the view is detected again on
// every change, and the candidates that were turned down are shown with the
// reason, so a small spike that just missed can be seen.
//
// Once a series has been detected its events are reviewed below the displays
// (ReviewGrid): turned down, restored, added by hand, and the series confirmed.
// Joining the series and saving the cell's file is the next page (SmartConc).

import { useEffect, useMemo, useRef, useState } from "react";
import { maxRiseOf, type AverageAlign } from "../core/average.ts";
import { hms, type CellPlan, type RecordingUnit } from "../core/collect.ts";
import { DECISIONS, derivativeOf, progressStage, type DetectParams, type DetectedEvent } from "../core/detect.ts";
import type { DetectedSeries } from "../core/exportCell.ts";
import { readTraceAsIgorWave, type HekaFile } from "../core/heka.ts";
import { smoothBox, waveStats, x2pnt, type Wave } from "../core/igorOps.ts";
import { compareRuns, previewDetect, type PreviewResult } from "../core/preview.ts";
import { EMPTY_REVIEW, addEventInSeries, averageTags, reviewItems, reviewedEvents, setRejected, toggleAverage, toggleEvent, withAdded, type ReviewItem, type SeriesReview } from "../core/review.ts";
import { SAME_EVENT_S, eventAtTime, mergeSummary, mergeRuns, mergedEvents, parseRunsFile, runTimesInSeries, type SeriesRun, type StoredRun } from "../core/runs.ts";
import { checkRebuilt, checkRecordedTimes, restoreSeries, savedSeriesAverage, savedSeriesTimes, seriesSettings, type RebuiltSeries } from "../core/reload.ts";
import { PARAM_KEYS, paramValue, SETTINGS_FORMAT, SETTINGS_VERSION, diffParams, parseSettings, sampleRateNote, serializeSettings, settingsFromIbt, validateParams, type DetectionSettings } from "../core/settings.ts";
import type { SpikeFile, SpikeFileDetectionRun } from "../core/spikeFile.ts";
import { belowThresholds, burstStarts, scatterPoint, settingsFileName, tunedSettings } from "../core/tune.ts";
import type { DetectReply, DetectRequest } from "./detectWorker.ts";
import { Plot, type PlotMarker } from "./Plot.tsx";
import { parseStartChoice, presetFiles, startFiles, type StartChoice } from "../core/library.ts";
import { readText, rowsWord, writeNew, type DataFolder } from "./dataFolder.ts";
import { currentVersion } from "./appVersion.ts";
import { PRESETS_LISTED, PRESET_NAMES, loadPreset, presetLabel, presetOption } from "./presetLibrary.ts";
import { Fold } from "./Fold.tsx";
import { ReviewGrid, type GridScale } from "./ReviewGrid.tsx";
import { Viewer, inRanges, rangeText, type Measure, type Ranges } from "./Viewer.tsx";
import { useViewerLayers } from "./viewerLayers.tsx";
import { Scatter, type ScatterDot } from "./Scatter.tsx";
import { SeriesSettings, type SettingsCheck } from "./SeriesSettings.tsx";
import { differences, sameParams, sliceFromFile, type SettingsChoice, type SliceSettings } from "../core/sliceSettings.ts";
import { pageFingerprint } from "./pageState.ts";
import { fileProblem } from "../core/fileProblem.ts";

/** What a display draws: the trace as recorded, its smoothed version, or the smoothed in front of the recorded. */
type Layer = "raw" | "smoothed" | "both";
const LAYER_SAYS: Record<Layer, string> = { raw: "as recorded", smoothed: "smoothed", both: "both" };

/** Longest view that is detected live, s. */
const PREVIEW_MAX_S = 60;

const PARAM_LABELS: Record<keyof DetectParams, [string, string]> = {
  preDerivSmooth: ["Smooth before derivative", "points"],
  derivSmooth: ["Smooth derivative", "points"],
  derivThreshold_pA_ms: ["Derivative threshold", "pA/ms"],
  derivMinWidth_ms: ["Rising-phase half width", "ms"],
  windowSearch_ms: ["Peak search window", "ms"],
  sign: ["Direction", "-1 down, 1 up"],
  peakThreshold_pA: ["Peak threshold", "pA"],
  peakSmooth: ["Smooth for peak", "points"],
  areaThreshold_pA_ms: ["Area threshold", "pA·ms, 0 = off"],
  baseOffset_ms: ["Baseline ends before event", "ms"],
  baseDuration_ms: ["Baseline length", "ms"],
  traceDuration_ms: ["Event trace length", "ms"],
  traceOffset_ms: ["Event trace starts before", "ms"],
  followTrough_ms: ["Follow trough past window", "ms, 0 = off (Igor)"],
};

/** The settings as the page lays them out: what finds the event, what measures it, and the rest. */
const PARAM_COLUMNS: { title: string; keys: (keyof DetectParams)[] }[] = [
  { title: "Derivative", keys: ["derivThreshold_pA_ms", "preDerivSmooth", "derivSmooth", "derivMinWidth_ms"] },
  { title: "Amplitude", keys: ["peakThreshold_pA", "peakSmooth", "windowSearch_ms", "followTrough_ms", "baseOffset_ms", "baseDuration_ms", "areaThreshold_pA_ms"] },
  { title: "Other", keys: ["sign", "traceDuration_ms", "traceOffset_ms"] },
];

const REVIEWER_KEY = "cerebro.reviewer";
/** Where the page starts (docs/adr/2026-11-12-973e-the-app-starts-with-lp3-chosen-and-td-as-the-reviewer-and-th.md). Both are shown and can be changed. */
export const DEFAULT_REVIEWER = "td";
export const DEFAULT_PRESET = "lp3.ibt";
function rememberedReviewer(): string {
  try {
    return localStorage.getItem(REVIEWER_KEY) || DEFAULT_REVIEWER;
  } catch {
    return DEFAULT_REVIEWER;
  }
}

/** One colour per run, told apart by colour-blind readers too. */
const RUN_COLORS = ["#3b9ad9", "#e8742a", "#1fb88a", "#d98bb8", "#e6a93a", "#7cc4ee", "#9aa0a8"];
const LOST_COLOR = "var(--bad)";
const GAINED_COLOR = "var(--teal)";
type StepBy = "event" | "burst" | "lost" | "gained";
const STEP_NOUN: Record<StepBy, string> = { event: "event", burst: "burst", lost: "lost", gained: "gained" };

const REASON_COLORS: Record<number, string> = { 0: "var(--quiet)", 1: "var(--quiet)", 2: "var(--flag)", 3: "var(--cell3)", 6: "var(--purple)", 7: "var(--quiet)" };

/** What the review grid (5 rows), the lines of controls and the page bar take of the window's height, px. */
const GRID_AND_CONTROLS_PX = 742;

function useWindowHeight(): number {
  const [h, setH] = useState(() => (typeof window === "undefined" ? 900 : window.innerHeight));
  useEffect(() => {
    const on = () => setH(window.innerHeight);
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, []);
  return h;
}

/** What the settings box holds: the settings chosen, which entry of the list they are, and the values typed over them. */
interface Box {
  preset: DetectionSettings;
  chosen: string;
  text: Record<string, string>;
}
/** The values a box gives; null while one is not a usable number. */
function boxParams(b: Box): DetectParams | null {
  const p = { ...b.preset.params } as Record<string, number>;
  for (const k of PARAM_KEYS) if (b.text[k] !== undefined) p[k] = b.text[k].trim() === "" ? NaN : Number(b.text[k]);
  const out = p as unknown as DetectParams;
  return validateParams(out).length ? null : out;
}
function boxChoice(b: Box): SettingsChoice | null {
  const params = boxParams(b);
  return params ? { presetName: b.preset.name, overrides: Object.fromEntries(diffParams(b.preset.params, params).map((c) => [c.key, c.to])), params } : null;
}
type SliceBox = SliceSettings & { box: Box };
const hhmm = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : null);

export interface SeriesResult {
  events: DetectedEvent[];
  params: DetectParams;
  presetName: string;
  overrides: Partial<Record<keyof DetectParams, number>>;
  crossings: number;
  /** What changed against the run before this one on the same series. */
  lost: number;
  gained: number;
  /** The events themselves, to step through and to draw. */
  lostEvents: DetectedEvent[];
  gainedEvents: DetectedEvent[];
  /** Set when the list is several runs merged: their names and counts, and which runs hold each event. */
  mergedFrom?: { name: string; events: number }[];
  inRun?: Map<number, boolean[]>;
  /** The settings box the series was detected with, and whether those were its slice's settings or its own. */
  box?: Box;
  basis?: "slice" | "own";
}

export function Detection(props: {
  cells: CellPlan[];
  files: Map<string, HekaFile>;
  /** Go on to smart concatenate with the results as reviewed so far, and the reviewer's name. */
  onSmartConc: (results: Record<string, DetectedSeries>, reviewer: string) => void;
  /** Told the results and reviews whenever they change, so the page bar can go on to smart concatenate too. */
  onResults?: (results: Record<string, DetectedSeries>, reviewer: string, asOpened: boolean) => void;
  /** Stored runs that came with the cell from the data folder, and what to say about them. */
  storedRuns?: StoredRun[];
  storedRunsNote?: string | null;
  /**
   * The cell's saved spike file, when a person asked to go on from it: its series are detected
   * again with its settings as the page opens, and its review is put back (core/reload.ts).
   */
  resume?: { file: SpikeFile; name: string };
  /** The data folder, when one is open: its settings files are offered, and settings are saved into it. */
  folder?: DataFolder | null;
  onFolderChanged?: () => void;
}) {
  const units = useMemo(() => props.cells.flatMap((c) => c.units.map((u) => ({ cell: c, unit: u }))), [props.cells]);
  const [current, setCurrent] = useState(0);
  const [wave, setWave] = useState<Wave | null>(null);
  const [loading, setLoading] = useState<string | null>(null);
  const [view, setView] = useState<[number, number]>([0, 1]);
  const [preset, setPreset] = useState<DetectionSettings | null>(null);
  const [text, setText] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [results, setResults] = useState<Record<string, SeriesResult>>({});
  const [running, setRunning] = useState<string | null>(null);
  const [reviews, setReviews] = useState<Record<string, SeriesReview>>({});
  /** A person's word that a series' settings are right, by series; a new detection takes it back. */
  const [checks, setChecks] = useState<Record<string, SettingsCheck>>({});
  /** The whole-series detections run on each series in this review, oldest first. */
  const [runLog, setRunLog] = useState<Record<string, SpikeFileDetectionRun[]>>({});
  /** Each cell's slice settings: set on one of its series, and where every other series starts from. */
  const [slices, setSlices] = useState<Record<string, SliceBox>>({});
  /** Series a person gave settings of their own, apart from their slice's. */
  const [own, setOwn] = useState<Record<string, Box>>({});
  /** Confirmed series whose settings a person unlocked to change. */
  const [unlocked, setUnlocked] = useState<Record<string, boolean>>({});
  const [adding, setAdding] = useState(false);
  const [addNote, setAddNote] = useState<string | null>(null);
  const [reviewer, setReviewer] = useState(rememberedReviewer);
  const [stepBy, setStepBy] = useState<StepBy>("event");
  const [burstWindowText, setBurstWindowText] = useState("1");
  const [saveName, setSaveName] = useState("");
  const [saveNote, setSaveNote] = useState("");
  const [saved, setSaved] = useState<string | null>(null);
  /** Stored runs read from a runs file, and runs of the detector kept for comparison, by series. */
  const [stored, setStored] = useState<StoredRun[]>(props.storedRuns ?? []);
  /** What the preset list shows as chosen: a shipped preset's file name, "folder:<path>", or "" for a file chosen by hand. */
  const [chosen, setChosen] = useState("");
  /** The review grid's scale, which the average in the viewer is drawn on. */
  const [gridScale, setGridScale] = useState<GridScale | null>(null);
  /** The settings every cell starts from: lp3 (ADR 973e) until a person sets others, kept in presets/start.r<N>.json. */
  const [start, setStart] = useState<{ preset: string; name: string; set: string | null }>({ preset: DEFAULT_PRESET, name: presetLabel(DEFAULT_PRESET), set: null });
  const folderPresets = useMemo(() => (props.folder ? presetFiles([...props.folder.files.keys()], props.folder.dirs) : []), [props.folder]);
  const [kept, setKept] = useState<Record<string, SeriesRun[]>>({});
  /** How far a whole-series detection has got: which series, and 0 to 1. */
  const [progress, setProgress] = useState<{ wave: string; fraction: number } | null>(null);
  /** The derivative of the whole series in view, with the smoothing it was made with. */
  const [fullDeriv, setFullDeriv] = useState<{ of: Wave; pre: number; d: number; wave: Wave } | null>(null);
  /** The y range of each display when a person has zoomed it; null fits the trace in view. */
  const [rawY, setRawY] = useState<[number, number] | null>(null);
  const [derivY, setDerivY] = useState<[number, number] | null>(null);
  const [runsNote, setRunsNote] = useState<string | null>(props.storedRunsNote ?? null);
  const worker = useRef<Worker | null>(null);
  const runsPicker = useRef<HTMLInputElement>(null);
  const settingsPicker = useRef<HTMLInputElement>(null);
  const windowH = useWindowHeight();
  /** Whether the column of series and settings is showing. */
  const [side, setSide] = useState(true);
  /** Whether the column of distributions and the average, to the right, is showing. */
  const [viewer, setViewer] = useState(true);
  /** Ranges chosen on the distributions to the right: the grid shows only the events inside them. Per series in view. */
  const [ranges, setRanges] = useState<Ranges>({});
  const nextId = useRef(1);
  /** The time the traces were last sent to (an event in the grid, a step, a point of the plot): marked, blinking. */
  const [shownAt, setShownAt] = useState<number | null>(null);
  /** What each display draws: the trace as recorded, the smoothed one detection reads, or the smoothed in front of the recorded. */
  const [rawLayer, setRawLayer] = useState<Layer>("raw");
  const [derivLayer, setDerivLayer] = useState<Layer>("smoothed");
  /** What putting a saved review back came to; `ok` false when it did not come out as the file recorded. */
  const [restored, setRestored] = useState<{ ok: boolean; text: string } | null>(null);
  /** Counted up when a saved review has come back intact: the page then holds what the file holds. */
  const [openedClean, setOpenedClean] = useState(0);
  const cleanTaken = useRef(0);
  const asOpenedFingerprint = useRef<string | null>(null);
  const restoreStarted = useRef(false);

  const unit: RecordingUnit | undefined = units[current]?.unit;
  const cellNow: CellPlan | undefined = units[current]?.cell;
  const cellOfWave = useMemo(() => new Map(units.map(({ cell, unit: u }) => [u.wave, cell.name])), [units]);
  /** A confirmed series' settings are locked, until a person unlocks them. */
  const isLocked = (w: string) => !!reviews[w]?.confirmed && !unlocked[w];
  /** The settings that apply to a series: what a locked one was detected with, else its own, else its slice's. */
  function boxFor(cellName: string, w: string): Box | null {
    const r = results[w];
    if (r?.box && isLocked(w)) return r.box;
    return own[w] ?? slices[cellName]?.box ?? null;
  }
  function loadBox(b: Box) {
    setPreset(b.preset);
    setChosen(b.chosen);
    setText(b.text);
  }
  // the settings box follows the series in view; a series with no settings yet leaves it as it is
  useEffect(() => {
    const b = unit && cellNow ? boxFor(cellNow.name, unit.wave) : null;
    if (b) loadBox(b);
    // only when the series in view changes: typing in the box must not be undone
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current]);

  // load the chosen series; only one is held in memory
  useEffect(() => {
    if (!unit) return;
    let cancelled = false;
    setWave(null);
    setLoading(`Reading series ${unit.series.index} of ${unit.stem} (${hms(unit.duration)})…`);
    const file = props.files.get(unit.stem);
    if (!file) {
      setLoading(`The file for ${unit.stem} is no longer open.`);
      return;
    }
    readTraceAsIgorWave(file, unit.trace)
      .then((w) => {
        if (cancelled) return;
        setWave(w);
        setLoading(null);
        setView([0, Math.min(unit.duration, 10)]);
        setRawY(null);
        setDerivY(null);
        setAdding(false);
        setAddNote(null);
        setShownAt(null);
      })
      .catch((e: unknown) => !cancelled && setLoading(`Series ${unit.series.index} could not be shown. ${fileProblem(`${unit.stem}.dat`, e)}`));
    return () => {
      cancelled = true;
    };
  }, [unit, props.files]);

  useEffect(() => () => {
    worker.current?.terminate();
    worker.current = null;
  }, []);
  // start from the lab's loose-patch preset; a person can choose another. A cell taken up again from its
  // saved file starts from that file's settings and its review.
  useEffect(() => {
    const resumed = props.resume && props.cells.find((c) => c.name === props.resume!.file.cell);
    if (resumed) {
      if (!restoreStarted.current) {
        restoreStarted.current = true;
        void restore(props.resume!, resumed);
      }
    } else void startFromChosen();
    // once, when the page opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // the settings as typed; null while any field is not a usable number
  const params = useMemo<DetectParams | null>(() => {
    if (!preset) return null;
    const p = { ...preset.params } as Record<string, number>;
    for (const k of PARAM_KEYS) if (text[k] !== undefined) p[k] = text[k].trim() === "" ? NaN : Number(text[k]);
    return p as unknown as DetectParams;
  }, [preset, text]);
  const problems = params ? validateParams(params) : [];
  const usable = params !== null && problems.length === 0 ? params : null;
  const changed = preset && usable ? diffParams(preset.params, usable) : [];
  /** The settings box as it stands. */
  const draft: Box | null = preset ? { preset, chosen, text } : null;
  const slice: SliceBox | undefined = cellNow ? slices[cellNow.name] : undefined;
  const locked = !!unit && isLocked(unit.wave);
  const ownBox = unit ? own[unit.wave] : undefined;
  /** What applies to the series in view (its own settings, else its slice's), and whether the box was changed from it. */
  const applied = ownBox ?? slice?.box;
  const appliedParams = applied ? boxParams(applied) : null;
  const pending = !locked && !!usable && !!appliedParams && !sameParams(usable, appliedParams);
  const lower = (k: keyof DetectParams) => PARAM_LABELS[k][0].toLowerCase();
  const fromSays = (sl: SliceSettings) =>
    sl.from ? `set on ${sl.from.cell === cellNow?.name ? "" : `${sl.from.cell} `}series ${sl.from.series}${sl.at ? ` at ${hhmm(sl.at)}` : ""}` : "as saved";
  /** What a detected series' settings were, against its slice's, in words; null when there is nothing to compare. */
  function basisText(cellName: string, w: string): string | null {
    const r = results[w];
    const sl = slices[cellName];
    if (!r || r.mergedFrom || !sl) return null;
    const d = differences(r.params, sl.params, lower);
    if (r.basis === "own") return d.length ? `Its own settings, apart from the slice's: ${d.join(", ")}.` : "Its own settings, the same as the slice's.";
    if (d.length === 0) return `The slice settings, ${fromSays(sl)}.`;
    return `The slice's earlier settings; the slice's have changed since: ${d.join(", ")}.`;
  }
  /** Beside a series in the table: settings of its own, or the slice's from before they were changed. */
  function basisMark(cellName: string, w: string) {
    const r = results[w];
    const sl = slices[cellName];
    if (!r || r.mergedFrom || !sl) return null;
    if (r.basis === "own") return <span className="sub" data-basis="own" title={basisText(cellName, w) ?? undefined}> · own settings</span>;
    if (!sameParams(r.params, sl.params)) return <span className="basis-stale" data-basis="earlier" title={basisText(cellName, w) ?? undefined}> · earlier slice settings</span>;
    return null;
  }

  const [t1, t2] = view;
  const preview = useMemo<PreviewResult | null>(() => {
    if (!wave || !usable || t2 - t1 > PREVIEW_MAX_S) return null;
    try {
      return previewDetect(wave, t1, t2, usable);
    } catch {
      return null;
    }
  }, [wave, usable, t1, t2]);

  const sign = usable?.sign ?? -1;
  // Igor's blue line: the mean of the raw trace over the first baseline length of the view. With the peak
  // threshold measured from it, and the derivative threshold, it is drawn at any zoom.
  const viewBaseline = useMemo(() => (wave && usable ? waveStats(wave, t1, t1 + usable.baseDuration_ms * 1e-3).avg : null), [wave, usable, t1]);
  const result = unit ? results[unit.wave] : undefined;
  const review = (unit && reviews[unit.wave]) || EMPTY_REVIEW;
  const items = useMemo(() => (result ? reviewItems(result.events, review) : []), [result, review]);
  // a range belongs to the series it was chosen on
  useEffect(() => setRanges({}), [unit?.wave]);
  const filtering = Object.values(ranges).some(Boolean);
  /** What the grid shows: every event, or those in the ranges chosen (turned down or not, so they can be restored). */
  const gridItems = useMemo(() => (filtering ? items.filter((i) => inRanges(i.event, ranges)) : items), [items, ranges, filtering]);
  const setRange = (m: Measure, r: [number, number] | null) =>
    setRanges((old) => {
      const next = { ...old };
      if (r) next[m] = r;
      else delete next[m];
      return next;
    });
  /** Each standing event's place in the average list: Igor's rule on what stands, with the person's overrides. */
  const average = useMemo(
    () => (result && unit ? averageTags(result.events, review, result.params.traceDuration_ms * 1e-3, unit.duration) : undefined),
    [result, review, unit],
  );
  // A dot is an event that stands; a cross is one that was turned down. While the settings as typed are the
  // ones the series was run with, the marks are the run's; otherwise the dots are the quick look at the view.
  const inView = (t: number) => t >= t1 && t <= t2;
  const turnedDown = new Set(review.rejected);
  const asRun = !!result && (!!result.mergedFrom || !preview || (!!usable && sameParams(usable, result.params)));
  const rawMarkers: PlotMarker[] = [
    ...(asRun
      ? items.filter((i) => i.status === "kept" && inView(i.event.peakTime)).map((i) => ({ x: i.event.peakTime, y: i.event.peak, color: "var(--ok)" }))
      : (preview?.events ?? []).filter((e) => !turnedDown.has(e.peakTime)).map((e) => ({ x: e.peakTime, y: e.peak, color: "var(--ok)" }))),
    // what the last run changed on this series, shown only while stepping through it: lost in red, gained in teal.
    // Always on, the lost ones read as events the grid was failing to show.
    ...(stepBy === "lost" ? (result?.lostEvents ?? []) : []).filter((e) => inView(e.peakTime)).map((e): PlotMarker => ({ x: e.peakTime, y: e.peak, color: LOST_COLOR, title: "in the run before, not in this one" })),
    ...(stepBy === "gained" ? (result?.gainedEvents ?? []) : []).filter((e) => inView(e.peakTime)).map((e) => ({ x: e.peakTime, y: e.peak, color: GAINED_COLOR })),
    // what review changed: an added event is a blue dot, one turned down a cross
    ...items.filter((i) => i.status !== "kept" && inView(i.event.peakTime)).map((i): PlotMarker => (i.status === "added"
      ? { x: i.event.peakTime, y: i.event.peak, color: "var(--accent)", title: "added by hand" }
      : { x: i.event.peakTime, y: i.event.peak, color: "var(--flag)", shape: "x", title: "turned down in review" })),
  ];
  /** Why a crossing of the derivative threshold did not become an event, with what was measured where that decided it. */
  const whyNot = (c: { decision: number | null; relPeak?: number; area?: number }): string => {
    const reason = DECISIONS[c.decision as keyof typeof DECISIONS] ?? "";
    if (c.decision === 2 && c.relPeak !== undefined && usable) {
      return `${reason}: ${(Math.abs(c.relPeak) * 1e12).toFixed(1)} pA from baseline${usable.peakSmooth > 1 ? ` after smoothing over ${usable.peakSmooth} points` : ""}, needs more than ${usable.peakThreshold_pA}`;
    }
    if (c.decision === 3 && c.area !== undefined && usable) return `${reason}: area ${(Math.abs(c.area) * 1e15).toPrecision(3)} pA·ms, needs more than ${usable.areaThreshold_pA_ms}`;
    return reason;
  };
  const derivMarkers: PlotMarker[] = [
    ...(preview ? [
      ...preview.candidates.filter((c) => c.decision !== 5 && c.decision !== null).map((c) => ({ x: c.time, color: REASON_COLORS[c.decision as number] ?? "var(--quiet)", title: whyNot(c) })),
      ...(asRun ? [] : preview.events.filter((e) => !turnedDown.has(e.peakTime)).map((e) => ({ x: e.derivTime, y: e.deriv, color: "var(--ok)" }))),
    ] : []),
    ...(asRun ? items.filter((i) => i.event.derivTime === i.event.derivTime && inView(i.event.derivTime)).map((i): PlotMarker => (i.status === "rejected"
      ? { x: i.event.derivTime, y: i.event.deriv, color: "var(--flag)", shape: "x", title: "turned down in review" }
      : { x: i.event.derivTime, y: i.event.deriv, color: i.status === "added" ? "var(--accent)" : "var(--ok)" })) : []),
  ];
  // The other versions of each trace, worked out for the stretch in view only: the trace smoothed as the peak
  // test reads it, and the derivative of the trace as recorded. Only when the view is short enough to show them.
  const shortView = t2 - t1 <= PREVIEW_MAX_S;
  const peakSmooth = usable?.peakSmooth ?? 0;
  const viewPiece = useMemo(() => {
    if (!wave || !shortView || (rawLayer === "raw" && derivLayer === "smoothed")) return null;
    const p0 = Math.max(0, x2pnt(wave, t1 - 0.05));
    const p1 = Math.min(wave.y.length - 1, x2pnt(wave, t2 + 0.05));
    const piece: Wave = { y: wave.y.subarray(p0, p1 + 1), x0: wave.x0 + p0 * wave.dx, dx: wave.dx };
    return {
      smoothed: rawLayer === "raw" ? null : peakSmooth > 1 ? smoothBox(piece, peakSmooth) : piece,
      rawDeriv: derivLayer === "smoothed" ? null : derivativeOf(piece, 0, 0),
    };
  }, [wave, shortView, t1, t2, rawLayer, derivLayer, peakSmooth]);
  /** An event marked in a display, clicked: the grid turns to it and it becomes the one shown. */
  const pickEvent = (t: number) => {
    const reach = Math.max(0.012 * (t2 - t1), 3 * (wave?.dx ?? 0));
    let best: number | null = null;
    for (const i of items) {
      const d = Math.abs(i.event.peakTime - t);
      if (d <= reach && (best === null || d < Math.abs(best - t))) best = i.event.peakTime;
    }
    if (best !== null) setShownAt(best);
  };
  const reasonCounts = new Map<number, number>();
  for (const c of preview?.candidates ?? []) if (c.decision !== null && c.decision !== 5) reasonCounts.set(c.decision, (reasonCounts.get(c.decision) ?? 0) + 1);

  async function choosePreset(name: string) {
    setMessage(null);
    if (!name) return;
    try {
      setPreset(name.startsWith("folder:") && props.folder ? parseSettings(await readText(props.folder, name.slice(7))) : await loadPreset(name));
      setChosen(name);
      setText({});
    } catch (e) {
      setMessage(e instanceof Error ? e.message : String(e));
    }
  }
  /**
   * Choose the settings every cell starts from: the ones named in the data folder's newest start file, else lp3.
   * A start file that names settings no longer there is said, and lp3 is used.
   */
  async function startFromChosen() {
    let pick = { preset: DEFAULT_PRESET, name: presetLabel(DEFAULT_PRESET), set: null as string | null };
    let problem: string | null = null;
    if (props.folder) {
      const { current } = startFiles([...props.folder.files.keys()], props.folder.dirs);
      if (current) {
        try {
          const c = parseStartChoice(await readText(props.folder, current.path));
          const there = c.preset.startsWith("folder:") ? props.folder.files.has(c.preset.slice(7)) : PRESET_NAMES.includes(c.preset);
          if (there) pick = { preset: c.preset, name: c.name, set: `${current.path}, set ${c.at.slice(0, 10)}${c.by ? ` by ${c.by}` : ""}` };
          else problem = `${current.path} names “${c.name}”, which is not here; starting from ${presetLabel(DEFAULT_PRESET)}.`;
        } catch (e) {
          problem = `${current.path} could not be read (${e instanceof Error ? e.message : String(e)}); starting from ${presetLabel(DEFAULT_PRESET)}.`;
        }
      }
    }
    setStart(pick);
    if (pick.preset === DEFAULT_PRESET && !PRESET_NAMES.includes(DEFAULT_PRESET)) return;
    await choosePreset(pick.preset);
    if (problem) setMessage(problem);
  }
  /** Make the settings chosen now the ones every cell starts from, as the next start file in the folder. */
  async function setAsStart() {
    if (!props.folder || !preset || !chosen) return;
    setMessage(null);
    try {
      const { next } = startFiles([...props.folder.files.keys()], props.folder.dirs);
      const name = chosen.startsWith("folder:") ? preset.name : presetLabel(chosen);
      const choice: StartChoice = { format: "cerebro-start-settings", preset: chosen, name, by: reviewer.trim() || null, at: new Date().toISOString(), version: await currentVersion() };
      const path = await writeNew(props.folder, "presets", next, JSON.stringify(choice, null, 2) + "\n");
      props.onFolderChanged?.();
      setStart({ preset: chosen, name, set: `${path}, set ${choice.at.slice(0, 10)}${choice.by ? ` by ${choice.by}` : ""}` });
      setSaved(`Every cell opened from now on starts from “${name}” (${props.folder.name}/${path}).`);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : String(e));
    }
  }
  async function chooseSettingsFile(f: File | undefined) {
    if (!f) return;
    setMessage(null);
    try {
      const s = /\.ibt$/i.test(f.name) ? settingsFromIbt(f.name, new Uint8Array(await f.arrayBuffer())) : parseSettings(await f.text());
      setPreset(s);
      setChosen("");
      setText({});
    } catch (e) {
      setMessage(`${f.name}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  /** Ask the worker for one job; reports on the way go to `onProgress`. */
  function ask(build: (id: number) => DetectRequest, onProgress?: (fraction: number) => void): Promise<DetectReply> {
    return new Promise((resolve) => {
      worker.current ??= new Worker(new URL("./detectWorker.ts", import.meta.url), { type: "module" });
      const id = nextId.current++;
      const onMessage = (e: MessageEvent<DetectReply>) => {
        if (e.data.id !== id) return;
        if (e.data.progress !== undefined) {
          onProgress?.(e.data.progress);
          return;
        }
        worker.current?.removeEventListener("message", onMessage);
        resolve(e.data);
      };
      worker.current.addEventListener("message", onMessage);
      const req = build(id);
      worker.current.postMessage(req, [req.y.buffer]);
    });
  }

  // the derivative of the whole series, for the derivative display at any zoom; made again when its smoothing changes
  const preSmooth = usable?.preDerivSmooth;
  const dSmooth = usable?.derivSmooth;
  useEffect(() => {
    if (!wave || preSmooth === undefined || dSmooth === undefined) return;
    if (fullDeriv && fullDeriv.of === wave && fullDeriv.pre === preSmooth && fullDeriv.d === dSmooth) return;
    let cancelled = false;
    // a copy goes to the worker, so the page keeps the trace it is showing
    void ask((id) => ({ kind: "derivative", id, y: (wave.y as Float32Array).slice(), dx: wave.dx, preDerivSmooth: preSmooth, derivSmooth: dSmooth })).then((r) => {
      if (cancelled || !r.derivative) return;
      setFullDeriv({ of: wave, pre: preSmooth, d: dSmooth, wave: { y: r.derivative, x0: wave.x0, dx: wave.dx } });
    });
    return () => {
      cancelled = true;
    };
    // fullDeriv is what this makes; asking again when it arrives would loop
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wave, preSmooth, dSmooth]);
  const derivative = fullDeriv && fullDeriv.of === wave && fullDeriv.pre === preSmooth && fullDeriv.d === dSmooth ? fullDeriv.wave : null;

  function detectWhole(u: RecordingUnit, w: Wave, p: DetectParams, presetName: string, overrides: SeriesResult["overrides"], box: Box, basis: "slice" | "own"): Promise<void> {
    setProgress({ wave: u.wave, fraction: 0 });
    return ask((id) => ({ id, y: (w.y as Float32Array).slice(), dx: w.dx, params: p }), (fraction) => setProgress({ wave: u.wave, fraction })).then((data) => {
      const e = { data };
      {
        if (e.data.error) setMessage(`Detection failed on ${u.wave}: ${e.data.error}`);
        else {
          setResults((all) => {
            const before = all[u.wave];
            const diff = before ? compareRuns(before.events, e.data.events) : { lost: [], gained: [] };
            return { ...all, [u.wave]: { events: e.data.events, params: p, presetName, overrides, crossings: e.data.crossings, lost: diff.lost.length, gained: diff.gained.length, lostEvents: diff.lost, gainedEvents: diff.gained, box, basis } };
          });
          // a review belongs to the run it was made on, and so does the word that its settings are right
          setReviews(({ [u.wave]: _gone, ...rest }) => rest);
          setChecks(({ [u.wave]: _gone, ...rest }) => rest);
          setUnlocked(({ [u.wave]: _gone, ...rest }) => rest);
          setRunLog((all) => ({ ...all, [u.wave]: [...(all[u.wave] ?? []), { at: new Date().toISOString(), preset: presetName, overrides, events: e.data.events.length }] }));
        }
      }
    });
  }

  /**
   * Put a saved review back: each series detected again with the settings the file names, the events the
   * file lacks turned down, the ones detection does not give added again. The file's own counts are the check.
   */
  async function restore(from: { file: SpikeFile; name: string }, cell: CellPlan) {
    const f = from.file;
    const fail = (why: string) => {
      setRestored({ ok: false, text: `The review saved in ${from.name} was not put back: ${why}. Nothing below comes from it.` });
      void startFromChosen();
    };
    if (cell.units.map((u) => u.wave).join() !== f.series.map((s) => s.wave).join()) return fail("the series here are not the series the file joined");
    const settings = f.series.map((_, i) => seriesSettings(f, i));
    let saved: number[][];
    let average: number[][] | null;
    try {
      saved = savedSeriesTimes(f);
      average = savedSeriesAverage(f);
    } catch (e) {
      return fail(e instanceof Error ? e.message : String(e));
    }
    // A series whose settings the file does not name (times from an Igor experiment, a list merged from
    // several runs) is not detected: its saved events are put back as they are, as a list from one run.
    const listed = settings.some((s) => s === null);
    let base: DetectionSettings | null = null;
    if (listed) {
      try {
        base = await loadPreset(DEFAULT_PRESET);
      } catch (e) {
        return fail(e instanceof Error ? e.message : String(e));
      }
    }
    const listName = `${f.source.file}, as saved in ${from.name}`;
    // the file's slice settings, and each series' own where it had them, so that detecting again starts from them
    const boxOf = async (c: SettingsChoice): Promise<Box> => {
      const shipped = PRESET_NAMES.find((n) => presetLabel(n) === c.presetName);
      if (shipped) {
        const p = await loadPreset(shipped);
        if (sameParams({ ...p.params, ...c.overrides } as DetectParams, c.params)) return { preset: p, chosen: shipped, text: Object.fromEntries(Object.entries(c.overrides).map(([k, v]) => [k, String(v)])) };
      }
      return {
        preset: { format: SETTINGS_FORMAT, version: SETTINGS_VERSION, name: c.presetName, note: `As saved in ${from.name}.`, signal: null, tunedSampleInterval_s: null, params: c.params, origin: { kind: "cerebro", basedOn: null } },
        chosen: "", text: {},
      };
    };
    const found = sliceFromFile(f);
    let sliceBox: SliceBox | null = null;
    const seriesBox: (Box | null)[] = [];
    const ownBoxes: Record<string, Box> = {};
    try {
      if (found.slice) sliceBox = { ...found.slice, box: await boxOf(found.slice) };
      for (let i = 0; i < cell.units.length; i++) {
        const s = settings[i];
        if (!s) {
          seriesBox.push(null);
          continue;
        }
        const b = sliceBox && sameParams(s.params, sliceBox.params) ? sliceBox.box : await boxOf({ presetName: s.preset, overrides: s.overrides, params: s.params });
        seriesBox.push(b);
        if (found.own[i]) ownBoxes[cell.units[i].wave] = b;
      }
    } catch (e) {
      return fail(e instanceof Error ? e.message : String(e));
    }
    if (sliceBox) setSlices((all) => ({ ...all, [cell.name]: sliceBox! }));
    setOwn((all) => ({ ...all, ...ownBoxes }));
    const rebuilt: RebuiltSeries[] = [];
    let placed = 0;
    for (let i = 0; i < cell.units.length; i++) {
      const u = cell.units[i];
      const file = props.files.get(u.stem);
      if (!file) return fail(`the file for ${u.stem} is no longer open`);
      setRunning(u.wave);
      const w = await readTraceAsIgorWave(file, u.trace);
      const confirmedBefore = f.series[i].confirmed ?? f.review.reviewed === true;
      // what the file records of the series' settings goes on with the review
      const rec = f.series[i].record;
      if (rec?.settingsChecked) setChecks((all) => ({ ...all, [u.wave]: rec.settingsChecked! }));
      if (rec?.detections.length) setRunLog((all) => ({ ...all, [u.wave]: [...rec.detections] }));
      if (!settings[i]) {
        const events = saved[i].map((t) => eventAtTime(w, t));
        rebuilt.push({ rejected: [], added: [], kept: events.length });
        setResults((all) => ({
          ...all,
          [u.wave]: {
            events, params: base!.params, presetName: `saved list: ${listName}`, overrides: {}, crossings: 0, lost: 0, gained: 0, lostEvents: [], gainedEvents: [],
            mergedFrom: [{ name: listName, events: events.length }], inRun: new Map(events.map((e) => [e.peakTime, [true]])),
          },
        }));
        setReviews((all) => ({ ...all, [u.wave]: { rejected: [], added: [], confirmed: confirmedBefore } }));
        continue;
      }
      const s = settings[i]!;
      setProgress({ wave: u.wave, fraction: 0 });
      const reply = await ask((id) => ({ id, y: (w.y as Float32Array).slice(), dx: w.dx, params: s.params }), (fraction) => setProgress({ wave: u.wave, fraction }));
      if (reply.error) {
        setRunning(null);
        setProgress(null);
        return fail(`detection failed on series ${u.series.index}: ${reply.error}`);
      }
      // a file from before the per-series mark: every series was confirmed if the cell was, none if it was not
      const confirmed = f.series[i].confirmed ?? f.review.reviewed === true;
      const r = restoreSeries(w, reply.events, saved[i], s.params, { confirmed, duration_s: u.duration, average: average ? average[i] : null });
      rebuilt.push(r.rebuilt);
      placed += r.placed;
      const b = seriesBox[i] ?? undefined;
      const basis: "slice" | "own" = found.own[i] ? "own" : "slice";
      setResults((all) => ({ ...all, [u.wave]: { events: reply.events, params: s.params, presetName: s.preset, overrides: s.overrides, crossings: reply.crossings, lost: 0, gained: 0, lostEvents: [], gainedEvents: [], box: b, basis } }));
      setReviews((all) => ({ ...all, [u.wave]: r.review }));
    }
    setRunning(null);
    setProgress(null);
    const check = checkRebuilt(rebuilt, f.review);
    const timed = listed ? null : checkRecordedTimes(rebuilt, f);
    if (timed?.length) {
      check.agrees = false;
      check.differences.push(...timed);
    }
    const open = cell.units.filter((_, i) => !(f.series[i].confirmed ?? f.review.reviewed === true)).map((u) => u.series.index);
    const what = `${f.n} events, ${check.rejected} turned down, ${check.added} added by hand`;
    if (listed) {
      setRestored({
        ok: true,
        text: `The ${f.n} events saved in ${from.name} are put back as they are. The file does not name the settings that made them, so nothing was detected and events deleted earlier are not shown.` +
          (open.length ? ` Still to confirm: series ${open.join(", ")}.` : " Every series was confirmed.") + " Saving writes the next revision, if anything is changed.",
      });
      setOpenedClean((n) => n + 1);
    } else if (check.agrees === false) {
      setRestored({ ok: false, text: `The review saved in ${from.name} did not come back as the file recorded it: ${check.differences.join("; ")}. Look before saving.` });
    } else {
      setRestored({
        ok: true,
        text: `The review saved in ${from.name} is put back as the file recorded it: ${what}.` +
          (placed ? ` ${placed} added event${placed === 1 ? " was" : "s were"} placed at the saved time without being measured again.` : "") +
          (open.length ? ` Still to confirm: series ${open.join(", ")}.` : " Every series was confirmed.") + " Saving writes the next revision, if anything is changed.",
      });
      setOpenedClean((n) => n + 1);
    }
    // the first series still to confirm, or the first
    const k = Math.max(0, cell.units.findIndex((_, i) => !(f.series[i].confirmed ?? f.review.reviewed === true)));
    const at = units.findIndex(({ unit: u }) => u.wave === cell.units[k].wave);
    if (at >= 0) setCurrent(at);
    // the box shows what applies to that series: its own settings, else the slice's
    const show = ownBoxes[cell.units[k].wave] ?? seriesBox[k] ?? sliceBox?.box ?? seriesBox.find((b) => b) ?? null;
    if (show) loadBox(show);
    else if (base) loadBox({ preset: base, chosen: DEFAULT_PRESET, text: {} });
  }

  /** The box as it stands as slice settings, set on the series in view (or carried from it to another cell). */
  function sliceFromBox(): SliceBox | null {
    if (!draft || !unit || !cellNow) return null;
    const c = boxChoice(draft);
    return c ? { ...c, box: draft, from: { cell: cellNow.name, series: unit.series.index }, at: new Date().toISOString() } : null;
  }
  /** Make the settings in the box the slice's: every series of the slice not given its own starts from them. */
  function useForSlice() {
    if (!unit || !cellNow) return;
    const s = sliceFromBox();
    if (!s) return;
    setSlices((all) => ({ ...all, [cellNow.name]: s }));
    setOwn(({ [unit.wave]: _gone, ...rest }) => rest);
  }
  /** Keep the settings in the box for the series in view only. */
  function useForSeries() {
    if (!unit || !draft || !boxParams(draft)) return;
    setOwn((all) => ({ ...all, [unit.wave]: draft }));
  }
  /** The series in view goes back to its slice's settings. */
  function backToSlice() {
    if (!unit || !slice) return;
    setOwn(({ [unit.wave]: _gone, ...rest }) => rest);
    loadBox(slice.box);
  }
  /**
   * Detect the series in view with the settings in the box. The first detection in a slice makes them the
   * slice's; after that, settings other than the slice's become this series' own.
   */
  async function runThis() {
    if (!unit || !wave || !usable || !preset || !cellNow || !draft || locked) return;
    let basis: "slice" | "own" = "slice";
    if (!slice) {
      const s = sliceFromBox();
      if (s) setSlices((all) => ({ ...all, [cellNow.name]: s }));
    } else if (sameParams(usable, slice.params)) {
      setOwn(({ [unit.wave]: _gone, ...rest }) => rest);
    } else {
      basis = "own";
      setOwn((all) => ({ ...all, [unit.wave]: draft }));
    }
    setRunning(unit.wave);
    await detectWhole(unit, wave, usable, preset.name, Object.fromEntries(changed.map((c) => [c.key, c.to])), draft, basis);
    setRunning(null);
    setProgress(null);
  }
  /**
   * Detect every series that is not locked, each with what applies to it: its own settings, else its slice's. A
   * cell with no slice settings yet takes the box's as its slice's.
   */
  async function runAll() {
    if (!usable || !preset || !draft) return;
    const now: Record<string, SliceBox> = { ...slices };
    const fromBox = sliceFromBox();
    for (const { cell } of units) if (!now[cell.name] && fromBox) now[cell.name] = fromBox;
    setSlices(now);
    for (const { cell, unit: u } of units) {
      if (isLocked(u.wave)) continue;
      const file = props.files.get(u.stem);
      if (!file) continue;
      const b = own[u.wave] ?? now[cell.name]?.box;
      const c = b ? boxChoice(b) : null;
      if (!b || !c) continue;
      setRunning(u.wave);
      const w = u === unit && wave ? wave : await readTraceAsIgorWave(file, u.trace);
      await detectWhole(u, w, c.params, c.presetName, c.overrides, b, own[u.wave] ? "own" : "slice");
    }
    setRunning(null);
    setProgress(null);
  }

  function changeReview(wave: string, change: (r: SeriesReview) => SeriesReview) {
    setReviews((all) => ({ ...all, [wave]: change(all[wave] ?? EMPTY_REVIEW) }));
  }
  /** Confirm a series: its settings lock again. */
  function confirmSeries(w: string) {
    changeReview(w, (rv) => ({ ...rv, confirmed: true }));
    setUnlocked(({ [w]: _gone, ...rest }) => rest);
  }
  /** A click on the raw trace while "Add a missed event" is on. */
  function addAt(t: number) {
    if (!unit || !wave || !result) return;
    const r = addEventInSeries(wave, t, result.params, reviewedEvents(result.events, review));
    if (r.added) {
      changeReview(unit.wave, (rv) => withAdded(rv, r.event));
      setAddNote(`Added an event at ${r.event.peakTime.toFixed(4)} s, ${(r.event.relPeak * 1e12).toFixed(1)} pA from baseline. To remove it, click it in the grid.`);
    } else {
      setAddNote(`Not added: ${r.message}.`);
    }
  }
  function nameReviewer(name: string) {
    setReviewer(name);
    try {
      localStorage.setItem(REVIEWER_KEY, name);
    } catch {
      // the name is still used for this visit
    }
  }
  async function chooseRunsFile(f: File | undefined) {
    if (!f) return;
    setRunsNote(null);
    try {
      const file = parseRunsFile(await f.text());
      const here = file.runs.filter((r) => units.some(({ unit: u }) => runTimesInSeries(r, u.wave) !== null));
      setStored(file.runs);
      setRunsNote(`${f.name}: ${file.runs.length} stored runs, ${here.length} of them built from series listed here.`);
    } catch (e) {
      setRunsNote(`${f.name}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  /** Keep the series' current detection as a run to compare with, so detecting again does not lose it. */
  function keepRun() {
    if (!unit || !result || result.mergedFrom) return;
    const how = Object.entries(result.overrides).map(([k, v]) => `${k} ${v}`).join(", ");
    const base = `cerebro, ${result.presetName}${how ? ` (${how})` : ""}`;
    const have = kept[unit.wave] ?? [];
    const name = have.some((r) => r.name === base) ? `${base}, run ${have.length + 1}` : base;
    setKept((all) => ({ ...all, [unit.wave]: [...have, { name, events: result.events, times: result.events.map((e) => e.peakTime) }] }));
  }
  /** Make the runs of this series one list, and put it in place of the series' result for review. */
  function mergeHere() {
    if (!unit || !wave || !usable || seriesRuns.length === 0) return;
    const m = mergedEvents(wave, seriesRuns);
    setResults((all) => ({
      ...all,
      [unit.wave]: {
        events: m.events, params: usable, presetName: `merged: ${seriesRuns.map((r) => r.name).join(" + ")}`, overrides: {}, crossings: 0,
        lost: 0, gained: 0, lostEvents: [], gainedEvents: [],
        mergedFrom: seriesRuns.map((r) => ({ name: r.name, events: r.times.length })), inRun: m.inRun,
      },
    }));
    setReviews(({ [unit.wave]: _gone, ...rest }) => rest);
    setChecks(({ [unit.wave]: _gone, ...rest }) => rest);
  }
  /** Download the settings as typed, as a named settings file, and go on from them. */
  async function saveSettings() {
    if (!preset || !usable || !unit) return;
    try {
      const how = changed.length ? changed.map((c) => `${c.key} ${c.from} -> ${c.to}`).join(", ") : "unchanged";
      const note = [saveNote.trim(), `Tuned in the cerebro app on ${unit.wave}, ${new Date().toISOString().slice(0, 10)}, from "${preset.name}": ${how}.`].filter(Boolean).join(" ");
      const s = tunedSettings(preset, usable, saveName, unit.trace.xInterval, note);
      const fileName = settingsFileName(s.name);
      if (props.folder) {
        // into the data folder's presets, where the list above finds it; an existing name is refused
        const path = await writeNew(props.folder, "presets", fileName, serializeSettings(s));
        props.onFolderChanged?.();
        setPreset(s);
        setChosen(`folder:${path}`);
        setText({});
        setSaved(`Saved “${s.name}” as ${props.folder.name}/${path}. It is now the starting point here, and is in the list above from now on.`);
        setSaveName("");
        setSaveNote("");
        return;
      }
      const url = URL.createObjectURL(new Blob([serializeSettings(s)], { type: "application/json" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = fileName;
      a.click();
      URL.revokeObjectURL(url);
      setPreset(s);
      setChosen("");
      setText({});
      setSaved(`Saved “${s.name}” as ${fileName} in the browser’s download folder. It is now the starting point here. To use it again, choose the file above, or put it in presets/ to have it in the list.`);
      setSaveName("");
      setSaveNote("");
    } catch (e) {
      setMessage(e instanceof Error ? e.message : String(e));
    }
  }
  /** The runs there are of the series in view: stored ones built from it, kept ones, and the current detection. */
  const seriesRuns = useMemo<SeriesRun[]>(() => {
    if (!unit) return [];
    const out: SeriesRun[] = [];
    for (const r of stored) {
      const times = runTimesInSeries(r, unit.wave);
      if (times) out.push({ name: r.name, times });
    }
    out.push(...(kept[unit.wave] ?? []));
    if (result && !result.mergedFrom && !(kept[unit.wave] ?? []).some((r) => r.events === result.events)) {
      out.push({ name: `cerebro, ${result.presetName}, this run`, events: result.events, times: result.events.map((e) => e.peakTime) });
    }
    return out;
  }, [unit, stored, kept, result]);
  /** Whether anything is there to compare: runs stored for this recording, or detections kept as runs. */
  const rows = rowsWord(props.folder ?? null);
  const anyRuns = stored.length > 0 || Object.values(kept).some((k) => k.length > 0);
  const runsSummary = useMemo(() => mergeSummary(mergeRuns(seriesRuns.map((r) => r.times)), seriesRuns.length), [seriesRuns]);
  const gridRuns = useMemo(
    () => (result?.mergedFrom && result.inRun ? { names: result.mergedFrom.map((r) => r.name), colors: result.mergedFrom.map((_, i) => RUN_COLORS[i % RUN_COLORS.length]), inRun: result.inRun } : undefined),
    [result],
  );
  const touched = (r: SeriesReview | undefined) => !!r && (r.rejected.length > 0 || r.added.length > 0 || r.confirmed);
  /** The detection results with their reviews: what is saved. */
  const reviewedResults = useMemo(
    () => Object.fromEntries(Object.entries(results).map(([w, r]) => {
      const sl = slices[cellOfWave.get(w) ?? ""];
      return [w, { ...r, review: reviews[w], settingsChecked: checks[w] ?? null, detections: runLog[w] ?? [], slice: sl ? { presetName: sl.presetName, overrides: sl.overrides, params: sl.params, from: sl.from, at: sl.at } : null }];
    })),
    [results, reviews, checks, runLog, slices, cellOfWave],
  );

  // The page bar is told when the results or the reviewer change. The function it gives is held in a ref: it is
  // a new one on every drawing of the app, and answering to that would tell the app again, without end.
  const onResults = useRef(props.onResults);
  onResults.current = props.onResults;
  // asOpened: the page holds what the saved review it was opened from held, put back intact (nothing changed since)
  useEffect(() => {
    const now = pageFingerprint(reviewedResults);
    if (openedClean > 0 && cleanTaken.current !== openedClean) {
      cleanTaken.current = openedClean;
      asOpenedFingerprint.current = now;
    }
    onResults.current?.(reviewedResults, reviewer, asOpenedFingerprint.current === now);
  }, [reviewedResults, reviewer, openedClean]);

  const zoom = (k: number) => {
    const mid = (t1 + t2) / 2;
    const half = Math.min(((t2 - t1) * k) / 2, (unit?.duration ?? 1) / 2);
    const a = Math.max(0, Math.min(mid - half, (unit?.duration ?? 1) - 2 * half));
    setView([a, a + 2 * half]);
  };
  const pan = (f: number) => {
    const span = t2 - t1;
    const a = Math.max(0, Math.min(t1 + f * span, (unit?.duration ?? span) - span));
    setView([a, a + span]);
  };
  const centreOn = (t: number) => {
    setShownAt(t);
    const span = Math.min(t2 - t1, unit?.duration ?? t2 - t1);
    const a = Math.max(0, Math.min(t - span / 2, (unit?.duration ?? span) - span));
    setView([a, a + span]);
  };
  const found = useMemo(() => (result ? reviewedEvents(result.events, review) : []), [result, review]);
  const turnedDownEvents = useMemo(() => items.filter((i) => i.status === "rejected").map((i) => i.event), [items]);
  // the other series and the ghost, drawn behind the series in view in the viewer
  // what the viewer's average lines events up on (Tony, 2026-12-10)
  const [avgAlign, setAvgAlign] = useState<AverageAlign>("peak");
  const behind = useViewerLayers({ cells: props.cells, files: props.files, results, reviews, current: unit?.wave ?? null, ask: (b) => ask(b), folder: props.folder });
  const burstWindow = Number(burstWindowText);
  const bursts = useMemo(
    () => (stepBy === "burst" && burstWindow > 0 && unit ? burstStarts(found.map((e) => e.peakTime), burstWindow, unit.duration) : []),
    [stepBy, burstWindow, found, unit],
  );
  /** The times the two step buttons move between. */
  const stepTimes = useMemo(() => {
    if (!result) return [];
    if (stepBy === "burst") return bursts.map((b) => b.time);
    if (stepBy === "lost") return result.lostEvents.map((e) => e.peakTime);
    if (stepBy === "gained") return result.gainedEvents.map((e) => e.peakTime);
    return found.map((e) => e.peakTime);
  }, [result, stepBy, bursts, found]);
  const mid = (t1 + t2) / 2;
  const span = t2 - t1;
  // a time counts as "the next one" only if it is not already near the middle of the view
  const nextStep = stepTimes.find((t) => t > mid + span * 0.01);
  const previousStep = [...stepTimes].reverse().find((t) => t < mid - span * 0.01);
  const stepSays =
    !result ? "" :
    stepBy === "burst" ? (burstWindow > 0 ? `${bursts.length} burst${bursts.length === 1 ? "" : "s"}: two or more events less than ${burstWindow} s apart.` : "The burst window must be more than 0.") :
    stepBy === "lost" ? `${result.lostEvents.length} lost: in the run before, not in this one. Marked in red.` :
    stepBy === "gained" ? `${result.gainedEvents.length} gained: in this run, not in the one before. Marked in teal.` : "";

  const dots = useMemo<ScatterDot[]>(() => {
    if (!result) return [];
    const dot = (e: DetectedEvent, color: string, strong: boolean): ScatterDot => {
      const p = scatterPoint(e);
      return { x: p.amplitude_pA, y: p.deriv_pA_ms, time: e.peakTime, color, strong };
    };
    return [
      ...result.lostEvents.map((e) => dot(e, LOST_COLOR, false)),
      ...items.map((i) => {
        const inView = i.event.peakTime >= t1 && i.event.peakTime <= t2;
        return dot(i.event, i.status === "rejected" ? "--flag" : i.status === "added" ? "--accent" : inView ? "--ok" : "--muted", inView || i.status !== "kept");
      }),
    ];
  }, [result, items, t1, t2]);
  const below = result && usable ? belowThresholds(found, usable) : null;
  const rateNote = preset && unit ? sampleRateNote(preset, unit.trace.xInterval) : null;
  const done = units.filter(({ unit: u }) => results[u.wave]).length;

  const seriesNo = unit?.series.index;
  // The displays and the review grid share the window: what the grid and the lines of controls leave is the
  // displays' to divide, so that both are in view without scrolling when the window is tall enough.
  const reviewing = !!(unit && wave && result && items.length > 0);
  // with both columns showing in a window that is not wide, the lines of controls wrap once more: allow for it
  const mainW = (typeof window === "undefined" ? 1600 : window.innerWidth) - (side ? 300 : 0) - (viewer ? 258 : 0);
  const spare = windowH - GRID_AND_CONTROLS_PX - (mainW < 1250 ? 30 : 0);
  const rawH = reviewing ? Math.round(Math.max(90, Math.min(240, spare * 0.6))) : 240;
  const derivH = reviewing ? Math.round(Math.max(60, Math.min(160, spare * 0.4))) : 160;
  const goSeries = (i: number) => setCurrent(Math.max(0, Math.min(units.length - 1, i)));
  const confirmedCount = units.filter(({ unit: u }) => reviews[u.wave]?.confirmed).length;
  const isLast = current >= units.length - 1;
  const settingsSummary = preset
    ? `${locked ? `locked (series ${unit?.series.index} confirmed): ` : slice && !pending ? (ownBox ? "own: " : "slice: ") : ""}${preset.name}${changed.length ? `: ${changed.map((c) => `${PARAM_LABELS[c.key as keyof DetectParams][0].toLowerCase()} ${c.to}`).join(", ")}` : ""}`
    : "none chosen";
  const seriesN = unit?.series.index;
  /** Above the settings box: whose settings these are, and what changing them does. */
  const settingsBanner = !unit || !cellNow ? null : (
    <div className={`slice-banner${locked ? " locked" : pending ? " pending" : ""}`}
      data-slice-state={locked ? "locked" : !slice ? "none" : pending ? "changed" : ownBox ? "own" : "slice"}>
      {locked ? (
        <p>
          Series {seriesN} is confirmed, so its settings are locked. {basisText(cellNow.name, unit.wave) ?? ""}{" "}
          <button type="button" onClick={() => setUnlocked((all) => ({ ...all, [unit.wave]: true }))}
            title="To change the settings of this series only. Detecting it again takes its review back.">Unlock series {seriesN}</button>
        </p>
      ) : (
        <>
          {reviews[unit.wave]?.confirmed && <p className="flag">Unlocked: changing series {seriesN} only, apart from the other series of {cellNow.name}. Detecting it again takes its review back.</p>}
          {!slice ? (
            <p>No slice settings for {cellNow.name} yet. Tune them on any of its series and use them for every series; the first series detected sets them too.</p>
          ) : pending && usable ? (
            <p>
              Changed from {ownBox ? `series ${seriesN}’s own settings` : "the slice settings"}
              {differences(usable, slice.params, lower).length ? `: ${differences(usable, slice.params, lower).join(", ")}` : ", back to the slice’s"}.
              {" "}Detecting this series now gives it {sameParams(usable, slice.params) ? "the slice settings" : "settings of its own"}.
            </p>
          ) : ownBox && appliedParams ? (
            <p>Series {seriesN} has its own settings: {differences(appliedParams, slice.params, lower).join(", ") || "the same values as the slice’s"}.</p>
          ) : (
            <p>Slice settings, {fromSays(slice)}.</p>
          )}
          {(!slice || pending || ownBox) && (
            <p className="tools">
              {(!slice || pending || ownBox) && <button type="button" style={{ marginLeft: 0 }} disabled={!usable} onClick={useForSlice}>Use for every series of {cellNow.name}</button>}
              {slice && pending && usable && !sameParams(usable, slice.params) && <button type="button" onClick={useForSeries}>Use for series {seriesN} only</button>}
              {slice && (pending || ownBox) && <button type="button" onClick={backToSlice}>Back to the slice settings</button>}
            </p>
          )}
        </>
      )}
    </div>
  );
  /** Confirm the series in view, then show the next one; after the last, go on to join and save. */
  function confirmAndNext() {
    if (!unit || !result) return;
    if (!review.confirmed) confirmSeries(unit.wave);
    if (!isLast) goSeries(current + 1);
    // from what is saved for the series (its settings check and runs too), confirmed
    else props.onSmartConc({ ...reviewedResults, [unit.wave]: { ...(reviewedResults[unit.wave] ?? result), review: { ...review, confirmed: true } } }, reviewer);
  }

  return (
    <div className={`detect${side ? "" : " noside"}${viewer && unit && wave && result ? " withviewer" : ""}`}>
      {side && (
        <aside className="side" aria-label="Series and settings">
          <Fold title="Series" summary={`${done} of ${units.length} series detected, ${confirmedCount} confirmed`}>
            {restored && <p className={restored.ok ? "ready" : "flag"} data-restored={restored.ok ? "ok" : "differs"}>{restored.text}</p>}
            {props.resume && !restored && running !== null && <p className="sub">Putting back the review saved in {props.resume.name}…</p>}
            <table>
              <thead><tr><th>Series</th><th>Length</th><th>Events</th><th>Review</th></tr></thead>
              <tbody>
                {units.map(({ cell, unit: u }, i) => {
                  const r = results[u.wave];
                  const how = r ? (r.mergedFrom ? `merged from ${r.mergedFrom.length} run${r.mergedFrom.length === 1 ? "" : "s"}` : `${r.presetName}${Object.keys(r.overrides).length ? ", changed" : ""}`) : "";
                  return (
                    <tr key={u.wave} className={i === current ? "current" : undefined}
                      title={r ? `${how}${r.lost || r.gained ? `; against the run before: ${r.lost} lost, ${r.gained} gained` : ""}` : undefined}>
                      <td><button type="button" className={i === current ? "on" : undefined} style={{ marginLeft: 0 }} onClick={() => setCurrent(i)}>{props.cells.length > 1 ? `${cell.name} ` : ""}series {u.series.index}</button></td>
                      <td>{hms(u.duration)}</td>
                      <td>{running === u.wave ? "detecting…" : r ? r.events.length : "not run"}{r && (r.lost || r.gained) ? <span className="sub"> −{r.lost} +{r.gained}</span> : null}</td>
                      <td>{reviewText(reviews[u.wave])}{checks[u.wave] ? <span className="sub" title={`Settings checked${checks[u.wave].by ? ` by ${checks[u.wave].by}` : ""}${checks[u.wave].note ? `: ${checks[u.wave].note}` : ""}`}> · settings ✓</span> : null}{basisMark(cell.name, u.wave)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <p className="tools">
              <button type="button" className="go" disabled={!usable || !wave || running !== null || locked} onClick={() => void runThis()}
                title={locked ? `Series ${unit?.series.index} is confirmed: unlock its settings first (Settings, below).` : undefined}>Detect this series</button>
              <button type="button" className="go" disabled={!usable || running !== null || pending} onClick={() => void runAll()}
                title={pending ? "The settings typed are not the ones that apply to this series: use them for every series of this slice, or for this series only, first (Settings, below)." : "Every series not confirmed, each with its own settings or else its slice's. Confirmed series keep theirs."}>Detect every series</button>
            </p>
            <p className="sub">{done} of {units.length} series detected.{result && touched(reviews[unit?.wave ?? ""]) ? " Detecting again discards this series’ review." : ""}</p>
            {progress && (
              <p>
                <progress value={progress.fraction} max={1} aria-label="Detection progress" />
                <span className="sub">
                  {units.find(({ unit: u }) => u.wave === progress.wave) ? `Series ${units.find(({ unit: u }) => u.wave === progress.wave)!.unit.series.index}` : progress.wave}: {Math.round(progress.fraction * 100)} %, {progressStage(progress.fraction)}
                </span>
              </p>
            )}
          </Fold>

          {unit && result && (
            <SeriesSettings key={unit.wave} series={unit.series.index} result={result} review={review} check={checks[unit.wave] ?? null} runs={runLog[unit.wave] ?? []}
              reviewer={reviewer} labels={PARAM_LABELS} columns={PARAM_COLUMNS}
              typedDiffer={!result.mergedFrom && !!usable && !sameParams(usable, result.params)}
              basis={basisText(cellNow?.name ?? "", unit.wave)}
              onCheck={(c) => setChecks(({ [unit.wave]: _gone, ...rest }) => (c ? { ...rest, [unit.wave]: c } : rest))} />
          )}

          <Fold title="Displays" summary={`trace ${LAYER_SAYS[rawLayer]}, derivative ${LAYER_SAYS[derivLayer]}`}>
            <p>
            <select value={rawLayer} onChange={(e) => setRawLayer(e.target.value as Layer)} aria-label="Trace shown"
              title={`The upper display. Recorded: the trace as it was recorded. Smoothed: as the peak test reads it (Smooth for peak, ${peakSmooth} points). Both: the smoothed one in front of the recorded one. The smoothed trace is drawn when the view is ${PREVIEW_MAX_S} s wide or less. Detection is not changed by this.`}>
              <option value="raw">trace as recorded</option>
              <option value="smoothed">trace smoothed</option>
              <option value="both">trace: smoothed over recorded</option>
            </select>
            <select value={derivLayer} onChange={(e) => setDerivLayer(e.target.value as Layer)} aria-label="Derivative shown"
              title={`The lower display. Smoothed: the derivative detection reads (smoothed before and after as the settings say). Unsmoothed: the derivative of the trace as recorded. Both: the smoothed one in front. The unsmoothed derivative is drawn when the view is ${PREVIEW_MAX_S} s wide or less. Detection is not changed by this.`}>
              <option value="smoothed">derivative smoothed</option>
              <option value="raw">derivative unsmoothed</option>
              <option value="both">derivative: smoothed over unsmoothed</option>
            </select>
            </p>
          </Fold>

          <Fold title="Settings" summary={settingsSummary}>
            {settingsBanner}
            <p>
              <select value={preset ? chosen : ""} onChange={(e) => void choosePreset(e.target.value)} aria-label="Preset" disabled={locked}>
                <option value="">{preset && chosen === "" ? `${preset.name} (from a file)` : "choose a preset…"}</option>
                {PRESETS_LISTED.map((n) => <option key={n} value={n}>{presetOption(n)}</option>)}
                {folderPresets.map((f) => <option key={f.path} value={`folder:${f.path}`}>{f.name} (saved in {props.folder?.name})</option>)}
              </select>
              <input ref={settingsPicker} type="file" accept=".ibt,.json" style={{ display: "none" }} onChange={(e) => void chooseSettingsFile(e.target.files?.[0])} aria-label="Settings file" />
              <button type="button" disabled={locked} title="Start from a settings file (.ibt or .json) chosen by hand" onClick={() => settingsPicker.current?.click()}>File…</button>
              <button type="button" disabled={!props.folder || !preset || !chosen || changed.length > 0 || chosen === start.preset}
                title={!props.folder ? "Needs the data folder: the choice is kept there, in presets/."
                  : !chosen ? "Settings from a file chosen by hand cannot be the start: save them under a name first (Save settings, below)."
                  : changed.length > 0 ? "The values typed differ from the chosen settings: save them under a name first (Save settings, below), then make those the start."
                  : chosen === start.preset ? `These are already the settings every ${rows.one} starts from.`
                  : `Every ${rows.one} opened from now on starts from these. Kept in ${props.folder.name}/${props.folder.dirs.presets} as the next start file; the earlier ones stay.`}
                onClick={() => void setAsStart()}>Start every {rows.one} from these</button>
              <span className="sub"> {rows.many} start from {start.name}{start.set ? ` (${start.set})` : " (the app's own start)"}.</span>
            </p>
            {usable && wave && (
              <p className="sub">
                {!derivative && !preview && "Computing the derivative of the whole series… "}
                {preview ? (
                  <>
                    In view: <strong style={{ color: "var(--ok)" }}>{preview.events.length} events</strong>
                    {[...reasonCounts].map(([d, n]) => (
                      <span key={d}>, <span style={{ color: REASON_COLORS[d] }}>■</span> {n} {DECISIONS[d as keyof typeof DECISIONS]}</span>
                    ))}
                    . A quick look; the count that stands is from a whole-series run.
                  </>
                ) : `The view is wider than ${PREVIEW_MAX_S} s: ${result ? "the marks are the last whole-series run" : "no events are marked"}.`}
              </p>
            )}
            {message && <p className="flag">{message}</p>}
            {!preset && <p className="sub">Nothing is detected until settings are chosen: they decide the result. The page starts from {presetOption(DEFAULT_PRESET)}.</p>}
            {preset && params && (
              <>
                <div className="params">
                  {PARAM_COLUMNS.map((col) => (
                    <div key={col.title}>
                      <h3>{col.title}</h3>
                      {col.keys.map((k) => {
                        const isChanged = paramValue(preset.params, k) !== paramValue(params, k);
                        return (
                          <label key={k} className={isChanged ? "changed" : undefined} title={`${PARAM_LABELS[k][0]}, ${PARAM_LABELS[k][1]}${isChanged ? ` (was ${paramValue(preset.params, k)})` : ""}`}>
                            <span>{PARAM_LABELS[k][0]}</span>
                            <input type="text" inputMode="decimal" value={text[k] ?? String(paramValue(preset.params, k))}
                              onChange={(e) => setText((t) => ({ ...t, [k]: e.target.value }))} aria-label={PARAM_LABELS[k][0]} disabled={locked} />
                            <span className="unit">{isChanged ? `was ${paramValue(preset.params, k)}` : PARAM_LABELS[k][1]}</span>
                          </label>
                        );
                      })}
                    </div>
                  ))}
                </div>
                {problems.map((p) => <p key={p} className="flag">{p}</p>)}
                {changed.length > 0 && (
                  <p><button type="button" style={{ marginLeft: 0 }} disabled={locked} onClick={() => setText({})}>Back to “{preset.name}”</button> <span className="sub">{changed.length} changed</span></p>
                )}
                {rateNote && <p className="sub">{rateNote}</p>}
              </>
            )}
          </Fold>

          {preset && (
            <Fold title="Save settings" startOpen={false} summary={saved ? "saved" : changed.length ? "not saved" : undefined}>
              <p><input type="text" value={saveName} onChange={(e) => setSaveName(e.target.value)} aria-label="Name for the settings" placeholder="name, e.g. lp3-tuned" style={{ width: "100%" }} /></p>
              <p><input type="text" value={saveNote} onChange={(e) => setSaveNote(e.target.value)} aria-label="Note for the settings" placeholder="note (optional)" style={{ width: "100%" }} /></p>
              <p>
                <button type="button" style={{ marginLeft: 0 }} disabled={!usable || !unit || saveName.trim() === "" || saveName.trim() === preset.name} onClick={() => void saveSettings()}
                  title="A settings file with the values above, what they were based on, and this series’ sampling rate">Save these settings</button>
                {saveName.trim() === preset.name && <span className="sub"> Give it a name of its own.</span>}
              </p>
              {saved && <p className="ready">{saved}</p>}
            </Fold>
          )}

          {/* shown only when there are runs to compare, as pairing is shown only when a table is given (ADR 37ed, part 5) */}
          {!anyRuns ? (
            <p className="sub" data-runs="none">
              Runs to compare: none. Several detections of one series can be reviewed as one list.{" "}
              <input ref={runsPicker} type="file" accept=".json" style={{ display: "none" }} onChange={(e) => void chooseRunsFile(e.target.files?.[0])} aria-label="Runs file" />
              <button type="button" onClick={() => runsPicker.current?.click()}>Choose a runs file…</button>
              {result && !result.mergedFrom && <button type="button" onClick={keepRun}>Keep this detection as a run</button>}
              {runsNote && !runsNote.startsWith("No stored runs") && <span className="flag"> {runsNote}</span>}
            </p>
          ) : (
          <Fold title="Runs to compare" startOpen={false} summary={`${seriesRuns.length} of series ${seriesNo ?? ""}${result?.mergedFrom ? ", merged" : ""}`}>
            <p className="sub">
              Several detections of one series reviewed as one list: results stored in Igor experiments, runs here with different settings, or both.{" "}
              {props.folder ? `Stored runs load from ${props.folder.name}/${props.folder.dirs.runs} when a cell is opened.` : "Stored runs come from a runs file (tools/pxp_sct.py --runs)."}
            </p>
            <p>
              {/* the browser's own file control is kept out of sight: it opens wherever a dialog was last used */}
              <input ref={runsPicker} type="file" accept=".json" style={{ display: "none" }} onChange={(e) => void chooseRunsFile(e.target.files?.[0])} aria-label="Runs file" />
              <button type="button" style={{ marginLeft: 0 }} onClick={() => runsPicker.current?.click()}>{props.folder ? "Load a runs file from elsewhere…" : "Choose a runs file…"}</button>
            </p>
            {runsNote && <p className={runsNote.includes("stored runs") ? "sub" : "flag"}>{runsNote}</p>}
            {seriesRuns.length === 0 ? (
              <p className="sub">No runs of this series yet: load a runs file, or detect the series.</p>
            ) : (
              <>
                <table>
                  <thead><tr><th></th><th>Run</th><th>Events</th><th title="Not in every run">Disputed</th></tr></thead>
                  <tbody>
                    {seriesRuns.map((r, i) => (
                      <tr key={r.name}>
                        <td><span style={{ color: RUN_COLORS[i % RUN_COLORS.length] }}>■</span></td>
                        <td style={{ whiteSpace: "normal" }}>{r.name}</td>
                        <td>{r.times.length}</td>
                        <td>{runsSummary.disputed[i]}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p>
                  <button type="button" style={{ marginLeft: 0 }} disabled={!wave || !usable} onClick={mergeHere}>
                    Merge {seriesRuns.length === 1 ? "this run" : `these ${seriesRuns.length} runs`} into one list for review
                  </button>
                </p>
                <p>
                  <button type="button" style={{ marginLeft: 0 }} disabled={!result || !!result.mergedFrom || (kept[unit?.wave ?? ""] ?? []).some((r) => r.events === result.events)} onClick={keepRun}>
                    Keep this detection as a run
                  </button>
                </p>
                <p className="sub">
                  {runsSummary.shared} events are in every run. Events within {SAME_EVENT_S * 1000} ms of each other count as one.
                  {!usable ? " Choose settings first: they give the direction of the events and measure any event added by hand." : ""}
                </p>
                {result?.mergedFrom && (
                  <p className="ready">
                    The list under review is the merge of {result.mergedFrom.length} run{result.mergedFrom.length === 1 ? "" : "s"}: {result.events.length} events.
                    Turn down the ones that are not events; what stands goes on to smart concatenate.
                  </p>
                )}
              </>
            )}
          </Fold>
          )}
          {unit && result && (
              <Fold title="Amplitude against derivative" startOpen={false}
              summary={below ? `${found.length} events stand; ${below.either} below a threshold as typed` : undefined}>
              <p className="sub">
                Every event of the run, with the thresholds as typed. Green: in the view. Orange: turned down. Blue: added by hand.
                Red: lost in the last run. Click a point to show that event in the trace.
              </p>
              <Scatter dots={dots} peakThreshold_pA={usable ? usable.peakThreshold_pA : null} derivThreshold_pA_ms={usable ? usable.derivThreshold_pA_ms : null} onShow={centreOn} />
              {below && (
                <p className="sub">
                  Of the {found.length} events that stand, {below.peak} are below the peak threshold as typed and {below.deriv} below the derivative
                  threshold ({below.either} below one or the other). A guide to what a change would cost; the count that stands is from a run.
                </p>
              )}
            </Fold>
          )}

        </aside>
      )}

      <div className="main">
        <section className="card">
          <p className="tools">
            <button type="button" title="Show or hide the column of series and settings, to the left" className={side ? "on" : undefined} aria-pressed={side} onClick={() => setSide(!side)}>◧ Settings</button>
            <button type="button" title="Show or hide the column of distributions and the average, to the right" className={viewer ? "on" : undefined} aria-pressed={viewer} onClick={() => setViewer(!viewer)}>Viewer ◨</button>
            <button type="button" disabled={current === 0} onClick={() => goSeries(current - 1)}>◀ series</button>
            <strong>{unit ? unit.wave : "No series"}</strong>
            <span className="sub">{units.length ? `${current + 1} of ${units.length}` : ""}</span>
            <button type="button" disabled={isLast} onClick={() => goSeries(current + 1)}>series ▶</button>
            {!side && <button type="button" className="go" disabled={!usable || !wave || running !== null} onClick={() => void runThis()}>Detect</button>}
            {!side && progress && <progress value={progress.fraction} max={1} style={{ width: 90 }} />}
            <span className="sep" />
            <button type="button" onClick={() => pan(-0.5)}>◀</button>
            <button type="button" onClick={() => pan(0.5)}>▶</button>
            <button type="button" onClick={() => zoom(0.5)}>Zoom in</button>
            <button type="button" onClick={() => zoom(2)}>Zoom out</button>
            <button type="button" onClick={() => unit && setView([0, unit.duration])}>Whole series</button>
            {(rawY || derivY) && <button type="button" onClick={() => { setRawY(null); setDerivY(null); }}>Autoscale y</button>}
            <span className="sep" />
            <button type="button" disabled={previousStep === undefined} onClick={() => previousStep !== undefined && centreOn(previousStep)}>◀ {STEP_NOUN[stepBy]}</button>
            <button type="button" disabled={nextStep === undefined} onClick={() => nextStep !== undefined && centreOn(nextStep)}>{STEP_NOUN[stepBy]} ▶</button>
            <select value={stepBy} onChange={(e) => setStepBy(e.target.value as StepBy)} aria-label="Step by" title={`What the two step buttons move between; they work once the series has been detected. ${stepSays}`}>
              <option value="event">by event</option>
              <option value="burst">by burst{stepBy === "burst" ? ` (${bursts.length})` : ""}</option>
              <option value="lost">by event lost in the last run{result ? ` (${result.lostEvents.length})` : ""}</option>
              <option value="gained">by event gained in the last run{result ? ` (${result.gainedEvents.length})` : ""}</option>
            </select>
            {stepBy === "burst" && (
              <label className="goto">
                window <input type="text" inputMode="decimal" value={burstWindowText} onChange={(e) => setBurstWindowText(e.target.value)} aria-label="Burst window in seconds" /> s
              </label>
            )}
            <label className="goto">
              Go to <input type="text" inputMode="decimal" aria-label="Go to time in seconds" placeholder="s"
                onKeyDown={(e) => {
                  if (e.key !== "Enter") return;
                  const t = Number(e.currentTarget.value);
                  if (Number.isFinite(t)) centreOn(t);
                }} /> s
            </label>
            {loading && <span>{loading.startsWith("Reading") && <progress aria-label="Reading the series" style={{ width: 70 }} />} {loading}</span>}
          </p>
          <div data-view={`${t1.toFixed(4)} ${t2.toFixed(4)}`} title={`Blue: the baseline, the mean of the first ${usable ? usable.baseDuration_ms : ""} ms in view. Green: the peak threshold measured from it. Red: the derivative threshold. They follow the view and the settings. Drag a box on either display to zoom, then choose from its menu; shift and drag moves the trace; the wheel zooms. Events found in the view are marked when it is ${PREVIEW_MAX_S} s wide or less; wider than that, the marks are the last whole-series run.`}>
          <Plot wave={rawLayer !== "raw" && viewPiece?.smoothed ? viewPiece.smoothed : wave} back={rawLayer === "both" && viewPiece?.smoothed ? wave : null} noAxis
            t1={t1} t2={t2} scale={1e12} unit="pA" color="var(--ink)" height={rawH} tMin={0} tMax={unit?.duration ?? 1}
            onView={(a, b) => setView([a, b])} label="Raw trace"
            lines={usable && viewBaseline !== null ? [
              { y: viewBaseline, color: "var(--accent)", label: "baseline" },
              { y: viewBaseline + sign * usable.peakThreshold_pA * 1e-12, color: "var(--ok)", label: "peak threshold" },
            ] : []}
            markers={rawMarkers} onPick={adding && result ? addAt : result ? pickEvent : undefined} yRange={rawY} onYRange={setRawY} cursor={shownAt} />
          <Plot wave={derivLayer === "raw" && viewPiece?.rawDeriv ? viewPiece.rawDeriv : derivative ?? preview?.derivative ?? null}
            back={derivLayer === "both" ? viewPiece?.rawDeriv ?? null : null}
            t1={t1} t2={t2} scale={1e9} unit="pA/ms" color="var(--muted)" height={derivH} tMin={0} tMax={unit?.duration ?? 1}
            onView={(a, b) => setView([a, b])} label="Derivative" onPick={result ? pickEvent : undefined}
            lines={usable ? [{ y: sign * usable.derivThreshold_pA_ms * 1e-9, color: "var(--bad)", label: "derivative threshold" }] : []}
            markers={derivMarkers} yRange={derivY} onYRange={setDerivY} cursor={shownAt} />
          </div>
        </section>

        {unit && wave && result && (() => {
          const lead = (
            <>
              <strong>Review: series {unit.series.index}</strong>
              <label title="Written into the cell’s file as the reviewer">
                by <input type="text" value={reviewer} onChange={(e) => nameReviewer(e.target.value)} aria-label="Reviewer" placeholder="initials" style={{ width: "4em" }} />
              </label>
              {review.confirmed ? (
                <>
                  <span className="ready">confirmed</span>
                  <button type="button" onClick={() => changeReview(unit.wave, (rv) => ({ ...rv, confirmed: false }))}>Take back</button>
                </>
              ) : (
                <button type="button" disabled={reviewer.trim() === ""} onClick={() => confirmSeries(unit.wave)}
                  title="The file of a cell says “reviewed” once every one of its series is confirmed. Changing anything takes the confirmation back.">
                  Confirm series {unit.series.index}
                </button>
              )}
              <button type="button" className="go" disabled={reviewer.trim() === ""} onClick={confirmAndNext}>
                {review.confirmed ? "" : "Confirm, "}{isLast ? "join and save ▶" : "next series ▶"}
              </button>
              <button type="button" className={adding ? "on" : undefined} onClick={() => { setAdding(!adding); setAddNote(null); }}
                title="Then click the missed event, in a cell of the grid (a second click on the mark adds it) or in the raw trace (one click, just after its steepest part). It is measured with the settings of this run, and the thresholds do not apply.">
                {adding ? "Adding a missed event: done" : "Add a missed event"}
              </button>
              {addNote && <span className={addNote.startsWith("Not added") ? "flag" : "ready"}>{addNote}</span>}
              <span className="sep" />
            </>
          );
          return (
            <section className="card">
              {items.length === 0 ? (
                <>
                  <p className="tools">{lead}</p>
                  <p className="sub">No events were detected in this series. Confirm it to record that it was looked at.</p>
                </>
              ) : (
                <>
                {filtering && (
                  <p className="grid-filter" data-grid-filter={gridItems.length}>
                    Showing {gridItems.length} of {items.length} events: {rangeText(ranges)}, turned down or not. A page turned down or
                    restored acts on these alone; confirming the series covers all {items.length}.
                    <button type="button" onClick={() => setRanges({})}>Show all</button>
                  </p>
                )}
                {gridItems.length === 0 ? (
                  <p className="sub">No event of this series lies in {rangeText(ranges)}.</p>
                ) : (
                <ReviewGrid key={unit.wave} wave={wave} items={gridItems} view={rangeText(ranges)} sign={result.params.sign} runs={gridRuns} lead={lead}
                  onToggle={(item: ReviewItem) => changeReview(unit.wave, (rv) => toggleEvent(rv, item))}
                  average={average} onAverage={(item: ReviewItem) => changeReview(unit.wave, (rv) => toggleAverage(rv, item, average?.get(item.event.peakTime)))}
                  onPage={(page: ReviewItem[], rejected: boolean) => changeReview(unit.wave, (rv) => setRejected(rv, page, rejected))}
                  onAdd={adding ? addAt : undefined} onLead={centreOn} onShow={centreOn} focus={shownAt} onScale={setGridScale} />
                )}
                </>
              )}
            </section>
          );
        })()}
      </div>
      {viewer && unit && wave && result && (
        <Viewer wave={wave} standing={found} rejected={turnedDownEvents} inAverage={found.filter((e) => average?.get(e.peakTime)?.inAverage)}
          traceBefore_ms={result.params.traceOffset_ms} traceLength_ms={result.params.traceDuration_ms}
          placed={!!result.mergedFrom} scale={gridScale} panelHeight={Math.round(Math.max(90, Math.min(190, (windowH - 150) / 5 - 24)))}
          layers={behind.layers} shown={behind.shown} onShow={behind.onShow} tools={behind.tools}
          ranges={ranges} onRange={setRange}
          align={avgAlign} onAlign={setAvgAlign} maxRise={maxRiseOf(result.params)} />
      )}
    </div>
  );
}

function reviewText(r: SeriesReview | undefined): string {
  if (!r) return "";
  const parts = [];
  if (r.rejected.length) parts.push(`${r.rejected.length} turned down`);
  if (r.added.length) parts.push(`${r.added.length} added`);
  if (r.confirmed) parts.push("confirmed");
  return parts.join(", ");
}

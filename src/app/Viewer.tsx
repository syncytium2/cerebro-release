// The column to the right of the review grid: the standing events of the series
// in view as three cumulative distributions (amplitude, width, interval), amplitude
// against width as dots, and, at the bottom, their average. It follows the review: turning an event down
// or adding one redraws it.
//
// Behind the series in view, for comparison (Tony, 2026-11-13): the other series of the recording, each with a
// toggle, and a ghost, a saved cell chosen from the folder, drawn faint. "This will allow judging size and other
// properties when there is overlap between what looks like an artifact and a real event."
//
// A drag across the amplitude or width panel zooms it to that range, and the review grid then shows only the events
// in it (Tony, 2026-11-16: "zoom in on right plot (for example small amplitude events), show only those events in the
// 5x5"). A double-click, or the panel's button, shows all again.

import type { GridScale } from "./ReviewGrid.tsx";
import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { ALIGN_LABEL, averageEvent, cumulative, intervals, type AverageAlign, type AverageEvent, type AverageSet, type Cumulative, type MaxRiseSettings } from "../core/average.ts";
import type { DetectedEvent } from "../core/detect.ts";
import type { Wave } from "../core/igorOps.ts";
import { useTheme } from "./theme.ts";

const PAD_L = 30;
const PAD_B = 15;
const PAD_T = 4;

/** Something drawn behind the series in view: another series of this recording, or the ghost. */
export interface ViewerLayer {
  key: string;
  /** Shown on its toggle, e.g. "s2". */
  label: string;
  /** What its toggle's title says. */
  title: string;
  /** A CSS colour. */
  color: string;
  kind: "series" | "ghost";
  amplitudes: readonly number[];
  widths: readonly number[];
  intervals: readonly number[];
  /** Each alignment's, over a wide window, cut to the grid's for drawing; "loading" while worked out, null when none. */
  average: AverageSet | null | "loading";
}

/** The window every other layer's average is worked out over: wide enough for the grid's widest view. */
export const WIDE_BEFORE_S = 0.7;
export const WIDE_AFTER_S = 1.3;

/** The measures a range can be chosen on, and how each is read off an event, in the unit the panel shows. */
export type Measure = "amplitude" | "width";
export const MEASURES: Record<Measure, { label: string; unit: string; of: (e: DetectedEvent) => number }> = {
  amplitude: { label: "amplitude", unit: "pA", of: (e) => Math.abs(e.relPeak) * 1e12 },
  width: { label: "width", unit: "ms", of: (e) => e.fwhm * 1e3 },
};
/** A chosen range on each measure, [low, high] inclusive, in the panel's unit. */
export type Ranges = Partial<Record<Measure, [number, number]>>;
/** Whether an event lies in every range chosen. An event whose measure is not a number is outside any range. */
export function inRanges(e: DetectedEvent, ranges: Ranges): boolean {
  for (const m of Object.keys(ranges) as Measure[]) {
    const r = ranges[m];
    if (!r) continue;
    const v = MEASURES[m].of(e);
    if (!(v >= r[0] && v <= r[1])) return false;
  }
  return true;
}
export const rangeText = (ranges: Ranges) =>
  (Object.keys(ranges) as Measure[])
    .filter((m) => ranges[m])
    .map((m) => `${MEASURES[m].label} ${short(ranges[m]![0])} to ${short(ranges[m]![1])} ${MEASURES[m].unit}`)
    .join(", ");

const SERIES_COLORS = ["var(--cell0)", "var(--cell1)", "var(--cell3)", "var(--purple)", "var(--teal)", "var(--flag)"];
export const seriesColor = (i: number) => SERIES_COLORS[i % SERIES_COLORS.length];

function useCanvas(height: number, draw: (g: CanvasRenderingContext2D, width: number, css: CSSStyleDeclaration) => void, deps: unknown[]) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [width, setWidth] = useState(240);
  const theme = useTheme();
  useEffect(() => {
    const el = ref.current?.parentElement;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(Math.max(120, Math.floor(el.clientWidth))));
    ro.observe(el);
    setWidth(Math.max(120, Math.floor(el.clientWidth)));
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    const g = canvas.getContext("2d");
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, width, height);
    g.font = "10px system-ui, sans-serif";
    draw(g, width, getComputedStyle(canvas));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [width, height, theme, ...deps]);
  return ref;
}

/** A CSS colour as the canvas takes it: var(--x) read from the page. */
const resolve = (css: CSSStyleDeclaration, color: string) => {
  const m = /^var\((--[\w-]+)\)$/.exec(color);
  return m ? css.getPropertyValue(m[1]).trim() || "#888" : color;
};

/**
 * Where a distribution's axis ends: the largest value, unless a few far values would flatten the curve.
 * Then it ends a little past the 97th percentile, and the panel says how many lie beyond.
 */
function shownTo(sorted: readonly number[]): number {
  const max = sorted[sorted.length - 1];
  const p97 = sorted[Math.floor(0.97 * (sorted.length - 1))];
  return sorted.length >= 20 && max > 2 * p97 && p97 > 0 ? 1.15 * p97 : max;
}

const short = (v: number) => (Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 10 ? v.toFixed(1) : v.toPrecision(2));

/** How a layer is drawn behind the series in view. */
const LINE = { series: { width: 1, alpha: 0.75, dash: [] as number[] }, ghost: { width: 1.5, alpha: 0.35, dash: [4, 3] } };

interface Behind { dist: Cumulative | null; color: string; kind: ViewerLayer["kind"] }

/** One measure as a cumulative distribution: the fraction of events at or below each value. */
function Dist(props: {
  title: string; unit: string; dist: Cumulative | null; behind: Behind[]; height: number; note?: string;
  /** The range the panel is zoomed to; each curve is then the distribution of its values inside it. */
  range?: [number, number] | null;
  /** Given when a range can be chosen by dragging across the panel. */
  onRange?: (range: [number, number] | null) => void;
}) {
  const { dist, range } = props;
  const inside = (s: readonly number[]) => (range ? s.filter((x) => x >= range[0] && x <= range[1]) : s);
  const beyond = dist && !range ? dist.sorted.filter((x) => x > shownTo(dist.sorted)).length : 0;
  const shownCount = dist ? inside(dist.sorted).length : 0;
  /** The axis as last drawn, to turn a drag into values. */
  const axis = useRef<{ lo: number; hi: number; plotW: number } | null>(null);
  const [drag, setDrag] = useState<{ x0: number; x1: number } | null>(null);
  const ref = useCanvas(props.height, (g, width, css) => {
    const v = (name: string, or: string) => css.getPropertyValue(name).trim() || or;
    const line = v("--line", "#444");
    const muted = v("--muted", "#888");
    const plotW = width - PAD_L - 4;
    const plotH = props.height - PAD_B - PAD_T;
    g.strokeStyle = line;
    g.strokeRect(PAD_L + 0.5, PAD_T + 0.5, plotW, plotH);
    g.fillStyle = muted;
    g.fillText("1", PAD_L - 9, PAD_T + 9);
    g.fillText("0", PAD_L - 9, PAD_T + plotH);
    const all = [dist, ...props.behind.map((b) => b.dist)].filter((d): d is Cumulative => !!d);
    if (all.length === 0) {
      axis.current = null;
      g.fillText("nothing to show", PAD_L + 6, PAD_T + 14);
      return;
    }
    // one axis for every curve shown, so they can be compared
    let lo = Math.min(0, ...all.map((d) => d.sorted[0]));
    const top = Math.max(...all.map((d) => shownTo(d.sorted)));
    let hi = top > lo ? top : lo + 1;
    if (range) [lo, hi] = range[1] > range[0] ? range : [range[0], range[0] + 1e-9];
    axis.current = { lo, hi, plotW };
    const X = (x: number) => PAD_L + ((x - lo) / (hi - lo)) * plotW;
    const Y = (f: number) => PAD_T + plotH - f * plotH;
    const curve = (every: readonly number[]) => {
      const s = inside(every);
      if (s.length === 0) return;
      g.beginPath();
      g.moveTo(X(s[0]), Y(0));
      for (let i = 0; i < s.length && s[i] <= hi; i++) {
        g.lineTo(X(s[i]), Y(i / s.length));
        g.lineTo(X(s[i]), Y((i + 1) / s.length));
      }
      if (s[s.length - 1] > hi) g.lineTo(X(hi), Y(s.filter((x) => x <= hi).length / s.length));
      g.stroke();
    };
    g.save();
    g.beginPath();
    g.rect(PAD_L, PAD_T, plotW, plotH);
    g.clip();
    for (const b of props.behind) {
      if (!b.dist) continue;
      const how = LINE[b.kind];
      g.strokeStyle = resolve(css, b.color);
      g.globalAlpha = how.alpha;
      g.lineWidth = how.width;
      g.setLineDash(how.dash);
      curve(b.dist.sorted);
    }
    g.globalAlpha = 1;
    g.setLineDash([]);
    if (dist && shownCount > 0) {
      // the half-way line and the median of the series in view (of the values in the range, when zoomed)
      const s = inside(dist.sorted);
      const median = range ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : dist.median;
      g.strokeStyle = line;
      g.setLineDash([3, 3]);
      g.beginPath();
      g.moveTo(PAD_L, Y(0.5));
      g.lineTo(X(median), Y(0.5));
      g.lineTo(X(median), Y(0));
      g.stroke();
      g.setLineDash([]);
      g.strokeStyle = v("--ok", "#3fc9a6");
      g.lineWidth = 2;
      curve(dist.sorted);
    }
    g.restore();
    g.lineWidth = 1;
    g.fillStyle = muted;
    g.fillText(short(lo), PAD_L, props.height - 3);
    const end = `${short(hi)} ${props.unit}`;
    g.fillText(end, width - 4 - g.measureText(end).width, props.height - 3);
  }, [dist, props.behind, props.unit, range]);
  const xIn = (e: ReactPointerEvent<HTMLElement>) => e.clientX - e.currentTarget.getBoundingClientRect().left;
  const value = (x: number) => {
    const a = axis.current!;
    return a.lo + ((Math.max(PAD_L, Math.min(PAD_L + a.plotW, x)) - PAD_L) / a.plotW) * (a.hi - a.lo);
  };
  const choosing = !!props.onRange;
  return (
    <div className="viewer-panel">
      <p className="viewer-title">
        <strong>{props.title}</strong>
        <span className="sub">
          {dist && range ? ` ${shownCount} of ${dist.sorted.length} from ${short(range[0])} to ${short(range[1])} ${props.unit}` : dist ? ` ${dist.sorted.length} values, median ${short(dist.median)} ${props.unit}` : ""}
          {beyond ? `; ${beyond} beyond the axis, largest ${short(dist!.sorted[dist!.sorted.length - 1])}` : ""}{props.note ? ` ${props.note}` : ""}
        </span>
        {range && props.onRange && (
          <button type="button" className="range-clear" title="Show the whole distribution, and every event in the grid" onClick={() => props.onRange!(null)}>
            ✕ all
          </button>
        )}
      </p>
      <div className="dist-plot" data-range={range ? `${range[0]},${range[1]}` : undefined}
        title={choosing ? "Drag across to zoom in and show only those events in the grid; double-click to show all" : undefined}
        style={{ cursor: choosing && dist ? "col-resize" : undefined }}
        onPointerDown={(e) => {
          if (!choosing || !axis.current || e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          setDrag({ x0: xIn(e), x1: xIn(e) });
        }}
        onPointerMove={(e) => drag && setDrag({ ...drag, x1: xIn(e) })}
        onPointerUp={(e) => {
          if (!drag) return;
          const x1 = xIn(e);
          setDrag(null);
          if (Math.abs(x1 - drag.x0) < 4 || !axis.current) return;
          const [a, b] = [value(drag.x0), value(x1)].sort((p, q) => p - q);
          props.onRange!([a, b]);
        }}
        onPointerCancel={() => setDrag(null)}
        onDoubleClick={() => range && props.onRange?.(null)}>
        <canvas ref={ref} style={{ width: "100%", height: props.height }} role="img" aria-label={`${props.title}, cumulative distribution`} />
        {drag && Math.abs(drag.x1 - drag.x0) >= 1 && (
          <div className="dist-drag" style={{ left: Math.min(drag.x0, drag.x1), width: Math.abs(drag.x1 - drag.x0), top: PAD_T, height: props.height - PAD_B - PAD_T }} />
        )}
      </div>
    </div>
  );
}

/** An average cut to the window [-before, after] about its alignment time; null when it does not reach that far. */
function cut(avg: AverageEvent, before_s: number, after_s: number): Wave | null {
  const w = avg.wave;
  const i0 = Math.round((-before_s - w.x0) / w.dx);
  const i1 = Math.round((after_s - w.x0) / w.dx);
  if (i0 < 0 || i1 >= w.y.length || i1 <= i0) return null;
  return { y: w.y.subarray(i0, i1 + 1), x0: w.x0 + i0 * w.dx, dx: w.dx };
}

/** What each alignment's average is, for the panel's title. */
const ALIGN_TITLE: Record<AverageAlign, string> = {
  peak: "Each event in the average lined up on its peak (the smoothed trace's extreme), its own baseline taken off. Not Igor's average.",
  rise50: "Each event in the average lined up on its 50% rise crossing on the recorded trace, to the nearest sample, its own baseline taken off. Events with no 50% rise are left out. Not Igor's average.",
  maxRise: "Igor's alignment (recalculateAverages5): each event lined up on the steepest point of its rise, found again on the recorded trace about its derivative peak, with Igor's baseline window before it. With the grid at the trace offset and duration this is Igor's _ave (checked on five PSC series, docs/parity.md).",
};

function Average(props: { wave: Wave | null; n: number; cut: number; unaligned: number; align: AverageAlign; onAlign?: (a: AverageAlign) => void; canMaxRise: boolean; height: number; range: [number, number] | null; behind: { wave: Wave; color: string; kind: ViewerLayer["kind"] }[] }) {
  const { wave } = props;
  const ref = useCanvas(props.height, (g, width, css) => {
    const v = (name: string, or: string) => css.getPropertyValue(name).trim() || or;
    const plotW = width - PAD_L - 4;
    const plotH = props.height - PAD_B - PAD_T;
    g.strokeStyle = v("--line", "#444");
    g.strokeRect(PAD_L + 0.5, PAD_T + 0.5, plotW, plotH);
    g.fillStyle = v("--muted", "#888");
    if (!wave && props.behind.length === 0) {
      g.fillText("no event in the average", PAD_L + 6, PAD_T + 14);
      return;
    }
    let lo = Infinity;
    let hi = -Infinity;
    if (props.range) {
      // the grid's "Same" scale: the same pA about the baseline as every cell of the grid
      [lo, hi] = props.range;
    } else {
      for (const w of [wave, ...props.behind.map((b) => b.wave)]) {
        if (!w) continue;
        for (const y of w.y) {
          if (y < lo) lo = y;
          if (y > hi) hi = y;
        }
      }
      if (!(hi > lo)) hi = lo + 1e-12;
      const pad = 0.06 * (hi - lo);
      lo -= pad;
      hi += pad;
    }
    const ref = wave ?? props.behind[0].wave;
    const t0 = ref.x0;
    const t1 = ref.x0 + (ref.y.length - 1) * ref.dx;
    const X = (t: number) => PAD_L + ((t - t0) / (t1 - t0)) * plotW;
    const Y = (y: number) => PAD_T + plotH - ((y - lo) / (hi - lo)) * plotH;
    // zero (the baseline) and the time of the peak
    g.strokeStyle = v("--line", "#444");
    g.setLineDash([3, 3]);
    g.beginPath();
    g.moveTo(PAD_L, Y(0));
    g.lineTo(PAD_L + plotW, Y(0));
    g.moveTo(X(0), PAD_T);
    g.lineTo(X(0), PAD_T + plotH);
    g.stroke();
    g.setLineDash([]);
    g.save();
    g.beginPath();
    g.rect(PAD_L, PAD_T, plotW, plotH);
    g.clip();
    const trace = (w: Wave) => {
      g.beginPath();
      for (let i = 0; i < w.y.length; i++) {
        const x = X(w.x0 + i * w.dx);
        if (i === 0) g.moveTo(x, Y(w.y[i]));
        else g.lineTo(x, Y(w.y[i]));
      }
      g.stroke();
    };
    for (const b of props.behind) {
      const how = LINE[b.kind];
      g.strokeStyle = resolve(css, b.color);
      g.globalAlpha = how.alpha;
      g.lineWidth = how.width;
      g.setLineDash(how.dash);
      trace(b.wave);
    }
    g.globalAlpha = 1;
    g.setLineDash([]);
    if (wave) {
      g.strokeStyle = v("--ink", "#ddd");
      g.lineWidth = 1.5;
      trace(wave);
    }
    g.restore();
    g.lineWidth = 1;
    g.fillStyle = v("--muted", "#888");
    g.fillText(short(hi * 1e12), 2, PAD_T + 9);
    g.fillText(short(lo * 1e12), 2, PAD_T + plotH);
    g.fillText(`${short(t0 * 1e3)}`, PAD_L, props.height - 3);
    const end = `${short(t1 * 1e3)} ms`;
    g.fillText(end, width - 4 - g.measureText(end).width, props.height - 3);
  }, [wave, props.range, props.behind]);
  return (
    <div className="viewer-panel">
      <p className="viewer-title" title={ALIGN_TITLE[props.align]}>
        <strong>Average</strong>
        <span className="sub"> {props.n} events, pA{props.cut ? `; ${props.cut} too near an end` : ""}{props.unaligned ? `; ${props.unaligned} with nothing to align on` : ""}; 0 ms at the</span>{" "}
        <select className="align-choice" value={props.align} onChange={(e) => props.onAlign?.(e.target.value as AverageAlign)} aria-label="Line the events of the average up on">
          {(Object.keys(ALIGN_LABEL) as AverageAlign[]).map((a) => (
            <option key={a} value={a} disabled={a === "maxRise" && !props.canMaxRise}>{ALIGN_LABEL[a]}</option>
          ))}
        </select>
      </p>
      <canvas ref={ref} style={{ width: "100%", height: props.height }} role="img" aria-label="Average event" />
    </div>
  );
}

/** Events as points, amplitude against width; one set per layer drawn. */
interface PointSet { label: string; amplitudes: readonly number[]; widths: readonly number[]; color: string; kind: ViewerLayer["kind"] | "current" }

/**
 * Amplitude (y) against width (x), one dot per event (Tony, 2026-12-04: "amp (y) vs width (x) for the current series,
 * and for all series"). "This series" draws the series in view alone; "all series" draws every series of the cell,
 * whatever is ticked behind, the series in view on top. A box dragged across it chooses an amplitude and a width range at once,
 * as a drag on either distribution does, and the grid then shows only the events inside; a double-click shows all.
 */
function AmpWidth(props: {
  current: PointSet; all: PointSet[]; height: number; placed: boolean;
  /** The series in view's events turned down in review, drawn orange (Tony, 2026-12-04). */
  rejected: PointSet;
  ranges: Ranges; onRanges?: (amplitude: [number, number] | null, width: [number, number] | null) => void;
}) {
  const [every, setEvery] = useState(false);
  const sets = useMemo(() => (every ? props.all : [props.current]), [every, props.all, props.current]);
  const nDown = props.rejected.amplitudes.length;
  const aRange = props.ranges.amplitude ?? null;
  const wRange = props.ranges.width ?? null;
  const zoomed = !!(aRange || wRange);
  const ok = (s: PointSet, i: number) => Number.isFinite(s.amplitudes[i]) && Number.isFinite(s.widths[i]);
  const inBox = (s: PointSet, i: number) =>
    (!aRange || (s.amplitudes[i] >= aRange[0] && s.amplitudes[i] <= aRange[1])) && (!wRange || (s.widths[i] >= wRange[0] && s.widths[i] <= wRange[1]));
  let total = 0;
  let boxed = 0;
  for (const s of sets) for (let i = 0; i < s.amplitudes.length; i++) if (ok(s, i)) { total++; if (inBox(s, i)) boxed++; }
  // the grid shows the series in view alone, so with every series drawn the box's count for it is given too
  // the grid shows turned-down events too, so they count for the box as the grid counts them
  let boxedHere = 0;
  for (const s of [props.current, props.rejected]) for (let i = 0; i < s.amplitudes.length; i++) if (ok(s, i) && inBox(s, i)) boxedHere++;
  /** The axes as last drawn, to turn a dragged box into values. */
  const axis = useRef<{ x0: number; x1: number; y0: number; y1: number; plotW: number; plotH: number } | null>(null);
  const [drag, setDrag] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const ref = useCanvas(props.height, (g, width, css) => {
    const v = (name: string, or: string) => css.getPropertyValue(name).trim() || or;
    const muted = v("--muted", "#888");
    const plotW = width - PAD_L - 4;
    const plotH = props.height - PAD_B - PAD_T;
    g.strokeStyle = v("--line", "#444");
    g.strokeRect(PAD_L + 0.5, PAD_T + 0.5, plotW, plotH);
    g.fillStyle = muted;
    if (props.placed) {
      axis.current = null;
      g.fillText("widths are not measured for a saved list", PAD_L + 6, PAD_T + 14);
      return;
    }
    const xs: number[] = [];
    const ys: number[] = [];
    for (const s of [...sets, props.rejected]) for (let i = 0; i < s.amplitudes.length; i++) if (ok(s, i)) { xs.push(s.widths[i]); ys.push(s.amplitudes[i]); }
    if (xs.length === 0) {
      axis.current = null;
      g.fillText("nothing to show", PAD_L + 6, PAD_T + 14);
      return;
    }
    // Every event is inside the axes: the events that stand apart from the cloud are what this panel is for, so the
    // axis does not end short of them as a distribution's does (Tony, 2026-12-14). A box zooms in on the cloud.
    const top = (a: number[]) => { const t = 1.05 * Math.max(...a); return t > 0 ? t : 1; };
    const [x0, x1] = wRange && wRange[1] > wRange[0] ? wRange : [0, top(xs)];
    const [y0, y1] = aRange && aRange[1] > aRange[0] ? aRange : [0, top(ys)];
    const X = (w: number) => PAD_L + ((w - x0) / (x1 - x0)) * plotW;
    const Y = (a: number) => PAD_T + plotH - ((a - y0) / (y1 - y0)) * plotH;
    axis.current = { x0, x1, y0, y1, plotW, plotH };
    g.save();
    g.beginPath();
    g.rect(PAD_L, PAD_T, plotW, plotH);
    g.clip();
    // Turned down first, a little larger, so no event that stands is hidden under one (Tony, 2026-12-04: "ensure that
    // any green dot is not hidden by an orange dot"); one under a green dot shows as an orange rim around it.
    g.fillStyle = v("--flag", "#f39c4a");
    g.globalAlpha = 0.9;
    for (let i = 0; i < props.rejected.amplitudes.length; i++) if (ok(props.rejected, i)) g.fillRect(X(props.rejected.widths[i]) - 2.25, Y(props.rejected.amplitudes[i]) - 2.25, 4.5, 4.5);
    // then the series in view, so that with every series drawn the others, each in its own colour, are not hidden
    // under it (it usually has the most events)
    for (const s of [...sets].sort((p, q) => (q.kind === "current" ? 1 : 0) - (p.kind === "current" ? 1 : 0))) {
      const front = s.kind === "current";
      g.fillStyle = front ? v("--ok", "#3fc9a6") : resolve(css, s.color);
      g.globalAlpha = front ? 0.85 : 0.7;
      const d = front ? 2.5 : 2;
      for (let i = 0; i < s.amplitudes.length; i++) if (ok(s, i)) g.fillRect(X(s.widths[i]) - d / 2, Y(s.amplitudes[i]) - d / 2, d, d);
    }
    g.restore();
    g.globalAlpha = 1;
    g.fillStyle = muted;
    g.fillText(short(y1), 2, PAD_T + 9);
    g.fillText(short(y0), 2, PAD_T + plotH);
    g.fillText(short(x0), PAD_L, props.height - 3);
    const end = `${short(x1)} ms`;
    g.fillText(end, width - 4 - g.measureText(end).width, props.height - 3);
  }, [sets, props.rejected, aRange, wRange, props.placed]);
  const at = (e: ReactPointerEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const toValues = (px: number, py: number) => {
    const a = axis.current!;
    const cx = Math.max(PAD_L, Math.min(PAD_L + a.plotW, px));
    const cy = Math.max(PAD_T, Math.min(PAD_T + a.plotH, py));
    return { w: a.x0 + ((cx - PAD_L) / a.plotW) * (a.x1 - a.x0), amp: a.y0 + ((PAD_T + a.plotH - cy) / a.plotH) * (a.y1 - a.y0) };
  };
  const choosing = !!props.onRanges && !props.placed;
  return (
    <div className="viewer-panel">
      <p className="viewer-title">
        <strong>Amplitude against width</strong>
        <span className="sub" data-amp-width-count={zoomed ? boxedHere : total}> {zoomed ? `${boxed} of ${total} in the box${every ? `, ${boxedHere} of them in this series` : ""}` : `${total} events${every ? " in every series" : ""}`}{nDown ? <>, <span style={{ color: "var(--flag)" }}>■ {nDown} turned down</span></> : ""}, pA against ms</span>
        {every && props.all.length > 1 && (
          <span className="sub"> {props.all.map((p) => (
            <span key={p.label} style={{ color: p.kind === "current" ? "var(--ok)" : p.color }}>■ {p.label} </span>
          ))}</span>
        )}
        <span className="chips viewer-switch" role="group" aria-label="Which series">
          <button type="button" className={every ? undefined : "on"} aria-pressed={!every} onClick={() => setEvery(false)} title="The series in view alone">this series</button>
          <button type="button" className={every ? "on" : undefined} aria-pressed={every} onClick={() => setEvery(true)} title="Every series of the cell, whatever is ticked behind">all series</button>
        </span>
        {zoomed && props.onRanges && (
          <button type="button" className="range-clear" title="Show every event, here and in the grid" onClick={() => props.onRanges!(null, null)}>✕ all</button>
        )}
      </p>
      <div className="dist-plot" data-amp-width={zoomed ? "zoomed" : "all"}
        title={choosing ? "Drag a box to show only those events in the grid; double-click to show all" : undefined}
        style={{ cursor: choosing ? "crosshair" : undefined }}
        onPointerDown={(e) => {
          if (!choosing || !axis.current || e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          const p = at(e);
          setDrag({ x0: p.x, y0: p.y, x1: p.x, y1: p.y });
        }}
        onPointerMove={(e) => { if (drag) { const p = at(e); setDrag({ ...drag, x1: p.x, y1: p.y }); } }}
        onPointerUp={(e) => {
          if (!drag) return;
          const p = at(e);
          setDrag(null);
          const wide = Math.abs(p.x - drag.x0) >= 4;
          const tall = Math.abs(p.y - drag.y0) >= 4;
          if ((!wide && !tall) || !axis.current) return;
          const a = toValues(drag.x0, drag.y0);
          const b = toValues(p.x, p.y);
          props.onRanges!(
            tall ? [Math.min(a.amp, b.amp), Math.max(a.amp, b.amp)] : aRange,
            wide ? [Math.min(a.w, b.w), Math.max(a.w, b.w)] : wRange,
          );
        }}
        onPointerCancel={() => setDrag(null)}
        onDoubleClick={() => zoomed && props.onRanges?.(null, null)}>
        <canvas ref={ref} style={{ width: "100%", height: props.height }} role="img" aria-label="Amplitude against width, one dot per event" />
        {drag && (
          <div className="dist-drag dist-box" style={{ left: Math.min(drag.x0, drag.x1), width: Math.abs(drag.x1 - drag.x0), top: Math.min(drag.y0, drag.y1), height: Math.abs(drag.y1 - drag.y0) }} />
        )}
      </div>
    </div>
  );
}

export function Viewer(props: {
  wave: Wave;
  /** The events that stand, in peak-time order. */
  standing: readonly DetectedEvent[];
  /** The series' events turned down in review. */
  rejected?: readonly DetectedEvent[];
  /** Those of them that are in the average. */
  inAverage: readonly DetectedEvent[];
  traceBefore_ms: number;
  traceLength_ms: number;
  /** Set when the events were placed at saved times and not measured: no widths, amplitudes for drawing only. */
  placed: boolean;
  /** Height of each of the five panels' plots, px. */
  panelHeight: number;
  /** The review grid's scale: the average is drawn over the same window and, in "Same", the same pA. */
  scale?: GridScale | null;
  /** The other series and the ghost, which can be drawn behind; which of them are. */
  layers?: readonly ViewerLayer[];
  shown?: ReadonlySet<string>;
  onShow?: (key: string, on: boolean) => void;
  /** Controls put under the toggles: the ghost's chooser. */
  tools?: ReactNode;
  /** The ranges the panels are zoomed to; the grid shows only the events inside them. */
  ranges?: Ranges;
  onRange?: (measure: Measure, range: [number, number] | null) => void;
  /** What the average lines its events up on (Tony, 2026-12-10), and the settings Igor's alignment needs. */
  align?: AverageAlign;
  onAlign?: (a: AverageAlign) => void;
  maxRise?: MaxRiseSettings | null;
}) {
  const align = props.align === "maxRise" && !props.maxRise ? "peak" : (props.align ?? "peak");
  const amplitude = useMemo(() => cumulative(props.standing.map(MEASURES.amplitude.of)), [props.standing]);
  const width = useMemo(() => cumulative(props.standing.map(MEASURES.width.of)), [props.standing]);
  const choose = (m: Measure) => (props.onRange ? (r: [number, number] | null) => props.onRange!(m, r) : undefined);
  const interval = useMemo(() => cumulative(intervals(props.standing.map((e) => e.peakTime))), [props.standing]);
  const before_s = props.scale?.before_s ?? props.traceBefore_ms * 1e-3;
  const after_s = props.scale?.after_s ?? props.traceLength_ms * 1e-3;
  const average = useMemo(
    () => averageEvent(props.wave, props.inAverage, before_s, after_s, align, props.maxRise ?? undefined),
    [props.wave, props.inAverage, before_s, after_s, align, props.maxRise],
  );
  const on = useMemo(() => (props.layers ?? []).filter((l) => props.shown?.has(l.key)), [props.layers, props.shown]);
  const behind = useMemo(() => {
    const of = (pick: (l: ViewerLayer) => readonly number[]) => on.map((l) => ({ dist: cumulative([...pick(l)]), color: l.color, kind: l.kind }));
    return {
      amplitude: of((l) => l.amplitudes),
      width: of((l) => l.widths),
      interval: of((l) => l.intervals),
      average: on.flatMap((l) => {
        const a = l.average && l.average !== "loading" ? l.average[align] : null;
        const w = a ? cut(a, before_s, after_s) : null;
        return w ? [{ wave: w, color: l.color, kind: l.kind }] : [];
      }),
    };
  }, [on, before_s, after_s, align]);
  // amplitude against width: the series in view, what is ticked behind, and every series of the cell
  const points = useMemo(() => {
    const current: PointSet = { label: "in view", amplitudes: props.standing.map(MEASURES.amplitude.of), widths: props.standing.map(MEASURES.width.of), color: "var(--ok)", kind: "current" };
    const set = (l: ViewerLayer): PointSet => ({ label: l.label, amplitudes: l.amplitudes, widths: l.widths, color: l.color, kind: l.kind });
    const down = props.rejected ?? [];
    const rejected: PointSet = { label: "turned down", amplitudes: down.map(MEASURES.amplitude.of), widths: down.map(MEASURES.width.of), color: "var(--flag)", kind: "current" };
    return { current, rejected, all: [...(props.layers ?? []).filter((l) => l.kind === "series").map(set), current] };
  }, [props.standing, props.rejected, props.layers]);
  const setBoth = props.onRange
    ? (a: [number, number] | null, w: [number, number] | null) => { props.onRange!("amplitude", a); props.onRange!("width", w); }
    : undefined;
  return (
    <aside className="viewer card" aria-label="Distributions and average">
      {(props.layers?.length ?? 0) > 0 && (
        <p className="viewer-layers" aria-label="Drawn behind">
          <span className="sub">behind:</span>
          {props.layers!.map((l) => (
            <label key={l.key} title={l.title} className={l.kind === "ghost" ? "ghost" : undefined}>
              <input type="checkbox" checked={props.shown?.has(l.key) ?? false} onChange={(e) => props.onShow?.(l.key, e.target.checked)} aria-label={`Draw ${l.label} behind`} />
              <span style={{ color: l.color }}>{l.kind === "ghost" ? "┅" : "━"}</span> {l.label}{l.average === "loading" && props.shown?.has(l.key) ? " …" : ""}
            </label>
          ))}
        </p>
      )}
      {props.tools}
      <Dist title="Amplitude" unit="pA" dist={amplitude} behind={behind.amplitude} height={props.panelHeight} note={props.placed ? "(for drawing only: not measured)" : undefined}
        range={props.ranges?.amplitude ?? null} onRange={choose("amplitude")} />
      <Dist title="Width" unit="ms" dist={width} behind={behind.width} height={props.panelHeight} note={props.placed ? "(not measured for a saved list)" : "at half amplitude"}
        range={props.ranges?.width ?? null} onRange={props.placed ? undefined : choose("width")} />
      <AmpWidth current={points.current} rejected={points.rejected} all={points.all} height={props.panelHeight} placed={props.placed}
        ranges={props.ranges ?? {}} onRanges={setBoth} />
      <Dist title="Interval" unit="s" dist={interval} behind={behind.interval} height={props.panelHeight} />
      <Average wave={average?.wave ?? null} n={average?.n ?? 0} cut={average?.cut ?? 0} unaligned={average?.unaligned ?? 0}
        align={align} onAlign={props.onAlign} canMaxRise={!!props.maxRise} height={props.panelHeight} range={props.scale?.range ?? null} behind={behind.average} />
    </aside>
  );
}

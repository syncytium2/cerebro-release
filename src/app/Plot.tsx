// A trace drawn on a canvas, for recordings far longer than the screen is wide:
// each pixel column gets the lowest and highest sample that falls in it. Wheel
// zooms about the pointer. The x range is owned by the parent so two plots can
// share it; so is the y range, when the parent sets one.
//
// With `onYRange` given the plot zooms as an Igor graph does: drag a box, then
// choose from the menu that appears: expand (the box becomes the view),
// horizontal or vertical expand, or the three shrinks (the view becomes the
// box). Shift and drag moves the trace sideways. Without it, a drag moves.

import { useEffect, useMemo, useRef, useState } from "react";
import { useTheme } from "./theme.ts";
import { drawTimeAxis } from "./timeAxisDraw.ts";
import type { Wave } from "../core/igorOps.ts";
import { minMaxColumns } from "../core/preview.ts";

export interface PlotMarker {
  x: number;
  /** Data y; omitted for a tick along the top edge. */
  y?: number;
  color: string;
  /** "x": a cross in place of a dot, for an event that was turned down. */
  shape?: "dot" | "x";
  /** Shown when the pointer is on the mark. */
  title?: string;
}
export interface PlotLine {
  y: number;
  color: string;
  label: string;
}

export interface PlotProps {
  wave: Wave | null;
  t1: number;
  t2: number;
  /** Multiplies data for the axis labels, e.g. 1e12 for A shown as pA. */
  scale: number;
  unit: string;
  color: string;
  height: number;
  lines?: PlotLine[];
  markers?: PlotMarker[];
  /** Limits for panning and zooming out, s. */
  tMin: number;
  tMax: number;
  onView: (t1: number, t2: number) => void;
  label: string;
  /** When given, a click that is not a drag reports the time under the pointer. */
  onPick?: (t: number) => void;
  /** The y range to draw, in data units; null or absent fits the trace in view. */
  yRange?: [number, number] | null;
  /** Given, a drag draws a zoom box, and vertical zooms are reported here (null: fit again). */
  onYRange?: (range: [number, number] | null) => void;
  /** A time to mark with a pulsing diamond at the top edge: the event under review. Drawn only while it is in view. */
  cursor?: number | null;
  /** A second trace drawn behind `wave`, dimmer: the trace as recorded behind its smoothed version. */
  back?: Wave | null;
  /** No time labels: the display below carries the axis for both. */
  noAxis?: boolean;
}

/** The blink of everything that marks the event under review starts from one clock, so the marks pulse together. */
export const BLINK_MS = 1800;
export const blinkDelay = () => `${-(Math.round(performance.now()) % BLINK_MS)}ms`;

/** A box dragged on the plot, in canvas pixels, waiting for a choice from its menu. */
interface Box { x1: number; x2: number; y1: number; y2: number }

const PAD_LEFT = 62;
const AXIS_H = 18;

export function Plot(p: PlotProps) {
  const theme = useTheme();
  const ref = useRef<HTMLCanvasElement>(null);
  const [width, setWidth] = useState(900);
  const drag = useRef<{ x: number; y: number; t1: number; t2: number; moved: boolean; box: boolean } | null>(null);
  const [box, setBox] = useState<Box | null>(null);
  /** The y range last drawn, for turning a box into data. */
  const drawn = useRef<{ lo: number; hi: number } | null>(null);
  const PAD_BOTTOM = p.noAxis ? 0 : AXIS_H;
  /** The text of the mark under the pointer. */
  const [tip, setTip] = useState<{ x: number; text: string } | null>(null);

  useEffect(() => {
    const el = ref.current?.parentElement;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(Math.max(300, Math.floor(el.clientWidth))));
    ro.observe(el);
    setWidth(Math.max(300, Math.floor(el.clientWidth)));
    return () => ro.disconnect();
  }, []);

  // Lowest and highest of the trace in each column of pixels. For a whole series this reads every sample, so it is
  // kept until the trace, the view or the width changes; the lines and marks can be drawn again without it.
  const { wave, t1, t2 } = p;
  const columns = useMemo(() => {
    if (!wave || !(t2 > t1)) return null;
    const cols = Math.max(1, Math.floor(width - PAD_LEFT));
    return { cols, ...minMaxColumns(wave, t1, t2, cols) };
  }, [wave, t1, t2, width]);
  const back = p.back ?? null;
  // set once for each time marked: a delay worked out again on a later drawing would shift the pulse
  const cursorDelay = useMemo(blinkDelay, [p.cursor]);
  const backColumns = useMemo(() => {
    if (!back || !(t2 > t1)) return null;
    const cols = Math.max(1, Math.floor(width - PAD_LEFT));
    return { cols, ...minMaxColumns(back, t1, t2, cols) };
  }, [back, t1, t2, width]);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = width * dpr;
    canvas.height = p.height * dpr;
    const g = canvas.getContext("2d");
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const css = getComputedStyle(canvas);
    const ink = css.getPropertyValue("--muted").trim() || "#666";
    void theme;
    const resolveColor = (c: string) => {
      const m = /^var\((--[\w-]+)\)$/.exec(c);
      return m ? css.getPropertyValue(m[1]).trim() || "#444" : c;
    };
    const grid = css.getPropertyValue("--line").trim() || "#ccc";
    g.clearRect(0, 0, width, p.height);
    const plotW = width - PAD_LEFT;
    const plotH = p.height - PAD_BOTTOM;
    g.font = "11px system-ui, sans-serif";
    g.fillStyle = ink;

    if (!p.wave || !(p.t2 > p.t1) || !columns) {
      g.fillText("No trace loaded", PAD_LEFT + 8, 20);
      return;
    }
    const cols = columns!.cols;
    const { min, max } = columns!;
    let lo = Infinity;
    let hi = -Infinity;
    for (let c = 0; c < cols; c++) {
      if (min[c] < lo) lo = min[c];
      if (max[c] > hi) hi = max[c];
      if (backColumns) {
        if (backColumns.min[c] < lo) lo = backColumns.min[c];
        if (backColumns.max[c] > hi) hi = backColumns.max[c];
      }
    }
    for (const l of p.lines ?? []) {
      if (l.y < lo) lo = l.y;
      if (l.y > hi) hi = l.y;
    }
    if (!(hi > lo)) {
      const mid = Number.isFinite(lo) ? lo : 0;
      lo = mid - 1e-12;
      hi = mid + 1e-12;
    }
    const pad = 0.05 * (hi - lo);
    lo -= pad;
    hi += pad;
    if (p.yRange && p.yRange[1] > p.yRange[0]) [lo, hi] = p.yRange;
    drawn.current = { lo, hi };
    const X = (t: number) => PAD_LEFT + ((t - p.t1) / (p.t2 - p.t1)) * plotW;
    const Y = (v: number) => plotH - ((v - lo) / (hi - lo)) * plotH;

    // frame and labels
    g.strokeStyle = grid;
    g.lineWidth = 1;
    g.strokeRect(PAD_LEFT + 0.5, 0.5, plotW - 1, plotH - 1);
    const fmt = (v: number) => (v * p.scale).toPrecision(3);
    g.fillText(`${fmt(hi)} ${p.unit}`, 2, 11);
    g.fillText(fmt(lo), 2, plotH - 2);
    drawTimeAxis(g, { t1: p.t1, t2: p.t2, left: PAD_LEFT, plotW, plotH, height: p.height, text: ink, line: grid, labels: !p.noAxis });

    g.save();
    g.beginPath();
    g.rect(PAD_LEFT, 0, plotW, plotH);
    g.clip();

    // a trace: a line when points are sparse, min-max bars when dense
    const trace = (w: Wave, c: { min: Float64Array; max: Float64Array }) => {
      const pointsInView = (p.t2 - p.t1) / w.dx;
      g.beginPath();
      if (pointsInView <= 2 * cols) {
        const first = Math.max(0, Math.floor((p.t1 - w.x0) / w.dx));
        const last = Math.min(w.y.length - 1, Math.ceil((p.t2 - w.x0) / w.dx));
        for (let i = first; i <= last; i++) {
          const x = X(w.x0 + i * w.dx);
          const y = Y(w.y[i]);
          if (i === first) g.moveTo(x, y);
          else g.lineTo(x, y);
        }
      } else {
        for (let k = 0; k < cols; k++) {
          if (Number.isNaN(c.min[k])) continue;
          const x = PAD_LEFT + k + 0.5;
          g.moveTo(x, Y(c.max[k]) - 0.5);
          g.lineTo(x, Y(c.min[k]) + 0.5);
        }
      }
      g.stroke();
    };
    g.strokeStyle = resolveColor(p.color);
    // the one behind: dimmer, still plain to see
    if (back && backColumns) {
      g.globalAlpha = 0.42;
      g.lineWidth = 1;
      trace(back, backColumns);
      g.globalAlpha = 1;
    }
    g.lineWidth = back ? 1.6 : 1;
    trace(p.wave, columns!);
    g.lineWidth = 1;

    for (const l of p.lines ?? []) {
      g.strokeStyle = resolveColor(l.color);
      g.setLineDash([5, 4]);
      g.beginPath();
      g.moveTo(PAD_LEFT, Y(l.y));
      g.lineTo(width, Y(l.y));
      g.stroke();
      g.setLineDash([]);
      g.fillStyle = resolveColor(l.color);
      g.fillText(l.label, width - g.measureText(l.label).width - 4, Y(l.y) - 3);
    }
    for (const m of p.markers ?? []) {
      if (m.x < p.t1 || m.x > p.t2) continue;
      g.fillStyle = resolveColor(m.color);
      if (m.y === undefined) g.fillRect(X(m.x) - 1, 2, 2, 9);
      else if (m.shape === "x") {
        const x = X(m.x), y = Y(m.y), r = 4.5;
        g.strokeStyle = resolveColor(m.color);
        g.lineWidth = 2;
        g.beginPath();
        g.moveTo(x - r, y - r);
        g.lineTo(x + r, y + r);
        g.moveTo(x + r, y - r);
        g.lineTo(x - r, y + r);
        g.stroke();
        g.lineWidth = 1;
      } else {
        g.beginPath();
        g.arc(X(m.x), Y(m.y), 3.5, 0, 2 * Math.PI);
        g.fill();
      }
    }
    g.restore();
  }, [p, width, theme, columns, backColumns]);

  const clampView = (t1: number, t2: number) => {
    const span = Math.min(Math.max(t2 - t1, 20 * (p.wave?.dx ?? 1e-4)), p.tMax - p.tMin);
    let a = t1;
    if (a < p.tMin) a = p.tMin;
    if (a + span > p.tMax) a = p.tMax - span;
    p.onView(a, a + span);
  };

  const plotW = width - PAD_LEFT;
  const plotH = p.height - PAD_BOTTOM;
  /** The mark with a text nearest the pointer, within a few pixels: a tick along the top, or a dot or cross. */
  const markAt = (px: number, py: number): { x: number; text: string } | null => {
    const d = drawn.current;
    let best: { x: number; text: string } | null = null;
    let bestDx = 6;
    for (const m of p.markers ?? []) {
      if (!m.title || m.x < p.t1 || m.x > p.t2) continue;
      const x = PAD_LEFT + ((m.x - p.t1) / (p.t2 - p.t1)) * plotW;
      const y = m.y === undefined || !d ? 6 : plotH - ((m.y - d.lo) / (d.hi - d.lo)) * plotH;
      if (Math.abs(px - x) <= bestDx && Math.abs(py - y) <= 9) {
        bestDx = Math.abs(px - x);
        best = { x, text: m.title };
      }
    }
    return best;
  };
  /** Apply a choice from the menu of the box. */
  const zoomBox = (how: "expand" | "shrink", axis: "both" | "x" | "y") => {
    const d = drawn.current;
    if (!box || !d) return;
    const tAt = (x: number) => p.t1 + ((x - PAD_LEFT) / plotW) * (p.t2 - p.t1);
    const vAt = (y: number) => d.lo + ((plotH - y) / plotH) * (d.hi - d.lo);
    const bt1 = tAt(Math.min(box.x1, box.x2)), bt2 = tAt(Math.max(box.x1, box.x2));
    const bv1 = vAt(Math.max(box.y1, box.y2)), bv2 = vAt(Math.min(box.y1, box.y2));
    // shrink: the present view is drawn into the box, so the new range is as much larger than the view as the view is than the box
    const shrink = (lo: number, hi: number, b1: number, b2: number): [number, number] => {
      const k = (hi - lo) / (b2 - b1);
      return [lo - (b1 - lo) * k, hi + (hi - b2) * k];
    };
    if (axis !== "y" && bt2 > bt1) {
      const [a, b] = how === "expand" ? [bt1, bt2] : shrink(p.t1, p.t2, bt1, bt2);
      clampView(a, b);
    }
    if (axis !== "x" && bv2 > bv1 && p.onYRange) p.onYRange(how === "expand" ? [bv1, bv2] : shrink(d.lo, d.hi, bv1, bv2));
    setBox(null);
  };
  const left = box ? Math.min(box.x1, box.x2) : 0;
  const top = box ? Math.min(box.y1, box.y2) : 0;

  return (
    <div style={{ position: "relative" }} onKeyDown={(e) => e.key === "Escape" && setBox(null)}>
    {p.cursor !== null && p.cursor !== undefined && p.wave && p.cursor >= p.t1 && p.cursor <= p.t2 && (
      <div className="plot-cursor" data-cursor={p.label} key={p.cursor}
        style={{ left: PAD_LEFT + ((p.cursor - p.t1) / (p.t2 - p.t1)) * (width - PAD_LEFT) - 5, animationDelay: cursorDelay }} />
    )}
    {tip && <div className="plot-tip" role="tooltip" style={{ left: Math.min(Math.max(PAD_LEFT, tip.x + 8), width - 260) }}>{tip.text}</div>}
    <canvas
      ref={ref}
      className="plot"
      style={{ width: "100%", height: p.height, cursor: p.onPick || p.onYRange ? "crosshair" : undefined }}
      role="img"
      aria-label={p.label}
      onWheel={(e) => {
        if (!p.wave) return;
        const rect = e.currentTarget.getBoundingClientRect();
        const frac = Math.min(1, Math.max(0, (e.clientX - rect.left - PAD_LEFT) / (rect.width - PAD_LEFT)));
        const at = p.t1 + frac * (p.t2 - p.t1);
        const k = e.deltaY > 0 ? 1.25 : 0.8;
        clampView(at - (at - p.t1) * k, at + (p.t2 - at) * k);
      }}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        const rect = e.currentTarget.getBoundingClientRect();
        setBox(null);
        drag.current = { x: e.clientX, y: e.clientY - rect.top, t1: p.t1, t2: p.t2, moved: false, box: !!p.onYRange && !e.shiftKey && !!p.wave };
      }}
      onPointerLeave={() => setTip(null)}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) {
          const r = e.currentTarget.getBoundingClientRect();
          const t = markAt(e.clientX - r.left, e.clientY - r.top);
          if (t?.text !== tip?.text || t?.x !== tip?.x) setTip(t);
          return;
        }
        const rect = e.currentTarget.getBoundingClientRect();
        if (Math.abs(e.clientX - d.x) < 4 && Math.abs(e.clientY - rect.top - d.y) < 4 && !d.moved) return; // a click with a shaky hand is not a drag
        d.moved = true;
        if (d.box) {
          const cx = (v: number) => Math.min(rect.width, Math.max(PAD_LEFT, v));
          const cy = (v: number) => Math.min(p.height - PAD_BOTTOM, Math.max(0, v));
          setBox({ x1: cx(d.x - rect.left), x2: cx(e.clientX - rect.left), y1: cy(d.y), y2: cy(e.clientY - rect.top) });
          return;
        }
        const dt = ((e.clientX - d.x) / (rect.width - PAD_LEFT)) * (d.t2 - d.t1);
        clampView(d.t1 - dt, d.t2 - dt);
      }}
      onPointerUp={(e) => {
        const d = drag.current;
        drag.current = null;
        // a box too thin to mean anything is dropped
        if (d?.box && d.moved) setBox((b) => (b && Math.abs(b.x2 - b.x1) > 5 && Math.abs(b.y2 - b.y1) > 5 ? { ...b } : null));
        if (!d || d.moved || !p.onPick || !p.wave) return;
        const rect = e.currentTarget.getBoundingClientRect();
        const frac = (e.clientX - rect.left - PAD_LEFT) / (rect.width - PAD_LEFT);
        if (frac >= 0 && frac <= 1) p.onPick(p.t1 + frac * (p.t2 - p.t1));
      }}
      onPointerCancel={() => (drag.current = null)}
    />
    {box && (
      <>
        <div className="zoombox" style={{ left, top: top + 8, width: Math.abs(box.x2 - box.x1), height: Math.abs(box.y2 - box.y1) }} />
        {!drag.current && (
          <div className="zoommenu" role="menu" aria-label={`Zoom ${p.label}`}
            style={{ left: Math.min(Math.max(box.x1, box.x2) + 6, width - 150), top: Math.max(0, top + 8) }}>
            <button type="button" role="menuitem" onClick={() => zoomBox("expand", "both")}>Expand</button>
            <button type="button" role="menuitem" onClick={() => zoomBox("expand", "x")}>Horiz expand</button>
            <button type="button" role="menuitem" onClick={() => zoomBox("expand", "y")}>Vert expand</button>
            <button type="button" role="menuitem" onClick={() => zoomBox("shrink", "both")}>Shrink</button>
            <button type="button" role="menuitem" onClick={() => zoomBox("shrink", "x")}>Horiz shrink</button>
            <button type="button" role="menuitem" onClick={() => zoomBox("shrink", "y")}>Vert shrink</button>
            <button type="button" role="menuitem" className="sub" onClick={() => setBox(null)}>Cancel</button>
          </div>
        )}
      </>
    )}
    </div>
  );
}

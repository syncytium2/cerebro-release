// An x–y plot, for phase plots (dV/dt against Vm): curves, points, and lines that mark a level on either axis.
// Round ticks on both axes with a dashed zero line. Drag a box to zoom into it; double-click shows everything.

import { useLayoutEffect, useEffect, useRef, useState } from "react";
import { useTheme } from "../theme.ts";
import { niceStep, niceTicks, tickLabel } from "./ticks.ts";

export interface XYCurve {
  x: ArrayLike<number>;
  y: ArrayLike<number>;
  color: string;
  width?: number;
}
export interface XYPoint {
  x: number;
  y: number;
  color: string;
  title: string;
}
export interface XYLine {
  /** "x": a vertical line at this x; "y": a horizontal line at this y. */
  axis: "x" | "y";
  at: number;
  color: string;
}

const PAD_LEFT = 62;
const PAD_BOTTOM = 30;

export function XYPanel(p: {
  label: string;
  xUnit: string;
  yUnit: string;
  height: number;
  curves: XYCurve[];
  points?: XYPoint[];
  lines?: XYLine[];
}) {
  const theme = useTheme();
  const ref = useRef<HTMLCanvasElement>(null);
  const [width, setWidth] = useState(600);
  const [range, setRange] = useState<{ x: [number, number]; y: [number, number] } | null>(null);
  const [box, setBox] = useState<{ x1: number; y1: number; x2: number; y2: number } | null>(null);
  const now = useRef({ x: [0, 1] as [number, number], y: [0, 1] as [number, number] });

  useLayoutEffect(() => {
    const el = ref.current?.parentElement;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(Math.max(260, Math.floor(el.clientWidth))));
    ro.observe(el);
    setWidth(Math.max(260, Math.floor(el.clientWidth)));
    return () => ro.disconnect();
  }, []);
  // new data: show all of it again
  useEffect(() => setRange(null), [p.curves]);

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
    void theme;
    const color = (n: string) => (n.startsWith("--") ? css.getPropertyValue(n).trim() || "#777" : n);
    const plotW = width - PAD_LEFT - 8;
    const plotH = p.height - PAD_BOTTOM;
    g.clearRect(0, 0, width, p.height);
    g.font = "11px system-ui, sans-serif";

    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    if (range) [[x0, x1], [y0, y1]] = [range.x, range.y];
    else {
      for (const c of p.curves) {
        for (let i = 0; i < c.x.length; i++) {
          const a = c.x[i], b = c.y[i];
          if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
          if (a < x0) x0 = a;
          if (a > x1) x1 = a;
          if (b < y0) y0 = b;
          if (b > y1) y1 = b;
        }
      }
      if (!(x1 > x0)) (x0 = 0), (x1 = 1);
      if (!(y1 > y0)) (y0 = 0), (y1 = 1);
      const px = (x1 - x0) * 0.04, py = (y1 - y0) * 0.05;
      x0 -= px; x1 += px; y0 -= py; y1 += py;
    }
    now.current = { x: [x0, x1], y: [y0, y1] };
    const X = (v: number) => PAD_LEFT + ((v - x0) / (x1 - x0)) * plotW;
    const Y = (v: number) => plotH - ((v - y0) / (y1 - y0)) * plotH;

    const xt = niceTicks(x0, x1, Math.max(2, Math.floor(plotW / 70)));
    const yt = niceTicks(y0, y1, Math.max(2, Math.floor(plotH / 40)));
    const xs = niceStep(x1 - x0, Math.max(2, Math.floor(plotW / 70)));
    const ys = niceStep(y1 - y0, Math.max(2, Math.floor(plotH / 40)));

    g.save();
    g.beginPath();
    g.rect(PAD_LEFT, 0, plotW, plotH);
    g.clip();
    g.strokeStyle = color("--line");
    g.lineWidth = 1;
    for (const v of xt) if (v !== 0) (g.beginPath(), g.moveTo(Math.round(X(v)) + 0.5, 0), g.lineTo(Math.round(X(v)) + 0.5, plotH), g.stroke());
    for (const v of yt) if (v !== 0) (g.beginPath(), g.moveTo(PAD_LEFT, Math.round(Y(v)) + 0.5), g.lineTo(PAD_LEFT + plotW, Math.round(Y(v)) + 0.5), g.stroke());
    g.strokeStyle = color("--muted");
    g.setLineDash([4, 4]);
    if (x0 < 0 && x1 > 0) (g.beginPath(), g.moveTo(Math.round(X(0)) + 0.5, 0), g.lineTo(Math.round(X(0)) + 0.5, plotH), g.stroke());
    if (y0 < 0 && y1 > 0) (g.beginPath(), g.moveTo(PAD_LEFT, Math.round(Y(0)) + 0.5), g.lineTo(PAD_LEFT + plotW, Math.round(Y(0)) + 0.5), g.stroke());
    g.setLineDash([]);

    for (const c of p.curves) {
      g.strokeStyle = color(c.color);
      g.lineWidth = c.width ?? 1.2;
      g.beginPath();
      let pen = false;
      for (let i = 0; i < c.x.length; i++) {
        const a = c.x[i], b = c.y[i];
        if (!Number.isFinite(a) || !Number.isFinite(b)) { pen = false; continue; }
        if (pen) g.lineTo(X(a), Y(b));
        else g.moveTo(X(a), Y(b));
        pen = true;
      }
      g.stroke();
    }
    g.setLineDash([5, 4]);
    for (const l of p.lines ?? []) {
      g.strokeStyle = color(l.color);
      g.lineWidth = 1.2;
      g.beginPath();
      if (l.axis === "x") (g.moveTo(X(l.at), 0), g.lineTo(X(l.at), plotH));
      else (g.moveTo(PAD_LEFT, Y(l.at)), g.lineTo(PAD_LEFT + plotW, Y(l.at)));
      g.stroke();
    }
    g.setLineDash([]);
    for (const pt of p.points ?? []) {
      g.fillStyle = color(pt.color);
      g.strokeStyle = color("--bg");
      g.lineWidth = 1.5;
      g.beginPath();
      g.arc(X(pt.x), Y(pt.y), 4.5, 0, Math.PI * 2);
      g.fill();
      g.stroke();
    }
    g.restore();

    g.strokeStyle = color("--line");
    g.strokeRect(PAD_LEFT + 0.5, 0.5, plotW - 1, plotH - 1);
    g.fillStyle = color("--muted");
    g.textAlign = "right";
    g.textBaseline = "middle";
    for (const v of yt) {
      const y = Y(v);
      if (y < 6 || y > plotH - 6) continue;
      g.fillText(tickLabel(v, ys), PAD_LEFT - 5, y);
    }
    g.textAlign = "center";
    g.textBaseline = "top";
    for (const v of xt) {
      const x = X(v);
      if (x < PAD_LEFT + 8 || x > PAD_LEFT + plotW - 8) continue;
      g.fillText(tickLabel(v, xs), x, plotH + 3);
    }
    g.textAlign = "left";
    g.textBaseline = "alphabetic";
    g.fillText(p.yUnit, 2, 11);
    g.textAlign = "right";
    g.fillText(p.xUnit, PAD_LEFT + plotW, p.height - 2);
    g.textAlign = "left";
  }, [p, width, theme, range]);

  const toData = (px: number, py: number) => {
    const { x, y } = now.current;
    const plotW = width - PAD_LEFT - 8;
    const plotH = p.height - PAD_BOTTOM;
    return [x[0] + ((px - PAD_LEFT) / plotW) * (x[1] - x[0]), y[1] - (py / plotH) * (y[1] - y[0])];
  };

  return (
    <div style={{ position: "relative" }}>
      <canvas
        ref={ref}
        className="plot"
        style={{ width: "100%", height: p.height, cursor: "crosshair" }}
        role="img"
        aria-label={p.label}
        onDoubleClick={() => (setBox(null), setRange(null))}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          const r = e.currentTarget.getBoundingClientRect();
          setBox({ x1: e.clientX - r.left, y1: e.clientY - r.top, x2: e.clientX - r.left, y2: e.clientY - r.top });
        }}
        onPointerMove={(e) => {
          if (!box) return;
          const r = e.currentTarget.getBoundingClientRect();
          setBox({ ...box, x2: e.clientX - r.left, y2: e.clientY - r.top });
        }}
        onPointerUp={() => {
          if (box && Math.abs(box.x2 - box.x1) > 4 && Math.abs(box.y2 - box.y1) > 4) {
            const [ax, ay] = toData(Math.min(box.x1, box.x2), Math.max(box.y1, box.y2));
            const [bx, by] = toData(Math.max(box.x1, box.x2), Math.min(box.y1, box.y2));
            setRange({ x: [ax, bx], y: [ay, by] });
          }
          setBox(null);
        }}
      />
      {box && <div className="zoombox" style={{ left: Math.min(box.x1, box.x2), top: Math.min(box.y1, box.y2), width: Math.abs(box.x2 - box.x1), height: Math.abs(box.y2 - box.y1) }} />}
    </div>
  );
}

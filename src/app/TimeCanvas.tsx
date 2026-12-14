// A canvas with a time axis that the parent owns, so several can share it:
// wheel zooms about the pointer, drag pans. What goes inside is drawn by the
// caller. Plot.tsx does the same for a single trace; this is for anything else
// laid out along time.

import { useEffect, useRef, useState } from "react";
import { useTheme } from "./theme.ts";
import { drawTimeAxis } from "./timeAxisDraw.ts";

export const TIME_PAD_LEFT = 62;
const PAD_BOTTOM = 18;

export interface DrawArea {
  g: CanvasRenderingContext2D;
  /** Time to canvas x. */
  X: (t: number) => number;
  left: number;
  plotW: number;
  plotH: number;
  /** The value of a CSS variable such as "--ink", for the page's light or dark theme. */
  color: (name: string) => string;
}

export function TimeCanvas(p: {
  t1: number;
  t2: number;
  tMin: number;
  tMax: number;
  /** The narrowest view allowed, s. */
  minSpan: number;
  height: number;
  label: string;
  onView: (t1: number, t2: number) => void;
  /** Draws inside the frame; the area is already clipped to it. Return the top and bottom axis labels. */
  draw: (a: DrawArea) => { top: string; bottom: string };
}) {
  const theme = useTheme();
  const ref = useRef<HTMLCanvasElement>(null);
  const [width, setWidth] = useState(900);
  const drag = useRef<{ x: number; t1: number; t2: number } | null>(null);

  useEffect(() => {
    const el = ref.current?.parentElement;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(Math.max(300, Math.floor(el.clientWidth))));
    ro.observe(el);
    setWidth(Math.max(300, Math.floor(el.clientWidth)));
    return () => ro.disconnect();
  }, []);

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
    const color = (name: string) => css.getPropertyValue(name).trim() || "#777";
    const plotW = width - TIME_PAD_LEFT;
    const plotH = p.height - PAD_BOTTOM;
    g.clearRect(0, 0, width, p.height);
    g.font = "11px system-ui, sans-serif";
    if (!(p.t2 > p.t1)) return;
    const X = (t: number) => TIME_PAD_LEFT + ((t - p.t1) / (p.t2 - p.t1)) * plotW;

    g.save();
    g.beginPath();
    g.rect(TIME_PAD_LEFT, 0, plotW, plotH);
    g.clip();
    const labels = p.draw({ g, X, left: TIME_PAD_LEFT, plotW, plotH, color });
    g.restore();

    g.strokeStyle = color("--line");
    g.lineWidth = 1;
    g.strokeRect(TIME_PAD_LEFT + 0.5, 0.5, plotW - 1, plotH - 1);
    g.fillStyle = color("--muted");
    g.fillText(labels.top, 2, 11);
    g.fillText(labels.bottom, 2, plotH - 2);
    drawTimeAxis(g, { t1: p.t1, t2: p.t2, left: TIME_PAD_LEFT, plotW, plotH, height: p.height, text: color("--muted"), line: color("--line") });
  }, [p, width, theme]);

  const clampView = (t1: number, t2: number) => {
    const span = Math.min(Math.max(t2 - t1, p.minSpan), p.tMax - p.tMin);
    let a = t1;
    if (a < p.tMin) a = p.tMin;
    if (a + span > p.tMax) a = p.tMax - span;
    p.onView(a, a + span);
  };

  return (
    <canvas
      ref={ref}
      className="plot"
      style={{ width: "100%", height: p.height }}
      role="img"
      aria-label={p.label}
      onWheel={(e) => {
        const rect = e.currentTarget.getBoundingClientRect();
        const frac = Math.min(1, Math.max(0, (e.clientX - rect.left - TIME_PAD_LEFT) / (rect.width - TIME_PAD_LEFT)));
        const at = p.t1 + frac * (p.t2 - p.t1);
        const k = e.deltaY > 0 ? 1.25 : 0.8;
        clampView(at - (at - p.t1) * k, at + (p.t2 - at) * k);
      }}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { x: e.clientX, t1: p.t1, t2: p.t2 };
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        const rect = e.currentTarget.getBoundingClientRect();
        const dt = ((e.clientX - d.x) / (rect.width - TIME_PAD_LEFT)) * (d.t2 - d.t1);
        clampView(d.t1 - dt, d.t2 - dt);
      }}
      onPointerUp={() => (drag.current = null)}
      onPointerCancel={() => (drag.current = null)}
    />
  );
}

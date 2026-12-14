// Amplitude against derivative for every event of a run, with the two
// thresholds as typed. Small, slow events (accommodated spikes) and noise sit
// in the lower left; this shows how far a threshold can go before it takes
// them. A click shows the nearest event in the trace.

import { useEffect, useRef, useState } from "react";
import { useTheme } from "./theme.ts";

export interface ScatterDot {
  /** pA */
  x: number;
  /** pA/ms */
  y: number;
  time: number;
  /** A CSS variable name such as "--ok", or a colour. */
  color: string;
  /** Drawn larger and last. */
  strong: boolean;
}

const PAD_LEFT = 62;
const PAD_BOTTOM = 30;
const HEIGHT = 300;

export function Scatter(p: { dots: ScatterDot[]; peakThreshold_pA: number | null; derivThreshold_pA_ms: number | null; onShow: (time: number) => void }) {
  const theme = useTheme();
  const ref = useRef<HTMLCanvasElement>(null);
  const [width, setWidth] = useState(600);
  const scale = useRef<{ xMax: number; yMax: number; plotW: number; plotH: number } | null>(null);

  useEffect(() => {
    const el = ref.current?.parentElement;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(Math.max(200, Math.min(760, Math.floor(el.clientWidth)))));
    ro.observe(el);
    setWidth(Math.max(200, Math.min(760, Math.floor(el.clientWidth))));
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = width * dpr;
    canvas.height = HEIGHT * dpr;
    const g = canvas.getContext("2d");
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const css = getComputedStyle(canvas);
    void theme;
    const color = (name: string) => {
      const v = /^var\((--[\w-]+)\)$/.exec(name)?.[1] ?? (name.startsWith("--") ? name : null);
      return v ? css.getPropertyValue(v).trim() || "#777" : name;
    };
    const plotW = width - PAD_LEFT;
    const plotH = HEIGHT - PAD_BOTTOM;
    g.clearRect(0, 0, width, HEIGHT);
    g.font = "11px system-ui, sans-serif";

    let xMax = p.peakThreshold_pA ?? 0;
    let yMax = p.derivThreshold_pA_ms ?? 0;
    for (const d of p.dots) {
      if (d.x > xMax) xMax = d.x;
      if (d.y > yMax) yMax = d.y;
    }
    xMax = (xMax || 1) * 1.05;
    yMax = (yMax || 1) * 1.05;
    scale.current = { xMax, yMax, plotW, plotH };
    const X = (v: number) => PAD_LEFT + (v / xMax) * plotW;
    const Y = (v: number) => plotH - (v / yMax) * plotH;

    g.strokeStyle = color("--line");
    g.lineWidth = 1;
    g.strokeRect(PAD_LEFT + 0.5, 0.5, plotW - 1, plotH - 1);
    g.fillStyle = color("--muted");
    g.fillText(`${yMax.toPrecision(3)} pA/ms`, 2, 11);
    g.fillText("0", 2, plotH - 2);
    g.fillText("0", PAD_LEFT, plotH + 12);
    const right = `${xMax.toPrecision(3)} pA`;
    g.fillText(right, width - g.measureText(right).width - 2, plotH + 12);
    const xl = "amplitude from baseline";
    g.fillText(xl, PAD_LEFT + plotW / 2 - g.measureText(xl).width / 2, plotH + 12);
    g.fillText("derivative peak", 2, plotH / 2);

    g.save();
    g.beginPath();
    g.rect(PAD_LEFT, 0, plotW, plotH);
    g.clip();
    for (const strong of [false, true]) {
      for (const d of p.dots) {
        if (d.strong !== strong) continue;
        g.fillStyle = color(d.color);
        g.globalAlpha = strong ? 1 : 0.45;
        g.beginPath();
        g.arc(X(d.x), Y(d.y), strong ? 3.5 : 2, 0, 2 * Math.PI);
        g.fill();
      }
    }
    g.globalAlpha = 1;
    g.setLineDash([5, 4]);
    if (p.peakThreshold_pA !== null) {
      g.strokeStyle = color("--ok");
      g.beginPath();
      g.moveTo(X(p.peakThreshold_pA), 0);
      g.lineTo(X(p.peakThreshold_pA), plotH);
      g.stroke();
      g.fillStyle = color("--ok");
      g.fillText("peak threshold", X(p.peakThreshold_pA) + 4, 12);
    }
    if (p.derivThreshold_pA_ms !== null) {
      g.strokeStyle = color("--bad");
      g.beginPath();
      g.moveTo(PAD_LEFT, Y(p.derivThreshold_pA_ms));
      g.lineTo(width, Y(p.derivThreshold_pA_ms));
      g.stroke();
      g.fillStyle = color("--bad");
      const t = "derivative threshold";
      g.fillText(t, width - g.measureText(t).width - 4, Y(p.derivThreshold_pA_ms) - 3);
    }
    g.setLineDash([]);
    g.restore();
  }, [p, width, theme]);

  return (
    <canvas
      ref={ref}
      className="plot"
      style={{ width, height: HEIGHT, cursor: "pointer" }}
      role="img"
      aria-label="Amplitude against derivative"
      onClick={(e) => {
        const s = scale.current;
        if (!s || p.dots.length === 0) return;
        const rect = e.currentTarget.getBoundingClientRect();
        const px = e.clientX - rect.left;
        const py = e.clientY - rect.top;
        let best: ScatterDot | null = null;
        let bestD = Infinity;
        for (const d of p.dots) {
          const dx = PAD_LEFT + (d.x / s.xMax) * s.plotW - px;
          const dy = s.plotH - (d.y / s.yMax) * s.plotH - py;
          const dist = dx * dx + dy * dy;
          if (dist < bestD) {
            bestD = dist;
            best = d;
          }
        }
        // only a click near a point counts
        if (best && bestD <= 15 * 15) p.onShow(best.time);
      }}
    />
  );
}

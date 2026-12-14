// A trace display with Igor's zoom. Several panels share one time view; each keeps its own y.
//
// - Drag a box, then choose from its menu: Expand, Horiz expand, Vert expand, Shrink, Horiz shrink, Vert shrink
//   (Igor's marquee menu).
// - Shift-drag pans in time.
// - Double-click autoscales y and shows the whole time range (Igor's ctrl-A).
// - Wheel or trackpad pinch zooms time about the pointer; a sideways scroll pans.
//
// The wheel listener is registered as not passive, so it can stop the browser. React's onWheel is passive, and with
// it a pinch zoomed the whole page along with the trace (Tony, 2026-11-14).

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTheme } from "../theme.ts";
import { drawTimeAxis } from "../timeAxisDraw.ts";
import { niceStep, niceTicks, tickLabel } from "./ticks.ts";

export interface Trace {
  y: Float32Array;
  /** Samples per second; sample i is at t = t0 + i / rate. */
  rate: number;
  /** The time of the first sample (default 0): a summary aligns each record's traces on its own event. */
  t0?: number;
  /** Multiplies every sample for display (e.g. 1e3 for V to mV). */
  scale: number;
  color: string;
  width: number;
}

export interface Mark {
  t: number;
  v: number;
  color: string;
  shape: "dot" | "ring" | "tick";
  title: string;
}

export interface Curve {
  t: Float64Array;
  v: Float64Array;
  color: string;
  dash?: number[];
}

const PAD_LEFT = 62;
const PAD_BOTTOM = 18;

export function TracePanel(p: {
  label: string;
  unit: string;
  height: number;
  traces: Trace[];
  marks?: Mark[];
  curves?: Curve[];
  t1: number;
  t2: number;
  tMax: number;
  /** The earliest time the view may show (default 0). */
  tMin?: number;
  onView: (t1: number, t2: number) => void;
  /** null: autoscale to what is in view. */
  y: [number, number] | null;
  onY: (y: [number, number] | null) => void;
}) {
  const theme = useTheme();
  const ref = useRef<HTMLCanvasElement>(null);
  const [width, setWidth] = useState(900);
  const drag = useRef<{ x: number; y: number; t1: number; t2: number; pan: boolean } | null>(null);
  const [box, setBox] = useState<{ x1: number; y1: number; x2: number; y2: number; done: boolean } | null>(null);
  const yNow = useRef<[number, number]>([0, 1]);
  const live = useRef(p);
  live.current = p;

  // measured before the first paint, so a panel that appears is never drawn once at a guessed width
  useLayoutEffect(() => {
    const el = ref.current?.parentElement;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(Math.max(300, Math.floor(el.clientWidth))));
    ro.observe(el);
    setWidth(Math.max(300, Math.floor(el.clientWidth)));
    return () => ro.disconnect();
  }, []);

  const clampView = (t1: number, t2: number) => {
    const P = live.current;
    const tMin = P.tMin ?? 0;
    const span = Math.min(Math.max(t2 - t1, 2e-4), P.tMax - tMin);
    let a = t1;
    if (a < tMin) a = tMin;
    if (a + span > P.tMax) a = P.tMax - span;
    P.onView(a, a + span);
  };

  // not passive, so the page neither scrolls nor zooms under the trace
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const P = live.current;
      const rect = c.getBoundingClientRect();
      const plotW = rect.width - PAD_LEFT;
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY) && !e.ctrlKey) {
        const dt = (e.deltaX / plotW) * (P.t2 - P.t1);
        clampView(P.t1 + dt, P.t2 + dt);
        return;
      }
      const frac = Math.min(1, Math.max(0, (e.clientX - rect.left - PAD_LEFT) / plotW));
      const at = P.t1 + frac * (P.t2 - P.t1);
      const k = Math.exp(Math.max(-0.5, Math.min(0.5, e.deltaY * (e.ctrlKey ? 0.01 : 0.002))));
      clampView(at - (at - P.t1) * k, at + (P.t2 - at) * k);
    };
    c.addEventListener("wheel", wheel, { passive: false });
    return () => c.removeEventListener("wheel", wheel);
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
    const color = (name: string) => (name.startsWith("--") ? css.getPropertyValue(name).trim() || "#777" : name);
    const plotW = width - PAD_LEFT;
    const plotH = p.height - PAD_BOTTOM;
    g.clearRect(0, 0, width, p.height);
    g.font = "11px system-ui, sans-serif";
    if (!(p.t2 > p.t1)) return;
    const X = (t: number) => PAD_LEFT + ((t - p.t1) / (p.t2 - p.t1)) * plotW;

    // the data's extent in view, finite values only (a file may pad its sweeps with NaN)
    let dlo = Infinity;
    let dhi = -Infinity;
    for (const tr of p.traces) {
      const t0 = tr.t0 ?? 0;
      const i1 = Math.max(0, Math.floor((p.t1 - t0) * tr.rate));
      const i2 = Math.min(tr.y.length, Math.ceil((p.t2 - t0) * tr.rate) + 1);
      for (let i = i1; i < i2; i++) {
        const v = tr.y[i] * tr.scale;
        if (!Number.isFinite(v)) continue;
        if (v < dlo) dlo = v;
        if (v > dhi) dhi = v;
      }
    }
    let lo = dlo;
    let hi = dhi;
    if (p.y) [lo, hi] = p.y;
    else {
      if (!(hi >= lo)) (lo = 0), (hi = 1);
      if (hi === lo) (hi += 1), (lo -= 1);
      const pad = (hi - lo) * 0.05;
      lo -= pad;
      hi += pad;
    }
    yNow.current = [lo, hi];
    const Y = (v: number) => plotH - ((v - lo) / (hi - lo)) * plotH;
    const ticks = niceTicks(lo, hi, Math.max(2, Math.floor(plotH / 40)));
    const step = niceStep(hi - lo, Math.max(2, Math.floor(plotH / 40)));

    g.save();
    g.beginPath();
    g.rect(PAD_LEFT, 0, plotW, plotH);
    g.clip();
    // faint gridlines at the ticks, and a dashed line at zero
    g.strokeStyle = color("--line");
    g.lineWidth = 1;
    for (const v of ticks) {
      if (v === 0) continue;
      const y = Math.round(Y(v)) + 0.5;
      g.beginPath();
      g.moveTo(PAD_LEFT, y);
      g.lineTo(PAD_LEFT + plotW, y);
      g.stroke();
    }
    if (lo < 0 && hi > 0) {
      g.strokeStyle = color("--muted");
      g.setLineDash([4, 4]);
      g.beginPath();
      g.moveTo(PAD_LEFT, Math.round(Y(0)) + 0.5);
      g.lineTo(PAD_LEFT + plotW, Math.round(Y(0)) + 0.5);
      g.stroke();
      g.setLineDash([]);
    }
    g.restore();

    g.save();
    g.beginPath();
    g.rect(PAD_LEFT, 0, plotW, plotH);
    g.clip();
    for (const tr of p.traces) {
      g.strokeStyle = color(tr.color);
      g.lineWidth = tr.width;
      g.beginPath();
      const t0 = tr.t0 ?? 0;
      const i1 = Math.max(0, Math.floor((p.t1 - t0) * tr.rate));
      const i2 = Math.min(tr.y.length, Math.ceil((p.t2 - t0) * tr.rate) + 1);
      const perPx = (i2 - i1) / plotW;
      if (perPx <= 2) {
        // a sample that is not a number lifts the pen (residuals exist only inside the fit window)
        let pen = false;
        for (let i = i1; i < i2; i++) {
          const yv = tr.y[i];
          if (!Number.isFinite(yv)) {
            pen = false;
            continue;
          }
          const x = X(t0 + i / tr.rate);
          const y = Y(yv * tr.scale);
          if (!pen) g.moveTo(x, y);
          else g.lineTo(x, y);
          pen = true;
        }
      } else {
        // columns from the first drawn sample's x, so an offset trace lines up with the axis
        const px0 = Math.round(X(t0 + i1 / tr.rate) - PAD_LEFT);
        for (let px = Math.max(0, px0); px < plotW; px++) {
          const j1 = i1 + Math.floor((px - px0) * perPx);
          const j2 = Math.min(i2, i1 + Math.floor((px - px0 + 1) * perPx));
          if (j1 >= i2) break;
          let mn = Infinity;
          let mx = -Infinity;
          for (let j = j1; j < j2; j++) {
            const v = tr.y[j];
            if (v < mn) mn = v;
            if (v > mx) mx = v;
          }
          if (mn === Infinity) continue;
          const a = Y(mx * tr.scale);
          const b = Y(mn * tr.scale);
          g.moveTo(PAD_LEFT + px + 0.5, Math.min(a, b));
          g.lineTo(PAD_LEFT + px + 0.5, Math.max(a, b) + 0.5);
        }
      }
      g.stroke();
    }
    for (const c of p.curves ?? []) {
      g.strokeStyle = color(c.color);
      g.lineWidth = 1.5;
      g.setLineDash(c.dash ?? []);
      g.beginPath();
      for (let i = 0; i < c.t.length; i++) {
        const x = X(c.t[i]);
        const y = Y(c.v[i]);
        if (i === 0) g.moveTo(x, y);
        else g.lineTo(x, y);
      }
      g.stroke();
      g.setLineDash([]);
    }
    for (const m of p.marks ?? []) {
      const x = X(m.t);
      const y = Y(m.v);
      g.strokeStyle = color(m.color);
      g.fillStyle = color(m.color);
      g.lineWidth = 2;
      g.beginPath();
      if (m.shape === "dot") g.arc(x, y, 4, 0, Math.PI * 2), g.fill();
      else if (m.shape === "ring") g.arc(x, y, 6, 0, Math.PI * 2), g.stroke();
      else g.moveTo(x, y - 8), g.lineTo(x, y + 8), g.stroke();
    }
    g.restore();

    // a zoomed y range never hides data silently: say so when the traces go past it (double-click shows all)
    if (p.y && (dhi > hi || dlo < lo)) {
      g.fillStyle = color("--bad");
      g.textAlign = "right";
      g.textBaseline = "top";
      const f = (v: number) => (Math.abs(v) >= 100 ? v.toFixed(0) : v.toPrecision(3));
      const what = [dhi > hi ? `up to ${f(dhi)}` : "", dlo < lo ? `down to ${f(dlo)}` : ""].filter(Boolean).join(", ");
      g.fillText(`data beyond the axis: ${what}${p.unit ? ` ${p.unit}` : ""} (double-click for all)`, PAD_LEFT + plotW - 6, 4);
    }

    g.strokeStyle = color("--line");
    g.lineWidth = 1;
    g.strokeRect(PAD_LEFT + 0.5, 0.5, plotW - 1, plotH - 1);
    g.fillStyle = color("--muted");
    g.textAlign = "right";
    g.textBaseline = "middle";
    for (const v of ticks) {
      const y = Y(v);
      if (y < 6 || y > plotH - 6) continue;
      g.fillText(tickLabel(v, step), PAD_LEFT - 5, y);
      g.fillRect(PAD_LEFT - 3, Math.round(y), 3, 1);
    }
    g.textAlign = "left";
    g.textBaseline = "alphabetic";
    g.fillText(p.unit, 2, 11);
    drawTimeAxis(g, { t1: p.t1, t2: p.t2, left: PAD_LEFT, plotW, plotH, height: p.height, text: color("--muted"), line: color("--line") });
  }, [p, width, theme]);

  const toT = (px: number) => p.t1 + ((px - PAD_LEFT) / (width - PAD_LEFT)) * (p.t2 - p.t1);
  const toV = (py: number) => {
    const [lo, hi] = yNow.current;
    const plotH = p.height - PAD_BOTTOM;
    return hi - (py / plotH) * (hi - lo);
  };
  const zoom = (how: "expand" | "shrink", axes: "both" | "x" | "y") => {
    if (!box) return;
    const ta = toT(Math.min(box.x1, box.x2));
    const tb = toT(Math.max(box.x1, box.x2));
    const va = toV(Math.max(box.y1, box.y2));
    const vb = toV(Math.min(box.y1, box.y2));
    const [lo, hi] = yNow.current;
    if (axes !== "y") {
      if (how === "expand") clampView(ta, tb);
      else {
        // Igor's shrink: what is in view now goes into the box
        const k = (p.t2 - p.t1) / (tb - ta);
        clampView(p.t1 - (ta - p.t1) * k, p.t2 + (p.t2 - tb) * k);
      }
    }
    if (axes !== "x") {
      if (how === "expand") p.onY([va, vb]);
      else {
        const k = (hi - lo) / (vb - va);
        p.onY([lo - (va - lo) * k, hi + (hi - vb) * k]);
      }
    }
    setBox(null);
  };

  return (
    <div style={{ position: "relative" }} onKeyDown={(e) => e.key === "Escape" && setBox(null)}>
      <canvas
        ref={ref}
        className="plot"
        style={{ width: "100%", height: p.height, cursor: "crosshair" }}
        role="img"
        aria-label={p.label}
        onDoubleClick={() => {
          setBox(null);
          p.onY(null);
          p.onView(p.tMin ?? 0, p.tMax);
        }}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          const rect = e.currentTarget.getBoundingClientRect();
          const x = e.clientX - rect.left;
          const y = e.clientY - rect.top;
          drag.current = { x: e.clientX, y, t1: p.t1, t2: p.t2, pan: e.shiftKey };
          if (!e.shiftKey) setBox({ x1: x, y1: y, x2: x, y2: y, done: false });
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d) return;
          const rect = e.currentTarget.getBoundingClientRect();
          if (d.pan) {
            const dt = ((e.clientX - d.x) / (rect.width - PAD_LEFT)) * (d.t2 - d.t1);
            clampView(d.t1 - dt, d.t2 - dt);
          } else setBox((b) => (b ? { ...b, x2: e.clientX - rect.left, y2: e.clientY - rect.top } : b));
        }}
        onPointerUp={() => {
          const d = drag.current;
          drag.current = null;
          if (d && !d.pan) setBox((b) => (b && Math.abs(b.x2 - b.x1) > 4 ? { ...b, done: true } : null));
        }}
      />
      {box && (
        <div className="zoombox" style={{ left: Math.min(box.x1, box.x2), top: Math.min(box.y1, box.y2), width: Math.abs(box.x2 - box.x1), height: Math.abs(box.y2 - box.y1) }} />
      )}
      {box?.done && (
        <div className="zoommenu" role="menu" aria-label={`Zoom ${p.label}`} style={{ left: Math.max(box.x1, box.x2) + 4, top: Math.min(box.y1, box.y2) }}>
          <button type="button" role="menuitem" onClick={() => zoom("expand", "both")}>Expand</button>
          <button type="button" role="menuitem" onClick={() => zoom("expand", "x")}>Horiz expand</button>
          <button type="button" role="menuitem" onClick={() => zoom("expand", "y")}>Vert expand</button>
          <button type="button" role="menuitem" onClick={() => zoom("shrink", "both")}>Shrink</button>
          <button type="button" role="menuitem" onClick={() => zoom("shrink", "x")}>Horiz shrink</button>
          <button type="button" role="menuitem" onClick={() => zoom("shrink", "y")}>Vert shrink</button>
          <button type="button" role="menuitem" onClick={() => setBox(null)}>Cancel</button>
        </div>
      )}
    </div>
  );
}

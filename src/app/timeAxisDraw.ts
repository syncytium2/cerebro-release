// The time axis under a display: ticks at round steps, in seconds or minutes
// (core/timeAxis.ts), faint lines up through the plot, and the width of the
// view at the left (↔).

import { timeTicks } from "../core/timeAxis.ts";

export function drawTimeAxis(g: CanvasRenderingContext2D, a: {
  t1: number; t2: number; left: number; plotW: number; plotH: number; height: number; text: string; line: string;
  /** false: only the faint lines, for a display that shares the axis of the one below it. */
  labels?: boolean;
}): void {
  const span = a.t2 - a.t1;
  if (!(span > 0)) return;
  const X = (t: number) => a.left + ((t - a.t1) / span) * a.plotW;
  const { ticks, unit } = timeTicks(a.t1, a.t2, Math.max(2, Math.floor(a.plotW / 95)));
  g.save();
  g.strokeStyle = a.line;
  g.lineWidth = 1;
  g.globalAlpha = 0.55;
  g.beginPath();
  for (const k of ticks) {
    const x = Math.round(X(k.t)) + 0.5;
    g.moveTo(x, 1);
    g.lineTo(x, a.plotH + 3);
  }
  g.stroke();
  g.globalAlpha = 1;
  if (a.labels === false) {
    g.restore();
    return;
  }
  g.fillStyle = a.text;
  const right = a.left + a.plotW;
  ticks.forEach((k, i) => {
    const label = i === ticks.length - 1 ? `${k.label} ${unit}` : k.label;
    const w = g.measureText(label).width;
    g.fillText(label, Math.max(a.left, Math.min(right - w - 1, X(k.t) - w / 2)), a.height - 4);
  });
  const wide = span >= 120 ? `${+(span / 60).toPrecision(3)} min` : span >= 1 ? `${+span.toPrecision(3)} s` : `${+(span * 1000).toPrecision(3)} ms`;
  g.fillText(`↔ ${wide}`, 2, a.height - 4);
  g.restore();
}

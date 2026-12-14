// The review grid: 25 detected events at a time, each cut from the trace around
// its peak, as Igor's Cerebro panel showed them. Clicking an event turns it
// down, clicking again takes that back; nothing is deleted.
//
// Two y scales. "Each event" fits every cell to its own trace, as Igor did.
// "Same for the series" is new: every cell spans the same number of pA from
// its own baseline, set by the 95th percentile of the series' amplitudes, so a
// small event looks small. Cells whose trace runs off that scale are marked.
// The percentile only sets where the scale starts: a person can type another
// amplitude or step it up and down, and go back to the default.

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { blinkDelay } from "./Plot.tsx";
import { useTheme } from "./theme.ts";
import type { Wave } from "../core/igorOps.ts";
import { minMaxColumns } from "../core/preview.ts";
import { amplitudePercentile, fixedRange, type AverageTag, type ReviewItem } from "../core/review.ts";

const COLS = 5;
const ROWS = 5;
const PER_PAGE = COLS * ROWS;
const CELL_H = 112;
/** Height of the strip along the top of a cell that shows the event in the traces when clicked, px. */
export const TAB_H = 17;
const WIDTHS_MS = [2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000];
/** Where the peak sits across the cell. */
const PEAK_AT = 0.35;
const PERCENT = 95;

export type YMode = "each" | "series";
type Order = "time" | "smallest" | "disputed";

/** The runs a merged list was made from, and which of them hold each event (by peak time). */
export interface GridRuns {
  names: string[];
  colors: string[];
  inRun: ReadonlyMap<number, boolean[]>;
}

/**
 * The grid's scale, for the average to be drawn on (Viewer.tsx): the window around each peak, and in "Same" the pA
 * each cell spans about its baseline (null in "Each", where every cell fits its own trace).
 */
export interface GridScale {
  before_s: number;
  after_s: number;
  /** About a baseline of 0: [low, high], A. */
  range: [number, number] | null;
}

export interface ReviewGridProps {
  wave: Wave;
  items: ReviewItem[];
  sign: -1 | 1;
  onToggle: (item: ReviewItem) => void;
  /** Show this time in the trace displays. */
  onShow: (t: number) => void;
  /** Peak time of the event the trace displays are showing: its cell is outlined, blinking. */
  focus?: number | null;
  /** When the list is several runs merged: each cell is marked with the runs that hold its event. */
  runs?: GridRuns;
  /** Each standing event's place in the average list, by peak time. */
  average?: ReadonlyMap<number, AverageTag>;
  /** Put the event into the average or take it out (shift-click, or a click in "average" mode). */
  onAverage?: (item: ReviewItem) => void;
  /** Turn down, or restore, the events on the page in view. */
  onPage?: (items: ReviewItem[], rejected: boolean) => void;
  /** Told the time of the first event on the page when the page changes, so the trace displays can follow it. */
  onLead?: (t: number) => void;
  /** While given, a click in a cell marks a time there, and a second click on the mark adds an event at it. */
  onAdd?: (t: number) => void;
  /** Controls put at the start of the first line above the grid. */
  lead?: ReactNode;
  /** Told the scale whenever it changes, so the average can be drawn the same way. */
  onScale?: (scale: GridScale) => void;
  /** Names the set of events shown (a range chosen on a distribution); when it changes the grid goes to its first page. */
  view?: string;
}

const pA = (v: number) => `${(v * 1e12).toFixed(Math.abs(v) < 1e-10 ? 1 : 0)} pA`;

export function ReviewGrid(p: ReviewGridProps) {
  const theme = useTheme();
  const canvas = useRef<HTMLCanvasElement>(null);
  const [width, setWidth] = useState(1000);
  const [page, setPage] = useState(0);
  const [widthIndex, setWidthIndex] = useState(3);
  const [yMode, setYMode] = useState<YMode>("each");
  const [order, setOrder] = useState<Order>("time");
  const [offScale, setOffScale] = useState(0);
  /** The scale amplitude a person chose, in pA as typed; null while the default stands. */
  const [typed, setTyped] = useState<string | null>(null);
  /** What a plain click on an event does. */
  const [clickFor, setClickFor] = useState<"event" | "average">("event");
  const wrap = useRef<HTMLDivElement>(null);
  /** In add mode: the time marked by a first click, and the cell (by its event's peak time) it was marked in. */
  const [pending, setPending] = useState<{ cell: number; t: number } | null>(null);
  const adding = !!p.onAdd;
  useEffect(() => setPage(0), [p.view]);
  useEffect(() => {
    if (!adding) setPending(null);
  }, [adding]);

  const ordered = useMemo(() => {
    if (order === "time") return p.items;
    if (order === "disputed") {
      const disputed = (i: ReviewItem) => (p.runs?.inRun.get(i.event.peakTime)?.every(Boolean) === false ? 0 : 1);
      return [...p.items].sort((a, b) => disputed(a) - disputed(b) || a.event.peakTime - b.event.peakTime);
    }
    return [...p.items].sort((a, b) => Math.abs(a.event.relPeak) - Math.abs(b.event.relPeak));
  }, [p.items, order, p.runs]);
  // The scale is built on every event shown, rejected or not, so it does not move while events are turned down.
  const standard = useMemo(() => amplitudePercentile(p.items.map((i) => i.event), PERCENT), [p.items]);
  const chosen = typed === null ? NaN : Number(typed) * 1e-12;
  const amplitude = typed !== null && chosen > 0 && Number.isFinite(chosen) ? chosen : standard;
  const step = (k: number) => setTyped(String(+(amplitude * 1e12 * k).toPrecision(3)));
  const peakTimes = useMemo(() => p.items.filter((i) => i.status !== "rejected").map((i) => i.event.peakTime), [p.items]);

  const pages = Math.max(1, Math.ceil(ordered.length / PER_PAGE));
  const at = Math.min(page, pages - 1);
  const shown = useMemo(() => ordered.slice(at * PER_PAGE, at * PER_PAGE + PER_PAGE), [ordered, at]);
  const span = WIDTHS_MS[widthIndex] * 1e-3;
  const onScale = useRef(p.onScale);
  onScale.current = p.onScale;
  useEffect(() => {
    onScale.current?.({
      before_s: PEAK_AT * span,
      after_s: (1 - PEAK_AT) * span,
      range: yMode === "series" && amplitude > 0 ? fixedRange(0, amplitude, p.sign) : null,
    });
  }, [span, yMode, amplitude, p.sign]);

  // arrow keys: left and right turn the page, up zooms in on the x axis, down zooms out.
  // Only while the grid is on screen, and never while typing in a field.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
      const r = wrap.current?.getBoundingClientRect();
      if (!r || r.bottom < 0 || r.top > window.innerHeight || r.width === 0) return;
      if (e.key === "Escape") setPending(null);
      else if (e.key === "ArrowLeft") setPage((n) => Math.max(0, Math.min(n, pages - 1) - 1));
      else if (e.key === "ArrowRight") setPage((n) => Math.min(pages - 1, n + 1));
      else if (e.key === "ArrowUp") setWidthIndex((i) => Math.max(0, i - 1));
      else if (e.key === "ArrowDown") setWidthIndex((i) => Math.min(WIDTHS_MS.length - 1, i + 1));
      else return;
      if (e.key !== "Escape") e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pages]);

  useEffect(() => {
    const el = canvas.current?.parentElement;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(Math.max(400, Math.floor(el.clientWidth))));
    ro.observe(el);
    setWidth(Math.max(400, Math.floor(el.clientWidth)));
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    const height = ROWS * CELL_H;
    c.width = width * dpr;
    c.height = height * dpr;
    const g = c.getContext("2d");
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const css = getComputedStyle(c);
    const v = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
    const ink = v("--ink", "#222");
    const muted = v("--muted", "#666");
    const line = v("--line", "#ccc");
    const flag = v("--flag", "#b4480c");
    const ok = v("--ok", "#1d7a46");
    const accent = v("--accent", "#1f5fbf");
    g.clearRect(0, 0, width, height);
    g.font = "11px system-ui, sans-serif";
    const cellW = width / COLS;
    let clipped = 0;

    shown.forEach((item, k) => {
      const ev = item.event;
      const x0 = (k % COLS) * cellW;
      const y0 = Math.floor(k / COLS) * CELL_H;
      const t1 = ev.peakTime - PEAK_AT * span;
      const t2 = t1 + span;
      const cols = Math.max(1, Math.floor(cellW) - 2);
      const { min, max } = minMaxColumns(p.wave, t1, t2, cols);
      let dataLo = Infinity;
      let dataHi = -Infinity;
      for (let i = 0; i < cols; i++) {
        if (min[i] < dataLo) dataLo = min[i];
        if (max[i] > dataHi) dataHi = max[i];
      }
      let lo = dataLo;
      let hi = dataHi;
      let off = false;
      if (yMode === "series" && amplitude > 0 && ev.baseline === ev.baseline) {
        [lo, hi] = fixedRange(ev.baseline, amplitude, p.sign);
        off = dataLo < lo || dataHi > hi;
        if (off) clipped++;
      } else {
        if (!(hi > lo)) { lo = (Number.isFinite(lo) ? lo : 0) - 1e-12; hi = lo + 2e-12; }
        const pad = 0.08 * (hi - lo);
        lo -= pad;
        hi += pad;
      }
      const top = y0 + 16;
      const h = CELL_H - 18;
      const X = (t: number) => x0 + 1 + ((t - t1) / span) * (cellW - 2);
      const Y = (val: number) => top + h - ((val - lo) / (hi - lo)) * h;
      const rejected = item.status === "rejected";

      g.save();
      g.beginPath();
      g.rect(x0 + 1, y0 + 1, cellW - 2, CELL_H - 2);
      g.clip();
      if (rejected) {
        g.globalAlpha = 0.1;
        g.fillStyle = flag;
        g.fillRect(x0, y0, cellW, CELL_H);
        g.globalAlpha = 1;
      }
      // baseline, over the window it was measured in
      if (ev.baseline === ev.baseline) {
        g.strokeStyle = accent;
        g.lineWidth = 1.5;
        g.beginPath();
        g.moveTo(X(ev.baseStart), Y(ev.baseline));
        g.lineTo(X(ev.baseEnd), Y(ev.baseline));
        g.stroke();
      }
      // the trace
      g.strokeStyle = rejected ? muted : ink;
      g.globalAlpha = rejected ? 0.55 : 1;
      g.lineWidth = 1;
      g.beginPath();
      if (span / p.wave.dx <= 2 * cols) {
        const first = Math.max(0, Math.floor((t1 - p.wave.x0) / p.wave.dx));
        const last = Math.min(p.wave.y.length - 1, Math.ceil((t2 - p.wave.x0) / p.wave.dx));
        for (let i = first; i <= last; i++) {
          const x = X(p.wave.x0 + i * p.wave.dx);
          const y = Y(p.wave.y[i]);
          if (i === first) g.moveTo(x, y);
          else g.lineTo(x, y);
        }
      } else {
        for (let i = 0; i < cols; i++) {
          if (Number.isNaN(min[i])) continue;
          g.moveTo(x0 + 1 + i + 0.5, Y(max[i]) - 0.5);
          g.lineTo(x0 + 1 + i + 0.5, Y(min[i]) + 0.5);
        }
      }
      g.stroke();
      g.globalAlpha = 1;
      // add mode: the time marked by the first click
      if (pending && pending.cell === ev.peakTime) {
        g.strokeStyle = accent;
        g.lineWidth = 1.5;
        g.setLineDash([4, 3]);
        g.beginPath();
        g.moveTo(X(pending.t), y0 + 16);
        g.lineTo(X(pending.t), y0 + CELL_H - 2);
        g.stroke();
        g.setLineDash([]);
      }
      // other events in the window, as ticks along the bottom
      g.fillStyle = muted;
      let i = lowerBound(peakTimes, t1);
      for (; i < peakTimes.length && peakTimes[i] <= t2; i++) {
        if (peakTimes[i] !== ev.peakTime) g.fillRect(X(peakTimes[i]) - 1, y0 + CELL_H - 8, 2, 6);
      }
      // this event's peak
      g.fillStyle = rejected ? muted : item.status === "added" ? accent : ok;
      g.beginPath();
      g.arc(X(ev.peakTime), Math.min(top + h, Math.max(top, Y(ev.peak))), 3.5, 0, 2 * Math.PI);
      g.fill();
      if (rejected) {
        g.strokeStyle = flag;
        g.lineWidth = 1.5;
        g.beginPath();
        g.moveTo(x0 + 6, y0 + 20);
        g.lineTo(x0 + cellW - 6, y0 + CELL_H - 6);
        g.moveTo(x0 + cellW - 6, y0 + 20);
        g.lineTo(x0 + 6, y0 + CELL_H - 6);
        g.stroke();
      }
      g.restore();

      // the strip along the top: a click there shows the event in the traces and changes nothing
      g.globalAlpha = p.focus === ev.peakTime ? 0.9 : 0.45;
      g.fillStyle = line;
      g.fillRect(x0 + 2, y0 + 2, cellW - 4, TAB_H - 2);
      g.globalAlpha = 1;
      g.fillStyle = rejected ? flag : item.status === "added" ? accent : p.focus === ev.peakTime ? ink : muted;
      const note = rejected ? "  rejected" : item.status === "added" ? "  added" : "";
      g.fillText(`\u25B2 ${ev.peakTime.toFixed(4)} s  ${pA(ev.relPeak)}${note}`, x0 + 5, y0 + 12);
      // its place in the average: in by the rule, in or out by hand; nothing when the rule leaves it out
      const tag = p.average?.get(ev.peakTime);
      if (tag && !rejected && tag.code !== 0) {
        const text = tag.code === 1 ? "avg" : tag.code > 1 ? "avg, by hand" : "not avg, by hand";
        g.fillStyle = tag.inAverage ? ok : flag;
        g.font = "bold 11px system-ui, sans-serif";
        g.fillText(text, x0 + 5, y0 + CELL_H - 11);
        g.font = "11px system-ui, sans-serif";
      }
      // which runs hold this event: one square per run, filled if it does
      const held = p.runs?.inRun.get(ev.peakTime);
      if (p.runs && held) {
        const size = 9;
        held.forEach((inRun, r) => {
          const sx = x0 + cellW - 6 - (held.length - r) * (size + 3);
          g.strokeStyle = p.runs!.colors[r];
          g.fillStyle = p.runs!.colors[r];
          g.lineWidth = 1.5;
          if (inRun) g.fillRect(sx, y0 + 4, size, size);
          else g.strokeRect(sx + 0.75, y0 + 4.75, size - 1.5, size - 1.5);
        });
      }
      if (off) {
        g.fillStyle = flag;
        const text = "off scale";
        g.fillText(text, x0 + cellW - g.measureText(text).width - 5, y0 + CELL_H - 5);
      }
      g.strokeStyle = rejected ? flag : item.status === "added" ? accent : line;
      g.lineWidth = 1;
      g.strokeRect(x0 + 1.5, y0 + 1.5, cellW - 3, CELL_H - 3);
    });
    setOffScale(clipped);
  }, [p.wave, p.sign, p.runs, p.average, shown, span, yMode, amplitude, peakTimes, width, theme, pending, p.focus]);

  // set once for each event marked and each page: a delay worked out again on a later drawing would shift the pulse
  const focusDelay = useMemo(blinkDelay, [p.focus, at, order]);
  // the grid turns to the page of the event the displays show, when it is on another page (an event
  // clicked in a display, a step to the next event); that turn must not send the displays to the page's first
  const followed = useRef(false);
  useEffect(() => {
    if (p.focus === null || p.focus === undefined) return;
    const k = ordered.findIndex((i) => i.event.peakTime === p.focus);
    if (k < 0) return;
    const to = Math.floor(k / PER_PAGE);
    if (to !== at) {
      followed.current = true;
      setPage(to);
    }
    // when the event shown changes, not when the page is turned by hand
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.focus]);

  // the trace displays follow the first event of the page as pages are turned
  const lead = shown[0]?.event.peakTime;
  const onLead = useRef(p.onLead);
  onLead.current = p.onLead;
  useEffect(() => {
    if (followed.current) {
      followed.current = false;
      return;
    }
    if (lead !== undefined) onLead.current?.(lead);
    // when the page or the order changes, not when an event on it is turned down
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [at, order]);

  /** A click in a cell: in add mode it marks a time, or adds at the mark when the mark is clicked; otherwise it turns the event down or changes its average tag. */
  function clickCell(item: ReviewItem, e: React.MouseEvent<HTMLButtonElement>) {
    // the strip along the top is the safe place: it shows the event in the traces and changes nothing.
    // (A click made with the keyboard has no place; it acts on the event, as before.)
    if (e.detail > 0 && e.clientY - e.currentTarget.getBoundingClientRect().top <= TAB_H) {
      p.onShow(item.event.peakTime);
      return;
    }
    if (p.onAdd) {
      const r = e.currentTarget.getBoundingClientRect();
      const t = item.event.peakTime - PEAK_AT * span + ((e.clientX - r.left) / r.width) * span;
      if (pending && pending.cell === item.event.peakTime && Math.abs(t - pending.t) <= 0.035 * span) {
        p.onAdd(pending.t);
        setPending(null);
      } else setPending({ cell: item.event.peakTime, t });
      return;
    }
    if ((clickFor === "average") !== e.shiftKey && p.onAverage) p.onAverage(item);
    else p.onToggle(item);
  }

  const counts = { kept: 0, rejected: 0, added: 0 };
  for (const i of p.items) counts[i.status]++;

  return (
    <div>
      <p className="tools">
        {p.lead}
        <span className="sub" title={`${counts.kept + counts.rejected} detected, ${counts.rejected} turned down, ${counts.added} added by hand. In the average: no other event within the event trace length either side; a rejected event is never in it. In each cell, the blue bar is the baseline and the ticks along the bottom are other events.`}>
          <strong>{counts.kept + counts.added} events stand</strong> of {counts.kept + counts.rejected}: {counts.rejected} down{counts.added ? `, ${counts.added} added` : ""}
          {p.average ? `; ${[...p.average.values()].filter((a) => a.inAverage).length} in avg${[...p.average.values()].some((a) => a.code > 1 || a.code < 0) ? ` (${[...p.average.values()].filter((a) => a.code > 1).length} in, ${[...p.average.values()].filter((a) => a.code < 0).length} out by hand)` : ""}` : ""}
          {yMode === "series" && amplitude > 0 ? `; cells span ${pA(1.65 * amplitude)}${offScale > 0 ? `, ${offScale} off scale` : ""}` : ""}
        </span>
        {adding && (
          <span className="ready">
            {pending ? `Click the dashed mark again to add an event at ${pending.t.toFixed(4)} s, or click elsewhere to move it. ` : "Click the missed event in a cell or in the raw trace. "}
            {pending && <button type="button" onClick={() => { p.onAdd?.(pending.t); setPending(null); }}>Add at {pending.t.toFixed(4)} s</button>}
            {pending && <button type="button" onClick={() => setPending(null)}>Cancel</button>}
          </span>
        )}
      </p>
      <p className="tools" title="Arrow keys: ← → turn the page, ↑ ↓ zoom the x axis in and out. A click rejects or restores an event, or changes its place in the average, as chosen here; shift-click does the other. A click on the strip along the top of a cell shows that event in the traces above and changes nothing; the event shown blinks.">
        <button type="button" disabled={at === 0} onClick={() => setPage(at - 1)}>◀ Page</button>
        <span className="sub">Page {at + 1} of {pages}</span>
        <button type="button" disabled={at >= pages - 1} onClick={() => setPage(at + 1)}>Page ▶</button>
        <span className="sep" />
        <button type="button" disabled={!p.onPage || shown.every((i) => i.status !== "kept")} onClick={() => p.onPage?.(shown, true)}>Reject all {shown.length}</button>
        <button type="button" disabled={!p.onPage || shown.every((i) => i.status !== "rejected")} onClick={() => p.onPage?.(shown, false)}>Accept all {shown.length}</button>
        <span className="sep" />
        <span className="sub">click:</span>
        <button type="button" className={clickFor === "event" ? "on" : undefined} onClick={() => setClickFor("event")} title="A click rejects or restores the event">Reject</button>
        <button type="button" className={clickFor === "average" ? "on" : undefined} disabled={!p.onAverage} onClick={() => setClickFor("average")} title="A click puts the event in or out of the average">Average</button>
        <span className="sep" />
        <button type="button" disabled={widthIndex === 0} onClick={() => setWidthIndex(widthIndex - 1)}>Narrower</button>
        <span className="sub">{WIDTHS_MS[widthIndex]} ms</span>
        <button type="button" disabled={widthIndex === WIDTHS_MS.length - 1} onClick={() => setWidthIndex(widthIndex + 1)}>Wider</button>
        <span className="sep" />
        <span className="sub">y:</span>
        <button type="button" className={yMode === "each" ? "on" : undefined} onClick={() => setYMode("each")} title="Each event fits its own cell">Each</button>
        <button type="button" className={yMode === "series" ? "on" : undefined} onClick={() => setYMode("series")} title="Every cell spans the same number of pA, so a small event looks small">Same</button>
        {yMode === "series" && standard > 0 && (
          <>
            <label className="goto">
              <input type="text" inputMode="decimal" aria-label="Scale amplitude in pA"
                value={typed ?? String(+(standard * 1e12).toPrecision(3))} onChange={(e) => setTyped(e.target.value)} /> pA
            </label>
            <button type="button" title="Show larger events whole" onClick={() => step(1.25)}>y −</button>
            <button type="button" title="Magnify small events" onClick={() => step(0.8)}>y +</button>
            {typed !== null && <button type="button" onClick={() => setTyped(null)}>Back to {pA(standard)}</button>}
          </>
        )}
        <span className="sep" />
        <span className="sub">order:</span>
        <button type="button" className={order === "time" ? "on" : undefined} onClick={() => { setOrder("time"); setPage(0); }}>Time</button>
        <button type="button" className={order === "smallest" ? "on" : undefined} onClick={() => { setOrder("smallest"); setPage(0); }}>Smallest</button>
        {p.runs && <button type="button" className={order === "disputed" ? "on" : undefined} onClick={() => { setOrder("disputed"); setPage(0); }}>Disputed</button>}
      </p>
      <div ref={wrap} className="grid-wrap" style={{ height: ROWS * CELL_H }}>
        <canvas ref={canvas} style={{ width: "100%", height: ROWS * CELL_H }} role="img" aria-label="Detected events" />
        <div className="grid-hits">
          {shown.map((item) => (
            <button
              key={`${item.status}${item.event.peakTime}`}
              type="button"
              className={p.focus === item.event.peakTime ? "focus" : undefined}
              style={p.focus === item.event.peakTime ? ({ "--blink-delay": focusDelay, ...(adding ? { cursor: "crosshair" } : {}) } as React.CSSProperties) : adding ? { cursor: "crosshair" } : undefined}
              aria-pressed={item.status === "rejected"}
              aria-label={`Event at ${item.event.peakTime.toFixed(4)} s, ${pA(item.event.relPeak)}, ${item.status}`}
              title={adding ? "Click where the missed event is; click the dashed mark again to add it, or anywhere else to move the mark. Esc cancels." : "Click to turn down or restore, or to change its place in the average, as chosen above; shift-click does the other. The strip along the top shows it in the traces above without changing it."}
              onClick={(e) => clickCell(item, e)}
              onDoubleClick={() => p.onShow(item.event.peakTime)}
            >
              <span className="show-tab" title="Show this event in the traces above. Nothing is changed." />
            </button>
          ))}
        </div>
      </div>
      {p.runs && (
        <p className="sub">
          {p.items.filter((i) => p.runs!.inRun.get(i.event.peakTime)?.every(Boolean) === false).length} of these events are not in every run.{" "}
          Squares, top right of each event, one per run, filled where the run holds the event:{" "}
          {p.runs.names.map((name, r) => (
            <span key={name}><span style={{ color: p.runs!.colors[r] }}>■</span> {name}{r < p.runs!.names.length - 1 ? "; " : "."}</span>
          ))}
        </p>
      )}
    </div>
  );
}

/** First index whose value is not below x, in a sorted list. */
function lowerBound(a: readonly number[], x: number): number {
  let lo = 0;
  let hi = a.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (a[mid] < x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

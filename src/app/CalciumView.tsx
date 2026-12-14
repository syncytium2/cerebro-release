// Calcium beside the loose patch (ADR 636b): on the join page, an imaging recording as interface2 exports it
// (<slice_id>.klab.json, core/klab.ts) drawn above the cell's continuous loose-patch trace and its events, on the
// page's one time axis. Absent until a person chooses the file. Nothing is drawn unless the imaging file was made
// from this cell as the page holds it (matchKlab): the same cell, the same events, the same offset.
//
// What a person reads off it: where the events stop, where calcium rises with no event under it, and where the
// electrode was not recording. It is a picture for that, not a measurement: the two clocks agree to about a second.

import { useEffect, useMemo, useRef, useState } from "react";
import { envelopeRange, type Envelope } from "../core/envelope.ts";
import { frameTime, imagingToFileClock, matchKlab, roiRange, type CellAsSaved, type Klab } from "../core/klab.ts";
import type { KlabReply } from "./klabWorker.ts";
import { TimeCanvas, type DrawArea } from "./TimeCanvas.tsx";

/** One joined series' trace as lows and highs, placed on the cell's axis. */
export interface PlacedEnvelope {
  series: number;
  /** Added to the envelope's own times to reach the cell's axis, s. */
  offset: number;
  env: Envelope;
}

/** A series of the cell that is not joined: where it lies on the cell's axis, why it is out, and its trace once read. */
export interface LeftOutSeries {
  series: number;
  reason: string;
  /** Added to the envelope's own times to reach the cell's axis, s: the series' start after the first joined series'. */
  offset: number;
  duration: number;
  /** False for a series wholly before the picture's start (before t = 0 and the imaging): named, never read or drawn. */
  drawn: boolean;
  env: Envelope | null;
}

const BAND_H = 13;
const TICKS_H = 16;

export function CalciumView(props: {
  /** The cell as it would be saved now, or why it cannot be said yet. */
  cell: CellAsSaved | { problem: string } | null;
  t1: number;
  t2: number;
  tMin: number;
  tMax: number;
  onView: (t1: number, t2: number) => void;
  /** Told the stretch of the cell's axis the imaging covers, so the page's axis can reach it; null when none is drawn. */
  onSpan: (span: [number, number] | null) => void;
  envelopes: PlacedEnvelope[];
  /** Series whose trace is still being read. */
  pending: number;
  /** Stretches with no loose-patch recording, on the cell's axis. */
  gaps: readonly (readonly [number, number])[];
  /** Series of the cell that are not joined, drawn greyed where they were recorded. Their events are in no file. */
  leftOut: readonly LeftOutSeries[];
  leftOutProblem: string | null;
  /** Event times on the cell's axis: those that stand, those turned down in review, those added by hand. */
  kept: ArrayLike<number>;
  rejected: readonly number[];
  added: readonly number[];
}) {
  const [klab, setKlab] = useState<{ klab: Klab; name: string; bytes: number } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [reading, setReading] = useState<string | null>(null);
  const [others, setOthers] = useState<ReadonlySet<number>>(new Set());
  const worker = useRef<Worker | null>(null);
  useEffect(() => () => worker.current?.terminate(), []);

  const choose = (file: File | undefined) => {
    if (!file) return;
    setProblem(null);
    setReading(`Reading ${file.name} (${(file.size / 1e6).toFixed(0)} MB) and checking its hashes…`);
    worker.current ??= new Worker(new URL("./klabWorker.ts", import.meta.url), { type: "module" });
    worker.current.onmessage = (e: MessageEvent<KlabReply>) => {
      setReading(null);
      if (e.data.ok) {
        setKlab({ klab: e.data.klab, name: e.data.name, bytes: e.data.bytes });
        setOthers(new Set());
      } else {
        setProblem(`${e.data.name} was not read: ${e.data.why}.`);
      }
    };
    worker.current.onerror = (e) => {
      setReading(null);
      setProblem(`${file.name} was not read: ${e.message}`);
    };
    worker.current.postMessage(file);
  };

  const k = klab?.klab ?? null;
  const cell = props.cell && !("problem" in props.cell) ? props.cell : null;
  const match = useMemo(() => (k && cell ? matchKlab(k, cell) : null), [k, cell]);
  const drawable = !!k && !!match && match.refusals.length === 0;
  const offset = match?.offset_s ?? 0;
  /** A frame's place on the cell's axis. */
  const at = (i: number) => imagingToFileClock(frameTime(k!.time[i]), offset);

  const span = useMemo<[number, number] | null>(() => {
    if (!k || !drawable) return null;
    const last = k.nFrames - 1;
    return [imagingToFileClock(frameTime(k.time[0]), offset), imagingToFileClock(frameTime(k.time[last]), offset) + k.dtNominal_s];
  }, [k, drawable, offset]);
  const { onSpan } = props;
  useEffect(() => {
    onSpan(span);
    return () => onSpan(null);
  }, [span?.[0], span?.[1]]); // eslint-disable-line react-hooks/exhaustive-deps

  const shown = k ? [...(k.target !== null ? [k.target] : []), ...[...others].filter((r) => r !== k.target).sort((a, b) => a - b)] : [];

  const band = (a: DrawArea) => {
    if (!k) return;
    const { g, X } = a;
    // the protocol's regions: a band along the top with the name, and a line down each edge
    k.regions.forEach((r, i) => {
      const x1 = X(imagingToFileClock(r.start_s, offset));
      const x2 = X(imagingToFileClock(r.end_s, offset));
      g.fillStyle = a.color(i % 2 ? "--teal" : "--purple");
      g.globalAlpha = 0.3;
      g.fillRect(x1, 0, x2 - x1, BAND_H);
      g.globalAlpha = 0.5;
      g.fillRect(x1, 0, 1, a.plotH);
      g.globalAlpha = 1;
      g.fillStyle = a.color("--ink");
      const tx = Math.max(x1, a.left) + 4;
      if (x2 - tx > g.measureText(r.name).width + 6) g.fillText(r.name, tx, BAND_H - 3);
    });
  };
  const gapShade = (a: DrawArea) => {
    a.g.fillStyle = a.color("--flag");
    a.g.globalAlpha = 0.16;
    for (const [gs, ge] of props.gaps) {
      const x = a.X(gs);
      a.g.fillRect(x, 0, Math.max(1, a.X(ge) - x), a.plotH);
    }
    a.g.globalAlpha = 1;
  };

  const drawCalcium = (a: DrawArea) => {
    if (!k || !drawable) return { top: "", bottom: "" };
    const { g, X, plotH, plotW, left } = a;
    gapShade(a);
    // what the producer did to the imaging: blanked frames are not data, onset-only frames are data with onsets not trusted
    for (const c of k.cleaning) {
      if (c.start_s === null || c.end_s === null) continue;
      const x1 = X(imagingToFileClock(c.start_s, offset));
      const x2 = X(imagingToFileClock(c.end_s, offset));
      if (c.method === "blank") {
        g.fillStyle = a.color("--muted");
        g.globalAlpha = 0.28;
        g.fillRect(x1, BAND_H, Math.max(1, x2 - x1), plotH - BAND_H);
      } else {
        g.strokeStyle = a.color("--focus");
        g.globalAlpha = 0.9;
        g.setLineDash([3, 3]);
        g.strokeRect(x1 + 0.5, BAND_H + 0.5, Math.max(1, x2 - x1), plotH - BAND_H - 1);
        g.setLineDash([]);
      }
      g.globalAlpha = 1;
    }
    band(a);
    // the frames in view
    let i1 = 0;
    let i2 = k.nFrames;
    {
      // time is strictly increasing: find the first frame that ends after t1 and the last that starts before t2
      let lo = 0;
      let hi = k.nFrames - 1;
      while (lo < hi) {
        const m = (lo + hi) >> 1;
        if (at(m) + k.dtNominal_s < props.t1) lo = m + 1;
        else hi = m;
      }
      i1 = lo;
      lo = i1;
      hi = k.nFrames;
      while (lo < hi) {
        const m = (lo + hi) >> 1;
        if (at(m) <= props.t2) lo = m + 1;
        else hi = m;
      }
      i2 = lo;
    }
    let lo = Infinity;
    let hi = -Infinity;
    for (const r of shown) {
      const range = roiRange(k, r, i1, i2);
      if (!range) continue;
      if (range[0] < lo) lo = range[0];
      if (range[1] > hi) hi = range[1];
    }
    if (!(hi >= lo)) return { top: "no frames here", bottom: "" };
    const pad = 0.06 * (hi - lo || 0.01);
    lo -= pad;
    hi += pad;
    const top = BAND_H + 2;
    const Y = (v: number) => plotH - ((v - lo) / (hi - lo)) * (plotH - top);
    if (lo < 0 && hi > 0) {
      g.strokeStyle = a.color("--line");
      g.beginPath();
      g.moveTo(left, Math.round(Y(0)) + 0.5);
      g.lineTo(left + plotW, Math.round(Y(0)) + 0.5);
      g.stroke();
    }
    const dense = (i2 - i1) > plotW * 1.5;
    // the others first, the patched cell on top
    for (const r of [...shown].reverse()) {
      const target = r === k.target;
      g.strokeStyle = a.color(target ? "--ok" : "--muted");
      g.lineWidth = target ? 1.4 : 1;
      g.globalAlpha = target ? 1 : 0.75;
      g.beginPath();
      const base = r * k.nFrames;
      if (dense) {
        // more frames than pixels: each pixel column from its lowest to its highest
        let col = -1;
        let cLo = Infinity;
        let cHi = -Infinity;
        const flush = () => {
          if (col >= 0 && cHi >= cLo) {
            g.moveTo(col + 0.5, Y(cHi) - 0.5);
            g.lineTo(col + 0.5, Y(cLo) + 0.5);
          }
        };
        for (let i = i1; i < i2; i++) {
          const x = Math.floor(X(at(i)));
          if (x !== col) {
            flush();
            col = x;
            cLo = Infinity;
            cHi = -Infinity;
          }
          const v = k.dff[base + i];
          if (v !== v) continue;
          if (v < cLo) cLo = v;
          if (v > cHi) cHi = v;
        }
        flush();
      } else {
        // a step per frame, from its time to the next frame's; an empty frame lifts the pen
        let down = false;
        for (let i = i1; i < i2; i++) {
          const v = k.dff[base + i];
          if (v !== v) {
            down = false;
            continue;
          }
          const x1 = X(at(i));
          const x2 = X(i + 1 < k.nFrames ? at(i + 1) : at(i) + k.dtNominal_s);
          const y = Y(v);
          if (down) g.lineTo(x1, y);
          else g.moveTo(x1, y);
          g.lineTo(x2, y);
          down = true;
        }
      }
      g.stroke();
      g.globalAlpha = 1;
      g.lineWidth = 1;
    }
    return { top: `${hi.toPrecision(3)} dF/F0`, bottom: lo.toPrecision(3) };
  };

  const drawTrace = (a: DrawArea) => {
    const { g, X, plotH, plotW, left } = a;
    gapShade(a);
    if (k && drawable) band(a);
    const top = BAND_H + TICKS_H;
    let lo = Infinity;
    let hi = -Infinity;
    const outDrawn: PlacedEnvelope[] = props.leftOut.flatMap((l) => (l.env && l.env.min.length > 0 ? [{ series: l.series, offset: l.offset, env: l.env }] : []));
    // the scale takes in the series left out too: a series is often left out because its trace went somewhere else
    for (const e of [...props.envelopes, ...outDrawn]) {
      const r = envelopeRange(e.env, props.t1 - e.offset, props.t2 - e.offset);
      if (!r) continue;
      if (r[0] < lo) lo = r[0];
      if (r[1] > hi) hi = r[1];
    }
    // a series left out: a grey ground over the stretch it was recorded in, with its number
    for (const l of props.leftOut) {
      if (!l.drawn) continue;
      const x1 = X(l.offset);
      const x2 = X(l.offset + l.duration);
      if (x2 < left || x1 > left + plotW) continue;
      g.fillStyle = a.color("--muted");
      g.globalAlpha = 0.14;
      g.fillRect(x1, top, Math.max(1, x2 - x1), plotH - top);
      g.globalAlpha = 1;
      const text = `series ${l.series}, left out`;
      const tx = Math.max(x1, left) + 4;
      if (x2 - tx > g.measureText(text).width + 6) g.fillText(text, tx, top + 11);
    }
    if (hi >= lo) {
      const pad = 0.05 * (hi - lo || 1e-12);
      lo -= pad;
      hi += pad;
      const Y = (v: number) => plotH - ((v - lo) / (hi - lo)) * (plotH - top);
      const perPixel = (props.t2 - props.t1) / plotW;
      for (const [list, color, alpha] of [[outDrawn, "--muted", 0.8], [props.envelopes, "--ink", 1]] as const) {
      g.strokeStyle = a.color(color);
      g.globalAlpha = alpha;
      g.beginPath();
      for (const e of list) {
        const n = e.env.min.length;
        const start = e.offset + e.env.x0;
        const px1 = Math.max(left, Math.floor(X(start)));
        const px2 = Math.min(left + plotW, Math.ceil(X(start + n * e.env.dt)));
        for (let px = px1; px < px2; px++) {
          const ta = props.t1 + (px - left) * perPixel - start;
          let b1 = Math.floor(ta / e.env.dt);
          let b2 = Math.ceil((ta + perPixel) / e.env.dt);
          if (b2 <= b1) b2 = b1 + 1;
          if (b1 < 0) b1 = 0;
          if (b2 > n) b2 = n;
          let cLo = Infinity;
          let cHi = -Infinity;
          for (let b = b1; b < b2; b++) {
            if (e.env.min[b] < cLo) cLo = e.env.min[b];
            if (e.env.max[b] > cHi) cHi = e.env.max[b];
          }
          if (!(cHi >= cLo)) continue;
          g.moveTo(px + 0.5, Y(cHi) - 0.5);
          g.lineTo(px + 0.5, Y(cLo) + 0.5);
        }
      }
      g.stroke();
      g.globalAlpha = 1;
      }
    }
    // the events, in a strip under the regions: those that stand, those turned down, those added by hand
    const y1 = BAND_H + 2;
    const y2 = BAND_H + TICKS_H - 2;
    const ticks = (times: ArrayLike<number>, color: string, cross: boolean) => {
      g.strokeStyle = a.color(color);
      g.lineWidth = cross ? 1.2 : 1;
      g.beginPath();
      for (let i = 0; i < times.length; i++) {
        const t = times[i];
        if (t < props.t1 || t > props.t2) continue;
        const x = Math.round(X(t)) + 0.5;
        if (cross) {
          g.moveTo(x - 3, y1 + 1);
          g.lineTo(x + 3, y2 - 1);
          g.moveTo(x + 3, y1 + 1);
          g.lineTo(x - 3, y2 - 1);
        } else {
          g.moveTo(x, y1);
          g.lineTo(x, y2);
        }
      }
      g.stroke();
      g.lineWidth = 1;
    };
    ticks(props.kept, "--ink", false);
    ticks(props.added, "--accent", false);
    ticks(props.rejected, "--flag", true);
    return hi >= lo ? { top: `${(hi * 1e12).toPrecision(3)} pA`, bottom: (lo * 1e12).toPrecision(3) } : { top: "", bottom: "" };
  };

  const greyed = props.leftOut.filter((l) => l.drawn);
  const earlier = props.leftOut.filter((l) => !l.drawn);
  const src = k?.spikes?.source;
  const blanks = k ? k.cleaning.filter((c) => c.method === "blank").length : 0;
  const onsetOnly = k ? k.cleaning.filter((c) => c.method === "onset-only").length : 0;
  const dropped = k ? k.cleaning.filter((c) => c.method === "roi-dropped").flatMap((c) => (c.rois === "ALL" ? [] : c.rois)) : [];

  return (
    <div data-calcium={klab ? (drawable ? "drawn" : "refused") : "none"}>
      <p className="tools">
        <strong>Calcium</strong>
        <label className="sub">
          Imaging recording (<code>.klab.json</code>, interface2’s export){" "}
          <input type="file" accept=".json,application/json" aria-label="Imaging recording" onChange={(e) => { choose(e.target.files?.[0]); e.target.value = ""; }} />
        </label>
        {klab && <button type="button" onClick={() => { setKlab(null); setProblem(null); }}>Stop showing it</button>}
        {!klab && !reading && <span className="sub">Optional. Drawn above the loose-patch trace and the events, on this page’s time axis. Read on this computer.</span>}
      </p>
      {reading && <p className="sub"><progress aria-label="Reading the imaging recording" style={{ width: 70 }} /> {reading}</p>}
      {problem && <p className="flag" data-calcium-problem>{problem}</p>}
      {klab && props.cell && "problem" in props.cell && <p className="flag" data-calcium-refused>Not drawn: {props.cell.problem}</p>}
      {klab && match && match.refusals.length > 0 && (
        <div className="flag" data-calcium-refused role="alert">
          <p><strong>Not drawn: {klab.name} was not made from this cell as it is here.</strong></p>
          <ul>{match.refusals.map((r) => <li key={r}>{r}</li>)}</ul>
        </div>
      )}
      {k && drawable && src && (
        <>
          <p className="sub" data-calcium-summary>
            <strong>{k.sliceId}</strong>{k.cohort ? ` (${k.cohort})` : ""}: {k.nFrames} frames every {k.dtNominal_s} s, {k.nRoi} ROIs
            {k.provenance.exportRun ? `, ${k.provenance.exportRun}` : ""}. Exported with {src.cell} revision {src.revision}
            {src.reviewed === true ? ", reviewed" : src.reviewed === false ? ", NOT reviewed" : ", review not recorded"}; started with series {src.triggered_series}
            {offset === 0 ? ", which is t = 0" : `, ${offset} s after t = 0`}.
            {k.target === null && <span className="flag"> The file does not say which ROI is the patched cell: tick the ROIs to draw.</span>}
          </p>
          {match!.notes.map((n) => <p key={n} className="flag" data-calcium-note>{n}</p>)}
          {k.warnings.map((w) => <p key={w} className="flag" data-calcium-note>{w}</p>)}
          <TimeCanvas t1={props.t1} t2={props.t2} tMin={props.tMin} tMax={props.tMax} minSpan={0.002} height={190} label="Calcium against time" onView={props.onView} draw={drawCalcium} />
          <TimeCanvas t1={props.t1} t2={props.t2} tMin={props.tMin} tMax={props.tMax} minSpan={0.002} height={170} label="Loose-patch trace against time" onView={props.onView} draw={drawTrace} />
          <p className="sub">
            <span style={{ color: "var(--ok)" }}>▬</span> {k.target !== null ? `${k.rois[k.target]}, the patched cell` : "no patched cell named"}
            {shown.length > (k.target !== null ? 1 : 0) && <> · <span style={{ color: "var(--muted)" }}>▬</span> the other ROIs ticked</>}
            {" · "}<span style={{ color: "var(--muted)" }}>■</span> {blanks} blanked span{blanks === 1 ? "" : "s"} (not data: the trace breaks)
            {" · "}<span style={{ color: "var(--focus)" }}>┆</span> {onsetOnly} onset-only span{onsetOnly === 1 ? "" : "s"} (data; onsets there not trusted)
            {" · "}<span style={{ color: "var(--flag)" }}>■</span> loose patch not recording
            {" · "}events: <span style={{ color: "var(--ink)" }}>|</span> {props.kept.length} standing, <span style={{ color: "var(--accent)" }}>|</span> {props.added.length} added by hand, <span style={{ color: "var(--flag)" }}>✕</span> {props.rejected.length} turned down
            {dropped.length > 0 && <> · ROIs the export dropped: {dropped.join(", ")}</>}
            {props.pending > 0 && <> · <span className="flag">{props.pending} series still being read</span></>}
          </p>
          {greyed.length > 0 && (
            <p className="sub" data-calcium-left-out={greyed.map((l) => l.series).join(",")}>
              <span style={{ color: "var(--muted)" }}>▬</span> <strong>Not joined, drawn in grey where {greyed.length === 1 ? "it was" : "they were"} recorded:</strong>{" "}
              {greyed.map((l) => `series ${l.series} (${l.reason})`).join("; ")}. The electrode was recording there, but{" "}
              {greyed.length === 1 ? "its" : "their"} events are in no spike file: no events are marked there, and between joined series the stretch stays shaded as a gap.
              {greyed.some((l) => !l.env) && <span className="flag"> {greyed.filter((l) => !l.env).length} still being read.</span>}
              {props.leftOutProblem && <span className="flag"> {props.leftOutProblem}</span>}
            </p>
          )}
          {earlier.length > 0 && (
            <p className="sub" data-calcium-left-out-earlier={earlier.map((l) => l.series).join(",")}>
              Not joined and not drawn, because {earlier.length === 1 ? "it ends" : "they end"} before this picture starts: {earlier.map((l) => `series ${l.series} (${l.reason})`).join("; ")}.
            </p>
          )}
          <p className="sub" data-calcium-clocks>
            The trace is each series’ lowest and highest sample in every 5 ms. <strong>The two clocks agree only to about a second</strong>: the imaging start is
            known to the second, and its clock runs late by an amount that grows with the recording’s length. Do not read a lead or a lag of less than
            that off this picture. Each frame is drawn from its time to the next frame’s; whether a frame’s time marks the start, the middle or the end of
            its exposure is not confirmed.
          </p>
          <details>
            <summary className="sub">Other ROIs ({others.size} of {k.nRoi - (k.target !== null ? 1 : 0)} drawn)</summary>
            <p className="tools">
              <button type="button" onClick={() => setOthers(new Set(k.rois.map((_, i) => i).filter((i) => i !== k.target)))}>All</button>
              <button type="button" onClick={() => setOthers(new Set())}>None</button>
              {k.rois.map((label, i) => i === k.target ? null : (
                <label key={label} className="sub">
                  <input type="checkbox" checked={others.has(i)} aria-label={`Draw ${label}`}
                    onChange={(e) => setOthers((s) => { const n = new Set(s); if (e.target.checked) n.add(i); else n.delete(i); return n; })} /> {label}
                </label>
              ))}
            </p>
          </details>
        </>
      )}
    </div>
  );
}

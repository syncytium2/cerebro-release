// The bridge view (key B in the AP inspector) and the plot of peak against step current. Both show and measure;
// neither decides. The bridge view overlays every spike-free hyperpolarising sweep about the step's onset and about
// its end (−5 to +20 ms), so a person can judge the balance by how vertical the first jump is, and states each
// sweep's jump in MΩ (core/bridge.ts). The peak plot puts the first evoked AP's peak of each positive step against the
// step current with a fitted line: a slope near Rs says the peak rises with I·Rs, i.e. an unbalanced bridge.

import { useMemo, useState } from "react";
import type { BridgeCell, PeakPoint, SweepSummary, fitLine as FitLine } from "../../core/bridge.ts";
import { JUMP_AFTER_MS, JUMP_BEFORE_MS, VIEW_MS } from "../../core/bridge.ts";
import { TracePanel, type Curve, type Trace } from "./TracePanel.tsx";
import { XYPanel, type XYCurve, type XYPoint } from "./XYPanel.tsx";

const PALETTE = ["--accent", "--ok", "--purple", "--flag", "--teal", "--bad", "--ink", "--quiet"];

function EdgePanel(p: { label: string; traces: Trace[]; curves: Curve[] }) {
  const [view, setView] = useState<[number, number]>([VIEW_MS[0] * 1e-3, VIEW_MS[1] * 1e-3]);
  const [y, setY] = useState<[number, number] | null>(null);
  return (
    <TracePanel label={p.label} unit="mV" height={220} traces={p.traces} curves={p.curves}
      t1={view[0]} t2={view[1]} tMin={VIEW_MS[0] * 1e-3} tMax={VIEW_MS[1] * 1e-3} onView={(a, b) => setView([a, b])} y={y} onY={setY} />
  );
}

export function BridgeView(p: { bridge: BridgeCell; summary: (SweepSummary | null)[]; skipped: string[] }) {
  const [sub, setSub] = useState(true);
  const rows = p.summary.flatMap((x) => (x?.bridge ? [x.bridge] : []));
  const { on, off } = useMemo(() => {
    const mk = (which: "onTrace" | "offTrace"): Trace[] => rows.map((b, i) => {
      const tr = b[which];
      const y = sub ? Float32Array.from(tr.y, (v) => v - tr.base) : tr.y;
      return { y, rate: tr.rate, t0: tr.t0, scale: 1e3, color: PALETTE[i % PALETTE.length], width: 1.2 };
    });
    return { on: mk("onTrace"), off: mk("offTrace") };
  }, [rows, sub]); // eslint-disable-line react-hooks/exhaustive-deps
  // the measuring windows, as thin lines on the time axis
  const edge: Curve[] = [
    { t: Float64Array.of(0, 0), v: Float64Array.of(-1e6, 1e6), color: "--quiet", dash: [2, 3] },
    { t: Float64Array.of(-JUMP_BEFORE_MS * 1e-3, -JUMP_BEFORE_MS * 1e-3), v: Float64Array.of(-1e6, 1e6), color: "--line", dash: [1, 3] },
    { t: Float64Array.of(JUMP_AFTER_MS[0] * 1e-3, JUMP_AFTER_MS[0] * 1e-3), v: Float64Array.of(-1e6, 1e6), color: "--line", dash: [1, 3] },
    { t: Float64Array.of(JUMP_AFTER_MS[1] * 1e-3, JUMP_AFTER_MS[1] * 1e-3), v: Float64Array.of(-1e6, 1e6), color: "--line", dash: [1, 3] },
  ];
  const f = (x: number | null) => (x === null ? "—" : x.toFixed(1));
  return (
    <div className="card" data-bridge aria-label="Bridge view">
      <h3>Bridge view <span className="sub">(B) · every hyperpolarising sweep with no AP from 5 ms before its onset to 20 ms after its end, overlaid</span></h3>
      {!rows.length ? <p className="flag">No hyperpolarising sweep without APs near its edges: the jump cannot be measured, and Rs starts empty.</p> : (
        <>
          <p aria-label="Bridge medians">
            <strong>Median jump: onset {f(p.bridge.medianOnset_MOhm)} MΩ · end {f(p.bridge.medianOffset_MOhm)} MΩ</strong>{" "}
            <span className="sub">({rows.length} sweep{rows.length === 1 ? "" : "s"}; jump = mean Vm {JUMP_AFTER_MS[0]}–{JUMP_AFTER_MS[1]} ms after the edge − mean over the {JUMP_BEFORE_MS} ms before it, ÷ I at the onset, ÷ −I at the end; positive when the bridge leaves I·Rs. No verdict is drawn: judge by how vertical the first jump is.)</span>{" "}
            <label className="sub"><input type="checkbox" checked={sub} onChange={(e) => setSub(e.currentTarget.checked)} /> subtract each sweep's mean over the {JUMP_BEFORE_MS} ms before the edge</label>
          </p>
          <div className="grid2" style={{ gridTemplateColumns: "1fr 1fr" }}>
            <div><p className="sub">Onset: t = 0 at the stimulus edge, mV{sub ? " from the level before it" : ""}</p><EdgePanel label="bridge onset" traces={on} curves={edge} /></div>
            <div><p className="sub">End of the step: t = 0 at the stimulus edge</p><EdgePanel label="bridge offset" traces={off} curves={edge} /></div>
          </div>
          <table className="bridgetab" aria-label="Bridge sweeps" style={{ fontSize: 12, borderCollapse: "collapse" }}>
            <thead><tr><th style={{ textAlign: "left" }}>colour</th><th>sweep</th><th>step pA</th><th>onset MΩ</th><th>end MΩ</th></tr></thead>
            <tbody>
              {rows.map((b, i) => (
                <tr key={b.sweep}>
                  <td><span style={{ display: "inline-block", width: 18, height: 3, background: `var(${PALETTE[i % PALETTE.length]})` }} /></td>
                  <td>{b.sweepNumber ?? b.sweep}</td><td>{b.step_pA.toFixed(0)}</td><td>{b.onset_MOhm.toFixed(2)}</td><td>{b.offset_MOhm.toFixed(2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      {p.skipped.length > 0 && <p className="sub">Not measured: {p.skipped.join("; ")}.</p>}
    </div>
  );
}

export function PeakVsCurrent(p: {
  points: PeakPoint[];
  rs: number | null;
  corrected: boolean;
  onCorrected: (x: boolean) => void;
  fit: typeof FitLine;
  here: { step_pA: number; peak_mV: number; label: string } | null;
}) {
  const corr = p.corrected && p.rs !== null;
  const yOf = (step_pA: number, peak: number) => (corr ? peak - step_pA * 1e-12 * p.rs! * 1e9 : peak);
  const xs = p.points.map((q) => q.step_pA / 1000);
  const ys = p.points.map((q) => yOf(q.step_pA, q.peak_mV));
  const raw = p.fit(xs, p.points.map((q) => q.peak_mV));
  const f = p.fit(xs, ys);
  const curves: XYCurve[] = [];
  const pts: XYPoint[] = p.points.map((q, i) => ({ x: xs[i], y: ys[i], color: "--accent", title: `sweep ${q.sweepNumber ?? q.sweep}: ${q.step_pA.toFixed(0)} pA, peak ${ys[i].toFixed(1)} mV` }));
  if (xs.length) {
    const lo = Math.min(...xs), hi = Math.max(...xs);
    curves.push({ x: xs, y: ys, color: "transparent", width: 0 }); // the range
    if (f) curves.push({ x: [lo, hi], y: [f.a + f.b * lo, f.a + f.b * hi], color: "--quiet", width: 1.2 });
  }
  if (p.here) pts.push({ x: p.here.step_pA / 1000, y: yOf(p.here.step_pA, p.here.peak_mV), color: "--bad", title: p.here.label });
  return (
    <div aria-label="Peak against current">
      <p className="sub">Peak of the first evoked AP of each positive step against the step, nA · red: {p.here ? "the AP shown" : "the AP shown (not evoked: not plotted)"}</p>
      {p.points.length < 2 ? <p className="sub">Fewer than two positive steps with an evoked AP: no line.</p> : (
        <XYPanel label="peak against current" xUnit="nA" yUnit="mV" height={200} curves={curves} points={pts} />
      )}
      <p className="sub" aria-label="Peak slope">
        {f ? <>slope <strong>{f.b.toFixed(1)} mV/nA</strong>{corr ? " (corrected peaks)" : " (raw peaks)"}{raw && corr ? `; raw ${raw.b.toFixed(1)} mV/nA` : ""}{p.rs !== null ? `; Rs ${p.rs.toFixed(1)} MΩ (= mV/nA)` : ""} · {f.n} sweeps</> : "no slope"}{" "}
        <label><input type="checkbox" checked={p.corrected} disabled={p.rs === null} onChange={(e) => p.onCorrected(e.currentTarget.checked)} /> peaks − I·Rs</label>
      </p>
    </div>
  );
}

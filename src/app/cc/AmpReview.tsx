// The amplifier's stored settings (bridge balance, capacitance compensation, bias current), for a person to review on
// import: in the record view and beside Rs in the AP inspector. core/ampSettings.ts reads them; nothing corrects them.

import type { CcCell } from "../../core/ccSweeps.ts";
import { ampOf, storedBridgeMOhm } from "../../core/ampSettings.ts";

export function AmpReview(p: { cell: CcCell; reviewed: boolean; onReviewed: (v: boolean) => void; rsMeasured?: number | null; compact?: boolean }) {
  const s = ampOf(p.cell);
  const b = storedBridgeMOhm(s);
  const box = (
    <label className="num" title="kept in this browser for this file (by its SHA-256), and written into each copied row">
      <input type="checkbox" aria-label="amplifier settings reviewed" checked={p.reviewed} onChange={(e) => p.onReviewed(e.currentTarget.checked)} /> reviewed
    </label>
  );
  return (
    <div className={p.compact ? "bar" : "todo"} aria-label="Amplifier settings" style={{ borderLeft: `3px solid var(${p.reviewed ? "--ok" : "--flag"})`, paddingLeft: 6, display: "block" }}>
      <strong>Amplifier settings stored in the file</strong> <span className="sub">(for your review; as stored, never corrected)</span>{" "}{box}
      {!s ? (
        <div className="sub">{/\.dat$/i.test(p.cell.manifest.source.file)
          ? "Not read yet: a PatchMaster bundle keeps them in its amplifier tree (.amp), which cerebro does not read yet."
          : "Not read: this record came from an export (.cc.json), which does not carry them. Open the .nwb to see them."}</div>
      ) : (
        <ul style={{ margin: "2px 0 0 0", paddingLeft: 18 }}>
          {s.lines.map((l) => <li key={l} className={/cannot be|looks like/.test(l) ? "flag" : undefined}>{l}</li>)}
          {b && (
            <li>
              stored bridge balance {b.value.toFixed(2)} MΩ ({b.basis})
              {p.rsMeasured != null ? <> · the edge jump measured here, what the balance left: {p.rsMeasured.toFixed(1)} MΩ</> : null}
            </li>
          )}
        </ul>
      )}
    </div>
  );
}

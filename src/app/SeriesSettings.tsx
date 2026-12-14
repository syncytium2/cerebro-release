// The settings a series was detected with, what review did to its list, the detections run on it, and a
// person's word that the settings are right for it. All of it goes into the spike file as the series' record
// (ADR 2026-11-16, per-series settings and review record), so the settings can be looked at again later.

import type { DetectParams } from "../core/detect.ts";
import { paramValue } from "../core/settings.ts";
import type { SeriesReview } from "../core/review.ts";
import type { SpikeFileDetectionRun, SpikeFileSeriesRecord } from "../core/spikeFile.ts";
import { Fold } from "./Fold.tsx";

export type SettingsCheck = NonNullable<SpikeFileSeriesRecord["settingsChecked"]>;

const changes = (overrides: Partial<Record<keyof DetectParams, number>>, labels: Record<keyof DetectParams, [string, string]>) =>
  Object.entries(overrides).map(([k, v]) => `${labels[k as keyof DetectParams]?.[0].toLowerCase() ?? k} ${v}`).join(", ");

export function SeriesSettings(p: {
  series: number;
  result: { params: DetectParams; presetName: string; overrides: Partial<Record<keyof DetectParams, number>>; events: readonly unknown[]; mergedFrom?: { name: string; events: number }[] };
  review: SeriesReview;
  check: SettingsCheck | null;
  runs: readonly SpikeFileDetectionRun[];
  reviewer: string;
  /** The settings typed now are not the ones this series was detected with. */
  typedDiffer: boolean;
  /** Its settings against its slice's, in words; null when there is nothing to compare. */
  basis?: string | null;
  labels: Record<keyof DetectParams, [string, string]>;
  columns: { title: string; keys: (keyof DetectParams)[] }[];
  onCheck: (check: SettingsCheck | null) => void;
}) {
  const r = p.result;
  const how = changes(r.overrides, p.labels);
  const summary = p.check ? `checked${p.check.by ? ` by ${p.check.by}` : ""}` : "not checked";
  return (
    <Fold title={`Series ${p.series}: its settings`} summary={summary} startOpen={false}>
      <div className="series-settings" data-series-settings={p.series}>
        {r.mergedFrom ? (
          <p>
            Series {p.series} is a list merged from {r.mergedFrom.length} run{r.mergedFrom.length === 1 ? "" : "s"} ({r.mergedFrom.map((m) => `${m.name}: ${m.events}`).join("; ")}): no one set
            of settings made it.
          </p>
        ) : (
          <>
            <p>
              Detected with <strong>{r.presetName}</strong>{how ? <>, changed: <strong>{how}</strong></> : ", unchanged"}.
            </p>
            <table className="settings-used">
              <tbody>
                {p.columns.flatMap((col) => col.keys).map((k) => (
                  <tr key={k} className={k in r.overrides ? "changed" : undefined}>
                    <td>{p.labels[k][0]}</td>
                    <td>{paramValue(r.params, k)}</td>
                    <td className="sub">{p.labels[k][1]}{k in r.overrides ? ", changed" : ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
        {p.basis && <p data-basis-text>{p.basis}</p>}
        <p className="sub">
          {r.events.length} detected, {p.review.rejected.length} turned down, {p.review.added.length} added by hand.
        </p>
        {p.typedDiffer && <p className="flag">The settings typed above are not the ones this series was detected with. Detect it again to use them.</p>}
        {p.runs.length > 0 && (
          <>
            <p className="sub">Detections run on this series, oldest first; the last made the list:</p>
            <ol className="detection-runs">
              {p.runs.map((run, i) => {
                const c = changes(run.overrides, p.labels);
                return <li key={i}>{run.at.slice(0, 16).replace("T", " ")} UTC: {run.preset}{c ? ` (${c})` : ""}, {run.events} events</li>;
              })}
            </ol>
          </>
        )}
        <p>
          <label>
            <input type="checkbox" checked={!!p.check} aria-label={`Settings checked for series ${p.series}`}
              onChange={(e) => p.onCheck(e.target.checked ? { by: p.reviewer.trim() || null, at: new Date().toISOString(), note: p.check?.note ?? null } : null)} />{" "}
            These settings are right for series {p.series}
          </label>
          {p.check && <span className="sub"> {p.check.by ? `${p.check.by}, ` : ""}{p.check.at.slice(0, 16).replace("T", " ")} UTC</span>}
        </p>
        <p>
          <input type="text" style={{ width: "100%" }} aria-label={`Settings note for series ${p.series}`} disabled={!p.check}
            placeholder={p.check ? "why these settings, or what to look at again (optional)" : "check the settings first to add a note"}
            value={p.check?.note ?? ""} onChange={(e) => p.check && p.onCheck({ ...p.check, note: e.target.value || null })} />
        </p>
        <p className="sub">Saved with the series in the spike file. Detecting the series again takes the check back.</p>
      </div>
    </Fold>
  );
}

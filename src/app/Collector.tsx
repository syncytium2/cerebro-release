// The Collector page: choose recordings, choose the label, and settle the two
// things only a person can: which series belong to which cell, and which
// series is t = 0. Nothing is detected here. The logic is in core/collect.ts;
// this file draws it.

import { useEffect, useMemo, useRef, useState } from "react";
import { blobSource } from "../core/bytes.ts";
import { gapsBefore, hms, labelsOf, planBlockers, planFile, unitsOf, withZero, type CellPlan, type RecordingUnit } from "../core/collect.ts";
import { acquisitionClock, openHeka, type HekaFile } from "../core/heka.ts";
import type { SpikeFile } from "../core/spikeFile.ts";
import { noteSeries, pairingsOf, usePairing } from "./pairingTable.ts";
import { CellNote, noteKey, type Notes } from "./CellNote.tsx";
import { SIMULATED_LP_NOTE, simulatedLpFiles } from "./simulatedData.ts";

export const GAP_FLAG_DEFAULT_S = 600;

export interface LoadedFile {
  stem: string;
  fileName: string;
  version: string;
  bytes?: number;
  units: RecordingUnit[];
  /** The open file, for reading traces later. Absent in tests that only draw the page. */
  heka?: HekaFile;
}

/** What a person has decided about one file. */
export interface FileChoices {
  /** Series numbers left out. */
  excluded: number[];
  /** Series numbers that start a new cell. */
  splitBefore: number[];
  /** Series numbers after a long gap that are the same cell. */
  keepTogether: number[];
  /** t = 0, by the first series of the cell it applies to. */
  zero: Record<number, number>;
}

/** In place of a label: take series whatever their label, for a cell recorded under several. */
export const EVERY_LABEL = "\u0000every label";
const hasLabel = (u: RecordingUnit, label: string) => label === EVERY_LABEL || u.series.label === label;

export const NO_CHOICES: FileChoices = { excluded: [], splitBefore: [], keepTogether: [], zero: {} };

/** The cells of one file under the current choices, with t = 0 applied where confirmed. */
export function resolve(file: LoadedFile, label: string, choices: FileChoices, gapFlag_s: number) {
  const chosen = file.units.filter((u) => hasLabel(u, label) && !choices.excluded.includes(u.series.index));
  const plan = planFile(file.stem, chosen, { gapFlag_s, splitBefore: choices.splitBefore, keepTogether: choices.keepTogether });
  const dropped: RecordingUnit[] = [];
  const cells: CellPlan[] = plan.cells.map((c) => {
    const key = c.units[0].series.index;
    const z = choices.zero[key];
    if (z === undefined || !c.units.some((u) => u.series.index === z)) return c;
    const r = withZero(c, z);
    dropped.push(...r.dropped);
    return r.cell;
  });
  return { plan: { ...plan, cells }, firstSeriesOfCell: plan.cells.map((c) => c.units[0].series.index), dropped };
}

/**
 * The label and the choices that make the cell a saved spike file holds: the
 * same series, the same t = 0. A string says why it cannot be done.
 */
export function choicesFromSaved(file: LoadedFile, saved: Pick<SpikeFile, "cell" | "series" | "excluded">, gapFlag_s: number): { label: string; choices: FileChoices } | string {
  // The cell is laid out alone. Where the recording holds other cells too, their series are simply not chosen
  // here; the cell keeps the name it was saved under (the caller gives it), since alone it would take the recording's.
  if (saved.series.length === 0) return "the saved file does not say which series it joined";
  const waves = saved.series.map((s) => s.wave);
  const mine = waves.map((w) => file.units.find((u) => u.wave === w));
  const missing = waves.filter((_, i) => !mine[i]);
  if (missing.length) return `the recording has no series ${missing.join(", ")}`;
  const labels = [...new Set(mine.map((u) => u!.series.label))];
  const label = labels.length === 1 ? labels[0] : EVERY_LABEL;
  const zero = mine[0]!;
  const abandoned = new Set((saved.excluded ?? []).filter((x) => x.reason.startsWith("before t = 0")).map((x) => x.wave));
  const offered = file.units.filter((u) => hasLabel(u, label));
  const excluded = offered.filter((u) => !waves.includes(u.wave) && !(u.start < zero.start && abandoned.has(u.wave))).map((u) => u.series.index);
  const chosen = offered.filter((u) => !excluded.includes(u.series.index));
  const choices: FileChoices = {
    excluded, splitBefore: [], keepTogether: chosen.map((u) => u.series.index),
    zero: { [chosen[0].series.index]: zero.series.index },
  };
  const cells = resolve(file, label, choices, gapFlag_s).plan.cells;
  if (cells.length !== 1 || cells[0].units.map((u) => u.wave).join() !== waves.join()) {
    return `the series of the recording do not come out as the cell the file holds (${saved.cell}: ${waves.length} series)`;
  }
  return { label, choices };
}

const clock = (t: number) => acquisitionClock(t).replace("T", " ").slice(0, 19);
const kHz = (dx: number) => `${+(1 / dx / 1000).toPrecision(3)} kHz`;

// ---------------------------------------------------------------------------

function Timeline({ file, label, cellOf }: { file: LoadedFile; label: string; cellOf: Map<string, number> }) {
  const units = file.units;
  if (units.length === 0) return null;
  const t0 = units[0].start;
  const end = Math.max(...units.map((u) => u.start + u.duration));
  const span = Math.max(end - t0, 1);
  const W = 1000;
  const x = (t: number) => ((t - t0) / span) * W;
  return (
    <svg className="timeline" viewBox={`0 0 ${W} 46`} preserveAspectRatio="none" role="img"
      aria-label={`Series of ${file.stem} on a time axis, ${hms(span)} from first start to last end`}>
      <line x1={0} y1={30} x2={W} y2={30} className="axis" />
      {units.map((u) => {
        const cell = cellOf.get(u.wave);
        const cls = !hasLabel(u, label) ? "bar other" : cell === undefined ? "bar out" : `bar cell${cell % 4}`;
        return (
          <rect key={u.wave} x={x(u.start)} y={12} width={Math.max((u.duration / span) * W, 2)} height={18} className={cls}>
            <title>{`series ${u.series.index} "${u.series.label}", ${clock(u.start)}, ${hms(u.duration)}`}</title>
          </rect>
        );
      })}
    </svg>
  );
}

export function FileCard(props: {
  file: LoadedFile;
  label: string;
  choices: FileChoices;
  gapFlag_s: number;
  onChange: (c: FileChoices) => void;
  notes?: Notes;
  onNote?: (key: string, text: string) => void;
}) {
  const { file, label, choices, gapFlag_s, onChange } = props;
  // A start table (names and start times) is paired with this recording's series by the wall clocks once it is open.
  const pairing = usePairing();
  useEffect(() => {
    const first = new Map<number, string>();
    for (const u of file.units) if (!first.has(u.series.index)) first.set(u.series.index, acquisitionClock(u.start));
    noteSeries(file.stem, [...first].map(([series, clock]) => ({ series, clock })));
  }, [file]);
  const paired = pairingsOf(pairing, file.stem);
  const { plan, firstSeriesOfCell, dropped } = resolve(file, label, choices, gapFlag_s);
  const cellOf = new Map<string, number>();
  plan.cells.forEach((c, i) => c.units.forEach((u) => cellOf.set(u.wave, i)));
  const withLabel = file.units.filter((u) => hasLabel(u, label));
  const chosen = withLabel.filter((u) => !choices.excluded.includes(u.series.index));
  const gaps = new Map(chosen.map((u, i) => [u.wave, gapsBefore(chosen)[i]]));
  const toggle = (list: number[], n: number) => (list.includes(n) ? list.filter((x) => x !== n) : [...list, n]);
  const blockers = planBlockers(plan);
  const pairedSeries = paired.map((r) => r.triggeredSeries);
  /** Where t = 0 is proposed for a cell not yet confirmed: the series a paired recording started with, else its first. */
  const proposedOf = (c: CellPlan) => c.units.find((u) => pairedSeries.includes(u.series.index)) ?? c.units[c.zero];

  if (withLabel.length === 0) {
    return (
      <section className="card muted">
        <h3>{file.fileName}</h3>
        <p>No series labelled “{label}”. Its labels: {labelsOf(file.units).map((l) => `“${l.label}”`).join(", ")}.</p>
      </section>
    );
  }

  return (
    <section className="card">
      <h3>
        {file.fileName} <span className="sub">PatchMaster {file.version}</span>
      </h3>
      <Timeline file={file} label={label} cellOf={cellOf} />
      <table>
        <thead>
          <tr>
            <th>Use</th><th>Series</th><th>Start (acquisition computer)</th><th>Length</th><th>Rate</th><th>Gap before</th><th>Cell</th><th>t = 0</th>
          </tr>
        </thead>
        <tbody>
          {withLabel.map((u) => {
            const n = u.series.index;
            const used = !choices.excluded.includes(n);
            const ci = cellOf.get(u.wave);
            const cell = ci === undefined ? undefined : plan.cells[ci];
            const gap = gaps.get(u.wave) ?? null;
            const long = gap !== null && gap > gapFlag_s;
            const undecided = plan.undecidedSplits.includes(n);
            const isSplit = choices.splitBefore.includes(n);
            const isDropped = dropped.includes(u);
            const key = ci === undefined ? undefined : firstSeriesOfCell[ci];
            const isZero = cell !== undefined && cell.units[cell.zero] === u;
            const proposed = cell && !cell.zeroConfirmed ? proposedOf(cell) : undefined;
            // a series recorded before the one the imaging started with: a run that looks abandoned
            const dead = !!proposed && cell!.units.indexOf(u) < cell!.units.indexOf(proposed);
            return (
              <tr key={u.wave} className={!used || isDropped ? "out" : undefined}>
                <td>
                  <input type="checkbox" checked={used} aria-label={`Use series ${n}`}
                    onChange={() => onChange({ ...choices, excluded: toggle(choices.excluded, n) })} />
                </td>
                <td>{n}</td>
                <td>{clock(u.start)}</td>
                <td>{hms(u.duration)}</td>
                <td>{kHz(u.trace.xInterval)}</td>
                <td className={long ? "flag" : undefined}>
                  {gap === null ? "" : hms(gap)}
                  {used && long && (
                    <span className="ask">
                      {undecided ? " A second cell? " : isSplit ? " New cell. " : " Same cell. "}
                      <button type="button" className={isSplit ? "on" : undefined}
                        onClick={() => onChange({ ...choices, splitBefore: [...choices.splitBefore.filter((x) => x !== n), n], keepTogether: choices.keepTogether.filter((x) => x !== n) })}>
                        New cell
                      </button>
                      <button type="button" className={!undecided && !isSplit ? "on" : undefined}
                        onClick={() => onChange({ ...choices, keepTogether: [...choices.keepTogether.filter((x) => x !== n), n], splitBefore: choices.splitBefore.filter((x) => x !== n) })}>
                        Same cell
                      </button>
                    </span>
                  )}
                </td>
                <td>{isDropped ? "before t = 0" : dead ? <span className="flag">appears dead: before the imaging started</span> : cell?.name ?? ""}</td>
                <td>
                  {used && key !== undefined && (
                    <label>
                      <input type="radio" name={`zero-${file.stem}-${key}`} checked={isZero && cell!.zeroConfirmed}
                        onChange={() => onChange({ ...choices, zero: { ...choices.zero, [key]: n } })} />
                      {isZero && cell!.zeroConfirmed ? " t = 0" : proposed === u ? " proposed" : ""}
                    </label>
                  )}
                  {/* what the wall clocks say: the imaging recording that started with this series */}
                  {paired.filter((r) => r.triggeredSeries === n).map((r) => (
                    <span key={r.slice} className="ready" style={{ marginTop: 0 }}> ← {pairing.starts.length ? "" : "imaging "}{r.slice} started with this series</span>
                  ))}
                  {used && isDropped && (
                    <label>
                      <input type="radio" name={`zero-${file.stem}-dropped`} checked={false}
                        onChange={() => {
                          const owner = Object.entries(choices.zero).find(([, z]) => plan.cells.some((c) => c.units[0].series.index === z));
                          const k = owner ? Number(owner[0]) : n;
                          onChange({ ...choices, zero: { ...choices.zero, [k]: n } });
                        }} />
                    </label>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {(pairing.unpaired[file.stem] ?? []).map((u) => (
        <p key={u.name} className="flag" data-unpaired={u.name}>{u.name} is in the pairing table for this recording but is not paired: {u.why}.</p>
      ))}
      {blockers.length > 0 ? (
        <ul className="todo">{blockers.map((b) => <li key={b}>{pairing.table ? b : b.replace(" (the one triggered with the imaging)", "")}</li>)}</ul>
      ) : (
        <p className="ready">
          Ready: {plan.cells.map((c) => `${c.name} (${c.units.length} series, t = 0 at series ${c.units[0].series.index}, ${clock(c.units[0].start)})`).join("; ")}.
        </p>
      )}
      {props.notes && props.onNote && plan.cells.map((c) => <CellNote key={noteKey(c)} cell={c} notes={props.notes!} onNote={props.onNote!} />)}
    </section>
  );
}

// ---------------------------------------------------------------------------

export function Collector(props: {
  onDetect: (cells: CellPlan[], files: Map<string, HekaFile>) => void;
  /** Recordings opened from the cell list; a new `id` loads them in place of what was there. */
  open?: { files: File[]; id: number; resume?: { file: SpikeFile; name: string } };
  /** A new number empties the page: the cell that was here is finished and the next has not been chosen. */
  clear?: number;
  /** The notes on the cells, kept by the page above so the join and save page shows the same ones. */
  notes?: Notes;
  onNote?: (key: string, text: string) => void;
  /** Whether the simulated cell is what is open (the switch), and whether a person pressed the switch to say so. */
  onSimulated?: (on: boolean, byHand: boolean) => void;
}) {
  const [files, setFiles] = useState<LoadedFile[]>([]);
  const pairing = usePairing();
  const [problems, setProblems] = useState<string[]>([]);
  const [label, setLabel] = useState<string | null>(null);
  const [choices, setChoices] = useState<Record<string, FileChoices>>({});
  const [gapFlag_s, setGapFlag] = useState(GAP_FLAG_DEFAULT_S);
  const [busy, setBusy] = useState(false);

  const picker = useRef<HTMLInputElement>(null);
  /** The recordings shown came from the cell list, not from the file dialog. */
  const [fromList, setFromList] = useState(false);
  // the switch for a person with no data to hand: a simulated cell in place of a recording (simulatedData.ts)
  const [simulated, setSimulated] = useState(false);
  const useSimulated = (on: boolean) => {
    setFromList(false);
    setSimulated(on);
    props.onSimulated?.(on, true);
    if (!on) {
      setFiles([]); setProblems([]); setChoices({}); setLabel(null);
      return;
    }
    setBusy(true);
    // after the page has said it is working: the recording is made here, and takes a moment
    setTimeout(() => void load(simulatedLpFiles()), 30);
  };
  useEffect(() => {
    if (props.open) {
      setFromList(true);
      setSimulated(false);
      props.onSimulated?.(false, false);
      void load(props.open.files, props.open.resume);
    }
    // only when another cell is opened
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.open?.id]);

  useEffect(() => {
    if (!props.clear) return;
    setSimulated(false);
    props.onSimulated?.(false, false);
    setFiles([]);
    setProblems([]);
    setChoices({});
    setLabel(null);
  }, [props.clear]);

  async function load(list: FileList | File[] | null, resume?: { file: SpikeFile; name: string }) {
    if (!list) return;
    setBusy(true);
    const loaded: LoadedFile[] = [];
    const bad: string[] = [];
    for (const f of Array.from(list).filter((x) => /\.dat$/i.test(x.name)).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))) {
      const stem = f.name.replace(/\.dat$/i, "");
      try {
        const heka = await openHeka(blobSource(f));
        if (heka.groups.length > 1) throw new Error(`it has ${heka.groups.length} PatchMaster groups, and only files with one are supported so far`);
        loaded.push({ stem, fileName: f.name, version: heka.version, units: unitsOf(heka, stem), heka, bytes: f.size });
      } catch (e) {
        bad.push(`${f.name} could not be read: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    setFiles(loaded);
    setChoices({});
    const all = labelsOf(loaded.flatMap((f) => f.units));
    setLabel(all.length === 1 ? all[0].label : null);
    // going on from a saved file: its series and its t = 0, and straight to detection
    if (resume && loaded.length === 1) {
      const as = choicesFromSaved(loaded[0], resume.file, gapFlag_s);
      if (typeof as === "string") bad.push(`The review saved in ${resume.name} cannot be put back: ${as}. The recording is open as a new cell.`);
      else {
        setLabel(as.label);
        setChoices({ [loaded[0].stem]: as.choices });
        setProblems(bad);
        setBusy(false);
        go(loaded, as.label, { [loaded[0].stem]: as.choices }, { name: resume.file.cell, leftOut: new Set((resume.file.excluded ?? []).map((x) => x.wave)) });
        return;
      }
    }
    setProblems(bad);
    setBusy(false);
  }

  const labels = useMemo(() => labelsOf(files.flatMap((f) => f.units)), [files]);
  const remaining = label === null ? [] : files.flatMap((f) => planBlockers(resolve(f, label, choices[f.stem] ?? NO_CHOICES, gapFlag_s).plan));

  /** The cells as settled above (or as given), handed to detection. */
  function go(
    fromFiles: LoadedFile[] = files, withLabel: string | null = label, withChoices: Record<string, FileChoices> = choices,
    /** A cell taken up from its saved file: the name it was saved under, and the series its file recorded as left out (others are another cell's). */
    asSaved?: { name: string; leftOut: Set<string> },
  ) {
    const label = withLabel;
    const files = fromFiles;
    if (label === null) return;
    const cells = files.flatMap((f) => {
      const r = resolve(f, label, withChoices[f.stem] ?? NO_CHOICES, gapFlag_s);
      const inACell = new Set(r.plan.cells.flatMap((c) => c.units.map((u) => u.wave)));
      const out = r.plan.cells.map((c) => ({
        ...c, ...(asSaved ? { name: asSaved.name } : {}), leftOut: [] as NonNullable<CellPlan["leftOut"]>,
        source: { file: f.fileName, bytes: f.bytes ?? null, version: f.version },
      }));
      // a series left out goes on the record of the cell that follows it, or the last cell
      for (const u of f.units) {
        if (!hasLabel(u, label) || inACell.has(u.wave)) continue;
        if (asSaved && !asSaved.leftOut.has(u.wave)) continue;
        const owner = out.find((c) => c.units[0].start > u.start) ?? out[out.length - 1];
        owner?.leftOut.push({
          series: u.series.index, wave: u.wave, label: u.series.label,
          reason: r.dropped.includes(u) ? "before t = 0 (an earlier run that was abandoned)" : "left out on the Collector page",
        });
      }
      return out;
    });
    const open = new Map<string, HekaFile>();
    for (const f of files) if (f.heka) open.set(f.stem, f.heka);
    props.onDetect(cells, open);
  }

  return (
    <div>
      <section className="card">
        <p className="tools">
          <strong>Recording</strong>
          {files.length > 0
            ? <span><strong>{files.map((f) => f.fileName).join(", ")}</strong>: {files.reduce((n, f) => n + f.units.length, 0)} series{fromList ? ", opened from the cell list" : ""}</span>
            : <span className="sub">Open one from the list above, or choose PatchMaster <code>.dat</code> files yourself.</span>}
          {/* the browser's own file control says "No file chosen" whatever was opened from the list, so it is kept out of sight */}
          <input ref={picker} type="file" multiple accept=".dat" style={{ display: "none" }}
            onChange={(e) => { setFromList(false); setSimulated(false); props.onSimulated?.(false, false); void load(e.target.files); }} />
          <button type="button" onClick={() => picker.current?.click()}>{files.length > 0 ? "Choose other files…" : "Choose files…"}</button>
          <button type="button" className={simulated ? "on" : undefined} aria-pressed={simulated} data-simulated={simulated ? "on" : "off"} disabled={busy}
            title="No recording to hand? This makes a simulated loose-patch cell in the page and opens it as a recording, so every step can be tried. Press again to take it away."
            onClick={() => useSimulated(!simulated)}>{simulated ? "Simulated data: on" : "Use simulated data"}</button>
          {simulated && <span className="flag" data-simulated-note><strong>Simulated data.</strong> <span className="sub">{SIMULATED_LP_NOTE}</span></span>}
          {busy && <span>{simulated ? "Making the simulated cell…" : "Reading…"}</span>}
          {files.length > 0 && (
            <>
              <span className="sep" />
              <span className="sub" title="The series label PatchMaster recorded. Pick the one for this analysis.">label:</span>
              <span className="chips">
                {labels.map((l) => (
                  <button type="button" key={l.label} className={l.label === label ? "on" : undefined} onClick={() => setLabel(l.label)}>
                    {l.label} <span className="sub">×{l.count}</span>
                  </button>
                ))}
                {labels.length > 1 && (
                  <button type="button" className={label === EVERY_LABEL ? "on" : undefined} onClick={() => setLabel(EVERY_LABEL)}
                    title="Every series is offered, whatever its label. Untick the ones that are not part of the cell.">
                    Every label <span className="sub">×{labels.reduce((n, l) => n + l.count, 0)}</span>
                  </button>
                )}
              </span>
            </>
          )}
          {label !== null && (
            <>
              <span className="sep" />
              <label title="A file is one cell unless you say otherwise. A gap longer than this is flagged as a possible second cell.">
                flag gaps over <input type="number" min={1} value={gapFlag_s / 60} onChange={(e) => setGapFlag(Math.max(1, Number(e.target.value)) * 60)} aria-label="Minutes" /> min
              </label>
              <span className="sep" />
              <button type="button" className="go" disabled={remaining.length > 0} onClick={() => go()}>Go to detection ▶</button>
              {remaining.length > 0
                ? <span className="flag">{remaining.length} thing{remaining.length === 1 ? "" : "s"} below still need{remaining.length === 1 ? "s" : ""} your answer.</span>
                : <span className="ready">Everything is settled.</span>}
            </>
          )}
        </p>
        {problems.map((p) => <p key={p} className="flag">{p}</p>)}
        {label !== null && (
          <p className="sub">{pairing.table
            ? "For each cell, confirm the series that was triggered with the imaging: it sets t = 0, and series before it are left out."
            : "For each cell, tick the series that belong to it and confirm which one is t = 0: series before it are left out."}</p>
        )}
      </section>
      {label !== null && files.map((f) => (
        <FileCard key={f.stem} file={f} label={label} choices={choices[f.stem] ?? NO_CHOICES} gapFlag_s={gapFlag_s}
          onChange={(c) => setChoices((all) => ({ ...all, [f.stem]: c }))} notes={props.notes} onNote={props.onNote} />
      ))}
    </div>
  );
}

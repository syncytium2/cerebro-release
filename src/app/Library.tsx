// The start of the app: the data folder as a list of cells. Choose the folder
// once; after that a cell is opened by name, with its recording and its stored
// runs found for it. Files can still be chosen by hand on the Collector below.

import { useEffect, useMemo, useState } from "react";
import { buildLibrary, duplicateRecordings, pairingFile, parsePriority, priorityFile, runsFilesFor, savedSince, type LibraryCell, type PriorityList } from "../core/library.ts";
import { seriesSettings } from "../core/reload.ts";
import { parseRunsFile, type StoredRun } from "../core/runs.ts";
import type { SpikeFile } from "../core/spikeFile.ts";
import { Fold } from "./Fold.tsx";
import { BUILT_IN_PRIORITY } from "./priorityList.ts";
import { choosePairing, setFolderPairing, usePairing } from "./pairingTable.ts";
import { slicesOf } from "../core/pairing.ts";
import { allowAccess, canUseDataFolder, chooseFolder, hasAccess, listFolder, readRecordingSummary, readText, rememberedFolder, rowsWord, type DataFolder, type DirHandle } from "./dataFolder.ts";
import { recordingLine, seriesLine, type RecordingSummary } from "../core/recordingSummary.ts";
import { fileProblem } from "../core/fileProblem.ts";

export interface OpenedCell {
  files: File[];
  runs: StoredRun[];
  /** What to tell the person about the runs that came with it. */
  runsNote: string | null;
  /** The cell's saved spike file, when the person asked to go on from it; its file name with it. */
  resume?: { file: SpikeFile; name: string };
}

interface SpikeInfo {
  n: number;
  reviewed: boolean | null;
  /** How the file can be taken up again (resumeKind); null when it cannot. */
  resume: "detect" | "list" | null;
  /** The recording its series came from, by name without .dat: not the cell's own name when a recording holds several cells. */
  stem: string | null;
  /** The series numbers it holds. */
  series: number[];
  /** A person's note on the cell, when the file has one. */
  note: string | null;
  /** How many series have their settings checked, of how many; null when the file keeps no per-series record (before 2026-11-16). */
  settingsChecked: { checked: number; of: number } | null;
  /** When the file was written, UTC, from its provenance. */
  created: string | null;
}

/**
 * Which cells were saved from a recording that is not their own name (a recording that holds two cells is saved as
 * 20260917as1 and 20260917as3): recording name → those cells.
 */
export function cellsSavedFrom(library: readonly LibraryCell[], info: Readonly<Record<string, Pick<SpikeInfo, "stem">>>): Map<string, string[]> {
  const m = new Map<string, string[]>();
  for (const c of library) {
    const stem = info[c.cell]?.stem;
    if (!c.recording && stem && stem !== c.cell) m.set(stem, [...(m.get(stem) ?? []), c.cell]);
  }
  for (const cells of m.values()) cells.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  return m;
}

/**
 * What Open does when there is saved work it will not show, said before it is pressed. null: nothing is saved, Open
 * is the ordinary start.
 */
export function openWarning(stem: string, own: { revision: number; reviewed: boolean | null } | null, savedAs: readonly string[]): string | null {
  if (savedAs.length) {
    return `${stem} was saved as ${savedAs.length === 1 ? "the cell" : "cells"} ${savedAs.join(" and ")}. Open detects every series from the start and shows none of ${savedAs.length === 1 ? "its" : "their"} review; saving it as one cell would write ${stem}.r${(own?.revision ?? 0) + 1}, a second file holding the same series. To go on with a cell's review, use Continue review on that cell's row.`;
  }
  if (own) {
    return `${stem} already has a saved review (r${own.revision}${own.reviewed === true ? ", reviewed" : ""}). Open detects every series from the start and shows none of it; saving afterwards writes r${own.revision + 1} beside it. To go on with the saved review, use Continue review.`;
  }
  return null;
}

/**
 * Whether a saved file can be taken up again, and how. "detect": the app saved it with the settings of every
 * series, so the review is rebuilt by detecting again. "list": the file says which series it joined but not
 * every series' settings (times from an Igor experiment, or a list merged from several runs), so its events
 * are put back as they are. null: the file does not say which series it joined.
 */
export function resumeKind(f: Pick<SpikeFile, "source" | "series" | "detection">): "detect" | "list" | null {
  if (!Array.isArray(f.series) || f.series.length === 0) return null;
  return f.source?.kind === "patchmaster" && f.series.every((_, i) => seriesSettings(f, i) !== null) ? "detect" : "list";
}

const stemOf = (path: string) => path.slice(path.lastIndexOf("/") + 1).replace(/\.dat$/i, "");

export function cellRowText(c: LibraryCell): { recording: string; canOpen: boolean } {
  if (c.recording) return { recording: c.recording, canOpen: true };
  if (c.sameDayRecordings.length) return { recording: `none of its own; that day: ${c.sameDayRecordings.map(stemOf).join(", ")}`, canOpen: false };
  return { recording: "none in this folder", canOpen: false };
}

/** The cell's slices as the cell list shows them, from the pairing table in use (none: nothing is shown). */
export function SliceCell(props: { cell: string }) {
  const pairing = usePairing();
  const PAIRING_TABLE = pairing.table;
  const { rows } = slicesOf(pairing.sliceRows, props.cell);
  if (rows.length === 0) return null;
  return (
    <>
      {rows.map((r, i) => {
        // the series is named when it tells a recording's slices apart, or when the imaging did not start with series 1
        const series = r.triggeredSeries !== null && (rows.length > 1 || r.triggeredSeries !== 1) ? ` (series ${r.triggeredSeries})` : "";
        const said = r.triggeredSeries === null ? `${r.slice}: ${r.stem}.dat` : `${r.slice} began with series ${r.triggeredSeries} of ${r.stem}.dat`;
        const title = r.settled
          ? `${said}, settled by the wall clocks (${PAIRING_TABLE}).${r.note ? ` ${r.note}.` : ""}`
          : `${said} by the wall clocks, but the pairing is not settled: ${r.note || "the table gives no reason"} (${PAIRING_TABLE}). A spike file saved now will not name this slice.`;
        return (
          <span key={r.slice} data-slice={r.slice} title={title}>
            {i > 0 && ", "}{r.slice}{series}
            {!r.settled && <span className="flag"> not settled</span>}
          </span>
        );
      })}
    </>
  );
}

/** What a recording holds, under its name: a line, and each series when opened. */
function Holds(props: { summary: RecordingSummary | { problem: string } | undefined }) {
  const r = props.summary;
  if (!r) return null;
  if ("problem" in r) return <div className="flag" data-holds-problem>{r.problem}</div>;
  return (
    <details className="holds" data-holds>
      <summary title="Read from the recording's header: each series' label, sweeps, length, sampling rate and the mode PatchMaster stored">{recordingLine(r)}</summary>
      <ul>{r.series.map((s) => <li key={`${s.group}-${s.series}`}>{seriesLine(s, r.groups)}</li>)}</ul>
    </details>
  );
}

export function Library(props: {
  folder: DataFolder | null;
  onFolder: (f: DataFolder | null) => void;
  onOpen: (cell: OpenedCell) => void;
  /** A new number opens the list again with no cell marked as open: the last one is finished. */
  unfold?: number;
  /** Cells whose spike file was saved in this visit. */
  saved?: readonly string[];
  /** A new number opens the cell after the one opened last, in the list as it is filtered now. */
  next?: number;
  /** The cell that would open next and how, or null when there is none: for the next-cell button. */
  onNextCell?: (next: { cell: string; how: "continue" | "open" } | null) => void;
}) {
  const { folder } = props;
  const [remembered, setRemembered] = useState<DirHandle | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  /** Show only the cells marked as priority. */
  const [priorityOnly, setPriorityOnly] = useState(false);
  /** Leave out the cells that are done, so what is left to review is the list. */
  const [hideDone, setHideDone] = useState(false);
  const [spikeInfo, setSpikeInfo] = useState<Record<string, SpikeInfo>>({});
  /** The recording opened last, so the list can say so: what it loads appears below the list. */
  const [openedPath, setOpenedPath] = useState<string | null>(null);
  /** The cell (row) opened last, for the next-cell button: kept when the list is unfolded for the next cell. */
  const [openedCell, setOpenedCell] = useState<string | null>(null);
  const usable = canUseDataFolder();
  /** The list folds to one line once a cell is open; its title line opens it again for the next cell. */
  const [listOpen, setListOpen] = useState(true);
  useEffect(() => {
    if (!props.unfold) return;
    setListOpen(true);
    setOpenedPath(null);
  }, [props.unfold]);

  async function open(dir: DirHandle) {
    setProblem(null);
    setBusy(`Listing ${dir.name}…`);
    try {
      props.onFolder(await listFolder(dir));
    } catch (e) {
      setProblem(`Could not list ${dir.name}: ${e instanceof Error ? e.message : String(e)}`);
    }
    setBusy(null);
  }

  // a folder remembered from an earlier visit: use it if the browser still allows, else offer one click
  useEffect(() => {
    if (!usable || folder) return;
    let cancelled = false;
    void rememberedFolder().then(async (dir) => {
      if (!dir || cancelled) return;
      if (await hasAccess(dir)) void open(dir);
      else setRemembered(dir);
    });
    return () => {
      cancelled = true;
    };
    // once, when the page opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const library = useMemo(() => (folder ? buildLibrary([...folder.files.keys()], folder.dirs) : []), [folder]);
  /** What the person should know about the folder as it was read: its layout, where saves go, names found twice. */
  const folderNote = useMemo(() => {
    if (!folder || folder.layout === "lab") return null;
    const dups = duplicateRecordings([...folder.files.keys()], folder.dirs);
    const n = library.filter((c) => c.recording).length;
    return {
      found: n
        ? `A folder of recordings: ${n} recording${n === 1 ? "" : "s"} (.dat) found in ${folder.name} and its folders. What cerebro saves goes into ${folder.name}/cerebro; no recording is written to.`
        : `No .dat files in ${folder.name} or its folders. Choose the folder that holds your PatchMaster recordings.`,
      dups: dups.size
        ? `${dups.size} recording${dups.size === 1 ? " is" : "s are"} found under one name in more than one place; the first of each is listed: ${[...dups].slice(0, 5).map(([stem, ps]) => `${stem} (${ps.join(", ")})`).join("; ")}${dups.size > 5 ? `; and ${dups.size - 5} more` : ""}.`
        : null,
    };
  }, [folder, library]);
  /** The priority list: the data folder's newest, else the one built into the app; and where it came from. */
  const [priorityList, setPriorityList] = useState<{ list: PriorityList; source: string; problem: string | null }>({ list: BUILT_IN_PRIORITY, source: "built into the app", problem: null });
  useEffect(() => {
    if (!folder) return;
    const found = priorityFile([...folder.files.keys()], folder.dirs);
    if (!found) {
      setPriorityList({ list: BUILT_IN_PRIORITY, source: "built into the app", problem: null });
      return;
    }
    let cancelled = false;
    void readText(folder, found.path)
      .then((text) => !cancelled && setPriorityList({ list: parsePriority(text), source: `${folder.name}/${found.path}`, problem: null }))
      .catch((e: unknown) => !cancelled && setPriorityList({ list: BUILT_IN_PRIORITY, source: "built into the app", problem: `${found.path} could not be read (${e instanceof Error ? e.message : String(e)}), so the list built into the app is used.` }));
    return () => {
      cancelled = true;
    };
  }, [folder]);
  const isPriority = (name: string) => priorityList.list.names.has(name);

  // The pairing table: optional. The data folder's tables/pairing.r<N>.tsv when there is one; a person can also
  // choose a table by hand for this visit, with or without a folder.
  const pairing = usePairing();
  const [pairingProblem, setPairingProblem] = useState<string | null>(null);
  useEffect(() => {
    const found = folder ? pairingFile([...folder.files.keys()], folder.dirs) : null;
    if (!folder || !found) {
      setFolderPairing(null);
      return;
    }
    let cancelled = false;
    void readText(folder, found.path)
      .then((text) => !cancelled && setFolderPairing({ text, table: found.path.slice(found.path.lastIndexOf("/") + 1) }))
      .catch((e: unknown) => !cancelled && setFolderPairing({ problem: `${found.path} could not be read (${e instanceof Error ? e.message : String(e)})` }));
    return () => {
      cancelled = true;
    };
  }, [folder]);
  const chooseTable = async (file: File | undefined) => {
    if (!file) return;
    try {
      choosePairing({ text: await file.text(), table: file.name });
      setPairingProblem(null);
    } catch (e) {
      setPairingProblem(`${file.name} is not in use: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  // what each cell's current spike file says; read after the list is up
  useEffect(() => {
    if (!folder) return;
    let cancelled = false;
    void (async () => {
      const info: Record<string, SpikeInfo> = {};
      for (const c of library) {
        if (!c.spikes) continue;
        try {
          const f = JSON.parse(await readText(folder, c.spikes.path)) as SpikeFile;
          info[c.cell] = { n: f.n, reviewed: f.review?.reviewed ?? null, resume: resumeKind(f), stem: /^(.+?)g\d+s\d+sw\d+t\d+$/.exec(f.series?.[0]?.wave ?? "")?.[1] ?? null, series: (f.series ?? []).map((s) => s.series), note: typeof f.note === "string" ? f.note : null,
            settingsChecked: f.series?.length && f.series.every((s) => s.record) ? { checked: f.series.filter((s) => s.record!.settingsChecked).length, of: f.series.length } : null,
            created: typeof f.provenance?.created === "string" ? f.provenance.created : null };
        } catch {
          // the row simply shows the revision
        }
        if (cancelled) return;
      }
      setSpikeInfo(info);
    })();
    return () => {
      cancelled = true;
    };
  }, [folder, library]);

  // what each recording holds, from its header (as Igor's collector lists a file): read after the list is up, a few
  // kilobytes a file; 128 recordings of the lab's folder take under a second
  const [held, setHeld] = useState<{ of: number; read: Record<string, RecordingSummary | { problem: string }> }>({ of: 0, read: {} });
  useEffect(() => {
    if (!folder) return;
    let cancelled = false;
    const paths = [...folder.files.keys()].filter((p) => /\.dat$/i.test(p));
    setHeld({ of: paths.length, read: {} });
    void (async () => {
      const read: Record<string, RecordingSummary | { problem: string }> = {};
      let shown = performance.now();
      for (const p of paths) {
        try {
          read[p] = await readRecordingSummary(folder, p);
        } catch (e) {
          read[p] = { problem: fileProblem(p.slice(p.lastIndexOf("/") + 1), e) };
        }
        if (cancelled) return;
        // show what is read every half second, not once a file
        if (performance.now() - shown > 500) {
          shown = performance.now();
          setHeld({ of: paths.length, read: { ...read } });
        }
      }
      setHeld({ of: paths.length, read });
    })();
    return () => {
      cancelled = true;
    };
  }, [folder]);
  const heldRead = Object.keys(held.read).length;
  const heldProblems = Object.values(held.read).filter((r) => "problem" in r).length;

  async function openCell(path: string, resumeFrom?: string, cell?: string) {
    if (!folder) return;
    if (cell) setOpenedCell(cell);
    setProblem(null);
    setOpenedPath(null);
    setBusy(`Opening ${stemOf(path)}…`);
    try {
      const handle = folder.files.get(path);
      if (!handle) throw new Error(`${path} is no longer in the folder`);
      const file = await handle.getFile();
      const runs: StoredRun[] = [];
      const bad: string[] = [];
      const runsPaths = runsFilesFor(stemOf(path), library);
      for (const p of runsPaths) {
        try {
          runs.push(...parseRunsFile(await readText(folder, p)).runs);
        } catch (e) {
          bad.push(`${p}: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
      const note = runsPaths.length === 0 ? `No stored runs in ${folder.name}/${folder.dirs.runs} for this day's cells: none of them was analysed in Igor.`
        : `${runs.length} stored run${runs.length === 1 ? "" : "s"} loaded from ${folder.name}/${folder.dirs.runs} for this day's cells.${bad.length ? ` Not read: ${bad.join("; ")}.` : ""}`;
      const resume = resumeFrom ? { file: JSON.parse(await readText(folder, resumeFrom)) as SpikeFile, name: resumeFrom.slice(resumeFrom.lastIndexOf("/") + 1) } : undefined;
      props.onOpen({ files: [file], runs, runsNote: note, resume });
      setOpenedPath(path);
      setListOpen(false);
    } catch (e) {
      setProblem(fileProblem(path, e));
    }
    setBusy(null);
  }

  const savedAs = useMemo(() => cellsSavedFrom(library, spikeInfo), [library, spikeInfo]);
  const priorityRow = (c: LibraryCell) => isPriority(c.cell) || (!!spikeInfo[c.cell]?.stem && isPriority(spikeInfo[c.cell].stem!));
  // done: its own file says reviewed, or it was saved as cells and every one of them says so
  const isDone = (c: LibraryCell) =>
    spikeInfo[c.cell]?.reviewed === true || (!c.spikes && (savedAs.get(c.cell)?.every((x) => spikeInfo[x]?.reviewed === true) ?? false));
  const find = filter.trim().toLowerCase();
  const matches = (c: LibraryCell) => c.cell.toLowerCase().includes(find) || slicesOf(pairing.sliceRows, c.cell).rows.some((r) => r.slice.toLowerCase().includes(find));
  const shown = library.filter((c) => matches(c) &&(!priorityOnly || priorityRow(c)) && (!hideDone || !isDone(c)));
  /** How a row is taken up: its saved review put back, or its own recording opened; null when it needs a choice. */
  const takeUp = (c: LibraryCell): { cell: string; how: "continue" | "open"; path: string; resume?: string } | null => {
    const s = spikeInfo[c.cell];
    const from = c.recording ?? (s?.stem ? c.sameDayRecordings.find((p) => stemOf(p) === s.stem) ?? null : null);
    if (from && c.spikes && s?.resume) return { cell: c.cell, how: "continue", path: from, resume: c.spikes.path };
    // a recording saved as cells is taken up through those cells' own rows
    if (c.recording && !c.spikes && !savedAs.has(c.cell)) return { cell: c.cell, how: "open", path: c.recording };
    return null;
  };
  // the next row after the cell opened last, in the list's order, among the rows shown now
  const nextUp = (() => {
    const at = openedCell === null ? -1 : library.findIndex((c) => c.cell === openedCell);
    const shownSet = new Set(shown.map((c) => c.cell));
    for (const c of library.slice(at + 1)) {
      if (!shownSet.has(c.cell)) continue;
      const t = takeUp(c);
      if (t) return t;
    }
    return null;
  })();
  const nextKey = nextUp ? `${nextUp.cell} ${nextUp.how}` : "";
  useEffect(() => {
    props.onNextCell?.(nextUp ? { cell: nextUp.cell, how: nextUp.how } : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nextKey]);
  useEffect(() => {
    if (!props.next || !nextUp) return;
    void openCell(nextUp.path, nextUp.resume, nextUp.cell);
    // only when asked
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.next]);
  // cells to review: a recording saved as cells is counted through those cells, not once more itself
  const priority = library.filter((c) => priorityRow(c) && !(!c.spikes && savedAs.has(c.cell)));
  const priorityReviewed = priority.filter((c) => spikeInfo[c.cell]?.reviewed === true).length;
  // the reminder: cells saved since the tables were made are what the tables do not know yet
  const made = priorityList.list.made;
  const since = useMemo(() => savedSince(made, Object.fromEntries(Object.entries(spikeInfo).map(([c, i]) => [c, i.created]))), [made, spikeInfo]);
  const madeSays = made ? new Date(made).toLocaleString([], { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) : null;

  const rows = rowsWord(folder);

  return (
    <Fold title={rows.many} open={listOpen} onOpen={setListOpen}
      summary={folder ? `${folder.name}: ${library.length} ${library.length === 1 ? rows.one : rows.many.toLowerCase()}, ${library.filter((c) => c.spikes).length} with a spike file${openedPath ? `. Open: ${stemOf(openedPath)}` : ""}` : undefined}
      tools={!listOpen ? <button type="button" onClick={() => setListOpen(true)}>Choose another {rows.one}</button> : undefined}>
      {!usable && <p className="sub">This browser cannot keep a data folder (Chrome or Edge can). Choose recordings by hand below.</p>}
      {usable && !folder && (
        <p>
          {remembered ? (
            <>
              <button type="button" className="on" style={{ marginLeft: 0 }} onClick={() => void allowAccess(remembered).then((ok) => (ok ? open(remembered) : setProblem("Access was not allowed.")))}>
                Open {remembered.name}
              </button>
              <button type="button" onClick={() => void chooseFolder().then(open).catch(() => {})}>Choose another folder…</button>
              <span className="sub"> The folder used last time. The browser asks once per session before it will read it.</span>
            </>
          ) : (
            <>
              <button type="button" className="on" style={{ marginLeft: 0 }} onClick={() => void chooseFolder().then(open).catch(() => {})}>Choose the data folder…</button>
              <span className="sub"> Any folder of PatchMaster <code>.dat</code> files, found at any depth (what cerebro saves goes into a <code>cerebro</code> folder beside them), or the lab's folder that holds lp, spikes and runs. Chosen once; after that recordings are opened by name.</span>
            </>
          )}
        </p>
      )}
      <p className="sub" data-pairing={pairing.source}>
        {pairing.table
          ? <>Pairing: {pairing.table} ({pairing.source}), {pairing.starts.length ? `${pairing.starts.length} start time${pairing.starts.length === 1 ? "" : "s"}, each paired with the series that started with it when its recording is opened` : `${pairing.rows.length} settled pairing${pairing.rows.length === 1 ? "" : "s"}`}.</>
          : <>Pairing (optional): none. To time events from another recording's start, choose a table of names and start times (columns name, start, and optionally recording).</>}
        {" "}<label className="num">{pairing.table ? "Choose another table…" : "Choose a pairing table…"} <input type="file" accept=".tsv,.csv,.txt" aria-label="Pairing table" onChange={(e) => { void chooseTable(e.currentTarget.files?.[0]); e.currentTarget.value = ""; }} /></label>
        {pairing.source === "chosen by hand" && <button type="button" onClick={() => { choosePairing(null); setPairingProblem(null); }}>Stop using it</button>}
        {(pairingProblem ?? pairing.problem) && <span className="flag"> {pairingProblem ?? pairing.problem}</span>}
      </p>
      {busy && <p>{busy}</p>}
      {problem && <p className="flag">{problem}</p>}
      {folderNote && <p className={folderNote.found.startsWith("No ") ? "flag" : "sub"} data-folder-layout="recordings">{folderNote.found}</p>}
      {folderNote?.dups && <p className="sub" data-folder-dups>{folderNote.dups}</p>}
      {folder && (
        <>
          <p className="tools">
            <label>Find <input type="text" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Find a cell" placeholder={folder.layout === "lab" ? "cell or slice, e.g. 202601" : "part of a name"} /></label>
            <span className="sub">{library.filter((c) => c.recording).length} with a recording, {library.filter((c) => c.runs).length} with stored runs</span>
            {held.of > 0 && <span className={heldProblems ? "flag" : "sub"} data-holds-read={`${heldRead}/${held.of}`}>
              {heldRead < held.of ? `; reading what each recording holds, ${heldRead} of ${held.of}` : heldProblems ? `; ${heldProblems} recording${heldProblems === 1 ? "" : "s"} could not be read (see the Recording column)` : ""}
            </span>}
            <button type="button" className={priorityOnly ? "on" : undefined} aria-pressed={priorityOnly} onClick={() => setPriorityOnly(!priorityOnly)}>Priority only</button>
            <span className="sub">{priority.length} priority cells, {priorityReviewed} of them reviewed</span>
            <button type="button" className={hideDone ? "on" : undefined} aria-pressed={hideDone} onClick={() => setHideDone(!hideDone)}
              title="Leave out every cell whose saved file says it was reviewed, and every recording all of whose cells were">Hide done</button>
            <button type="button" onClick={() => void open(folder.dir)}>List again</button>
            <button type="button" onClick={() => void chooseFolder().then(open).catch(() => {})}>Another folder…</button>
          </p>
          {(priorityList.list.names.size > 0 || pairing.table !== "") && <p className={`tables-reminder${since.length || !made ? " due" : ""}`} data-tables-reminder={since.length ? "due" : made ? "current" : "undated"}>
            {made ? <>Pairing tables and priority list made {madeSays} ({priorityList.source}).</> : <>The priority list {priorityList.source} does not say when it was made.</>}
            {since.length > 0 ? (
              <> <strong>{since.length} cell{since.length === 1 ? "" : "s"} saved since</strong>
                <span className="sub"> ({since.slice(0, 8).join(", ")}{since.length > 8 ? `, and ${since.length - 8} more` : ""})</span>.
                {" "}Update the tables with Claude, as a step of its own: ask for “update the pairing tables” (docs/pairing/README.md).</>
            ) : made ? <span className="sub"> No cell saved since.</span> : <> Update the tables with Claude to put a dated list in the data folder: ask for “update the pairing tables”.</>}
            {priorityList.problem && <span className="flag"> {priorityList.problem}</span>}
          </p>}
          <div className="library">
            <table>
              <thead><tr><th>{folder.layout === "lab" ? "Cell" : "Name"}</th><th title={`The imaging recording paired with the cell, from ${pairing.table || "no pairing table"}`}>Slice</th><th></th><th>Stored runs</th><th>Spike file</th><th>Recording</th></tr></thead>
              <tbody>
                {shown.map((c) => {
                  const row = cellRowText(c);
                  const s = spikeInfo[c.cell];
                  // the recording to take the cell up from: its own, or the one of that day its series came from
                  const from = c.recording ?? (s?.stem ? c.sameDayRecordings.find((p) => stemOf(p) === s.stem) ?? null : null);
                  const cellsOf = savedAs.get(c.cell) ?? [];
                  const ownWarning = c.recording ? openWarning(c.cell, c.spikes ? { revision: c.spikes.revision, reviewed: s?.reviewed ?? null } : null, cellsOf) : null;
                  // a cell kept in another recording opens that recording; the others of the day only when it is not known which
                  const others = c.recording ? [] : from ? [from] : c.sameDayRecordings;
                  const done = isDone(c);
                  return (
                    <tr key={c.cell} className={c.recording !== null && c.recording === openedPath ? "current" : c.recording || from ? undefined : "out"}>
                      <td>
                        {c.cell}
                        {priorityRow(c) && <span className={done ? "priority dim" : "priority"} title={done ? "A priority cell, reviewed" : "A priority cell"}> ★ priority</span>}
                        {done && <span className="done" title={cellsOf.length ? `Every cell saved from this recording (${cellsOf.join(", ")}) is reviewed` : "Its saved file says every series was reviewed"}> ✓ done</span>}
                      </td>
                      <td className="wrap"><SliceCell cell={c.cell} /></td>
                      <td>
                        {c.recording && (
                          <button type="button" className={ownWarning ? "danger" : undefined} style={{ marginLeft: 0, marginRight: 6 }} aria-label={`Open ${c.cell}`}
                            title={ownWarning ?? `Detect ${c.cell} from the start. Nothing is saved for it yet.`}
                            onClick={() => void openCell(c.recording!, undefined, c.cell)}>Open</button>
                        )}
                        {others.map((p) => {
                          const st = stemOf(p);
                          const w = openWarning(st, null, savedAs.get(st) ?? []);
                          return (
                            <button type="button" key={p} className={w ? "danger" : undefined} style={{ marginLeft: 0, marginRight: 6 }} aria-label={`Open ${st} for ${c.cell}`}
                              title={w ?? `Detect ${st} from the start.`} onClick={() => void openCell(p, undefined, c.cell)}>Open {st}</button>
                          );
                        })}
                        {from && c.spikes && s?.resume && (
                          <button type="button" className={s.reviewed === false ? "go" : undefined} aria-label={`Continue review of ${c.cell}`}
                            title={s.resume === "detect"
                              ? `Open the recording with the review saved in r${c.spikes.revision} put back: the series are detected again with the saved settings, and the events turned down and added are restored. Saving writes the next revision.`
                              : `Open the recording with the events saved in r${c.spikes.revision} put back as they are, for review. The file does not name the settings of every series, so nothing is detected and events deleted earlier are not shown. Saving writes the next revision.`}
                            onClick={() => void openCell(from, c.spikes!.path, c.cell)}>Continue review</button>
                        )}
                      </td>
                      <td>{c.runs ? "yes" : ""}</td>
                      <td>
                        {c.spikes ? `r${c.spikes.revision}` : ""}
                        {s ? `, ${s.n} events, ${s.reviewed === true ? "reviewed" : s.reviewed === false ? "not reviewed" : "review not recorded"}` : ""}
                        {props.saved?.includes(c.cell) && <strong className="ready"> saved just now</strong>}
                        {s?.settingsChecked && <span className="sub" data-settings-checked>; settings checked {s.settingsChecked.checked} of {s.settingsChecked.of} series</span>}
                        {s?.note && <span className="sub" title={s.note}>; note: {s.note.length > 60 ? s.note.slice(0, 57) + "…" : s.note}</span>}
                        {cellsOf.length > 0 && <span>{c.spikes ? "; also " : ""}saved as {cellsOf.map((x) => `${x} (${spikeInfo[x]?.reviewed === true ? "reviewed" : "not reviewed"})`).join(", ")}</span>}
                      </td>
                      <td className="sub wrap">
                        {!c.recording && from ? `${from}${s?.series.length ? `, series ${s.series.join(", ")}` : ""}` : row.recording}
                        <Holds summary={held.read[c.recording ?? from ?? ""]} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Fold>
  );
}

// The data folder as a list of cells. A person should not have to browse for
// files: the data folder holds the recordings, the stored runs and the spike
// files under fixed names, and this finds what belongs to each cell.
//
// Two layouts (ADR 37ed, part 1). The lab's, a folder with an lp/ folder in it:
//
//   lp/**/<stem>.dat                      PatchMaster recordings, any depth
//   runs/<cell>.runs.json                 stored detection runs of a cell (runs.ts)
//   spikes/<cell>.r<N>.spikes.json        spike files; the highest N is current
//   presets/<name>.json                   settings saved from the app
//   tables/                               the priority list and pairing table
//
// Any other folder is a folder of recordings: its .dat files at any depth, and
// what cerebro writes in a cerebro/ folder beside them (cerebro/runs,
// cerebro/spikes, cerebro/presets, cerebro/tables), so no recording's folder
// is written into.
//
// Only names are read here. No file access: the caller lists the folder.

export interface LibraryDirs {
  /** Where recordings are: a folder, or "" for anywhere outside the folder cerebro writes into. */
  readonly recordings: string;
  readonly runs: string;
  readonly spikes: string;
  readonly presets: string;
  /** The priority list, written by scripts/pairing-tables.ts when a person updates the tables with Claude; the app only reads it. */
  readonly tables: string;
}

/** The lab's layout. */
export const LIBRARY_DIRS = { recordings: "lp", runs: "runs", spikes: "spikes", presets: "presets", tables: "tables" } as const;

/** The folder cerebro writes into in a folder of recordings. */
export const CEREBRO_DIR = "cerebro";

/** A folder of recordings: .dat files anywhere, what cerebro writes under cerebro/. */
export const PLAIN_DIRS: LibraryDirs = {
  recordings: "", runs: `${CEREBRO_DIR}/runs`, spikes: `${CEREBRO_DIR}/spikes`, presets: `${CEREBRO_DIR}/presets`, tables: `${CEREBRO_DIR}/tables`,
};

/** Whether a path is under one of a layout's folders; recordings "" is anywhere but cerebro/. */
const under = (p: string, dir: string) => (dir === "" ? !p.startsWith(CEREBRO_DIR + "/") : p.startsWith(dir + "/"));

export interface LibraryCell {
  cell: string;
  /** Path of the cell's own recording under the data folder; null when it has none. */
  recording: string | null;
  /**
   * Recordings of the same day, when the cell has none of its own: a second
   * cell is often a later series of the first cell's file.
   */
  sameDayRecordings: string[];
  /** Path of the cell's runs file, or null. */
  runs: string | null;
  /** The current spike file: its path and revision; null when the cell has none. */
  spikes: { path: string; revision: number } | null;
}

const base = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const day = (cell: string) => /^\d{8}/.exec(cell)?.[0] ?? null;

/** Every cell the folder knows of, newest first. `paths` are relative to the data folder, with `/`. */
export function buildLibrary(paths: readonly string[], dirs: LibraryDirs = LIBRARY_DIRS): LibraryCell[] {
  const recordings = new Map<string, string>();
  const runs = new Map<string, string>();
  const spikes = new Map<string, { path: string; revision: number }>();
  for (const p of paths) {
    const name = base(p);
    let m: RegExpExecArray | null;
    if (under(p, dirs.recordings) && (m = /^(.+)\.dat$/i.exec(name))) {
      // two files of one name: the first listed is kept, as scripts/dat-series.ts does
      if (!recordings.has(m[1])) recordings.set(m[1], p);
    } else if (under(p, dirs.runs) && (m = /^(.+)\.runs\.json$/.exec(name))) {
      runs.set(m[1], p);
    } else if (under(p, dirs.spikes) && (m = /^(.+)\.r(\d+)\.spikes\.json$/.exec(name))) {
      const revision = Number(m[2]);
      if (!(spikes.get(m[1])?.revision! >= revision)) spikes.set(m[1], { path: p, revision });
    }
  }
  const cells = new Set([...recordings.keys(), ...runs.keys(), ...spikes.keys()]);
  return [...cells]
    // newest first; a name that does not start with a date (s345_20220714b) goes after every one that does
    .sort((a, b) => Number(!day(a)) - Number(!day(b)) || b.localeCompare(a, undefined, { numeric: true }))
    .map((cell) => {
      const d = day(cell);
      return {
        cell,
        recording: recordings.get(cell) ?? null,
        sameDayRecordings: recordings.has(cell) || !d ? [] : [...recordings].filter(([stem]) => stem.startsWith(d)).map(([, p]) => p).sort(),
        runs: runs.get(cell) ?? null,
        spikes: spikes.get(cell) ?? null,
      };
    });
}

/**
 * Recordings found under one name in more than one place: name → every path, the one listed first. Only the first is
 * listed as the cell's (buildLibrary); a folder of recordings copied about (the same file in three subfolders) says so.
 */
export function duplicateRecordings(paths: readonly string[], dirs: LibraryDirs = LIBRARY_DIRS): Map<string, string[]> {
  const all = new Map<string, string[]>();
  for (const p of paths) {
    const m = under(p, dirs.recordings) ? /^(.+)\.dat$/i.exec(base(p)) : null;
    if (m) all.set(m[1], [...(all.get(m[1]) ?? []), p]);
  }
  return new Map([...all].filter(([, ps]) => ps.length > 1));
}

/**
 * The runs files worth loading with a recording: every cell of the same day.
 * A stored run names its series by wave, so runs of another cell do no harm,
 * and a second cell's runs are often series of this recording.
 */
export function runsFilesFor(recordingStem: string, library: readonly LibraryCell[]): string[] {
  const d = day(recordingStem);
  return library.filter((c) => c.runs && (c.cell === recordingStem || (d && c.cell.startsWith(d)))).map((c) => c.runs!);
}

/** The settings files in the folder: name shown, and path. */
export function presetFiles(paths: readonly string[], dirs: LibraryDirs = LIBRARY_DIRS): { name: string; path: string }[] {
  return paths
    .filter((p) => under(p, dirs.presets) && !p.slice(dirs.presets.length + 1).includes("/") && /\.json$/i.test(p) && !START_FILE.test(base(p)))
    .map((p) => ({ name: base(p).replace(/\.json$/i, ""), path: p }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * The settings detection starts from are named by presets/start.r<N>.json; the highest N is current. Setting new ones
 * writes the next N, so no file is replaced and the history of the choice stays in the folder.
 */
const START_FILE = /^start\.r(\d+)\.json$/;

export interface StartChoice {
  format: "cerebro-start-settings";
  /** The preset: a shipped file name ("lp3.ibt"), or a settings file in the folder ("presets/lp3-tuned.json"). */
  preset: string;
  /** What the list shows. */
  name: string;
  by: string | null;
  /** UTC, ISO 8601. */
  at: string;
  version: { version: string | null; versionDate: string | null; born: string | null; commit: string | null };
}

/** The current start file and the name the next one takes. */
export function startFiles(paths: readonly string[], dirs: LibraryDirs = LIBRARY_DIRS): { current: { path: string; revision: number } | null; next: string } {
  let current: { path: string; revision: number } | null = null;
  for (const p of paths) {
    const m = under(p, dirs.presets) ? START_FILE.exec(base(p)) : null;
    if (m && !(current && current.revision >= Number(m[1]))) current = { path: p, revision: Number(m[1]) };
  }
  return { current, next: `start.r${(current?.revision ?? 0) + 1}.json` };
}

export function parseStartChoice(text: string): StartChoice {
  const f = JSON.parse(text) as Partial<StartChoice>;
  if (f.format !== "cerebro-start-settings" || typeof f.preset !== "string" || f.preset === "") throw new Error("not a start-settings file");
  return f as StartChoice;
}

/**
 * The priority list in the data folder: tables/priority.r<N>.txt, the highest N current (ADR, priority list in the
 * data folder). Each update with Claude writes the next N, so none is replaced.
 */
const PRIORITY_FILE = /^priority\.r(\d+)\.txt$/;

export function priorityFile(paths: readonly string[], dirs: LibraryDirs = LIBRARY_DIRS): { path: string; revision: number } | null {
  let current: { path: string; revision: number } | null = null;
  for (const p of paths) {
    const m = under(p, dirs.tables) ? PRIORITY_FILE.exec(base(p)) : null;
    if (m && !(current && current.revision >= Number(m[1]))) current = { path: p, revision: Number(m[1]) };
  }
  return current;
}

export interface PriorityList {
  /** Cell and recording names, nothing more: the list must not say why a cell is a priority. */
  names: Set<string>;
  /** When the tables it came with were made, UTC; null when the list does not say. */
  made: string | null;
  /** What made them, as its header says; null when it does not say. */
  by: string | null;
}

/** A priority list: one name per line; lines starting with # are its header ("# made <ISO time>", "# by <tool and version>"). */
export function parsePriority(text: string): PriorityList {
  const names = new Set<string>();
  let made: string | null = null;
  let by: string | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith("#")) {
      const m = /^#\s*made\s+(\S+)/.exec(line);
      if (m && !Number.isNaN(Date.parse(m[1]))) made = m[1];
      const b = /^#\s*by\s+(.+)$/.exec(line);
      if (b) by = b[1].trim();
      continue;
    }
    names.add(line);
  }
  return { names, made, by };
}

const PAIRING_FILE = /^pairing\.r(\d+)\.(tsv|csv|txt)$/;

/**
 * The pairing table in the data folder: tables/pairing.r<N>.tsv (or .csv), the highest N current; null when there is
 * none. Pairing is optional (ADR 98fb): a folder without one pairs nothing.
 */
export function pairingFile(paths: readonly string[], dirs: LibraryDirs = LIBRARY_DIRS): { path: string; revision: number } | null {
  let best: { path: string; revision: number } | null = null;
  for (const p of paths) {
    const m = under(p, dirs.tables) ? PAIRING_FILE.exec(base(p)) : null;
    if (m && !(best && best.revision >= Number(m[1]))) best = { path: p, revision: Number(m[1]) };
  }
  return best;
}

/** The cells whose current spike file was saved after the tables were made: what the tables do not know yet. */
export function savedSince(made: string | null, created: Readonly<Record<string, string | null | undefined>>): string[] {
  if (!made) return [];
  const t = Date.parse(made);
  return Object.entries(created).filter(([, c]) => !!c && Date.parse(c) > t).map(([cell]) => cell).sort();
}

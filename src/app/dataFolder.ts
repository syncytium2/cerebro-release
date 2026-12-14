// The lab's data folder, opened once and remembered, so nothing has to be
// browsed for. Chrome and Edge only (the File System Access API). The browser
// keeps the folder between visits but asks the person to allow access again
// each session; that one click is all that is left of the file dialogs.
//
// Reads go anywhere under the folder. Writes go only to runs/, spikes/ and
// presets/ (in a folder of recordings, under cerebro/), and never replace a file.
// The two layouts are in core/library.ts: a folder with lp/ in it is the lab's.

import { blobSource } from "../core/bytes.ts";
import { openHeka } from "../core/heka.ts";
import { CEREBRO_DIR, LIBRARY_DIRS, PLAIN_DIRS, type LibraryDirs } from "../core/library.ts";
import { summarizeRecording, type RecordingSummary } from "../core/recordingSummary.ts";

// The parts of the File System Access API used here; TypeScript's DOM library does not have them all.
export interface FileHandle {
  kind: "file";
  name: string;
  getFile(): Promise<File>;
  createWritable(): Promise<{ write(text: string): Promise<void>; close(): Promise<void> }>;
}
export interface DirHandle {
  kind: "directory";
  name: string;
  values(): AsyncIterable<FileHandle | DirHandle>;
  keys(): AsyncIterable<string>;
  getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<DirHandle>;
  getFileHandle(name: string, options?: { create?: boolean }): Promise<FileHandle>;
  queryPermission?(o: { mode: "read" | "readwrite" }): Promise<"granted" | "denied" | "prompt">;
  requestPermission?(o: { mode: "read" | "readwrite" }): Promise<"granted" | "denied" | "prompt">;
}

export const canUseDataFolder = () => typeof window !== "undefined" && "showDirectoryPicker" in window && typeof indexedDB !== "undefined";

const DB = "cerebro";
const STORE = "handles";
const KEY = "data-folder";

function db(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DB, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE);
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
}

/** The folder chosen on an earlier visit, or null. Access may still need allowing (hasAccess). */
export async function rememberedFolder(): Promise<DirHandle | null> {
  try {
    const d = await db();
    return await new Promise((resolve, reject) => {
      const get = d.transaction(STORE).objectStore(STORE).get(KEY);
      get.onsuccess = () => resolve((get.result as DirHandle | undefined) ?? null);
      get.onerror = () => reject(get.error);
    });
  } catch {
    return null;
  }
}

async function remember(dir: DirHandle): Promise<void> {
  try {
    const d = await db();
    await new Promise<void>((resolve, reject) => {
      const tx = d.transaction(STORE, "readwrite");
      tx.objectStore(STORE).put(dir, KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // the folder still works for this visit
  }
}

/** Ask the person for the data folder (a dialog), and remember it. */
export async function chooseFolder(): Promise<DirHandle> {
  const pick = (window as unknown as { showDirectoryPicker(o: { mode: string; id: string }): Promise<DirHandle> }).showDirectoryPicker;
  const dir = await pick({ mode: "readwrite", id: "cerebro-data" });
  await remember(dir);
  return dir;
}

export async function hasAccess(dir: DirHandle): Promise<boolean> {
  return !dir.queryPermission || (await dir.queryPermission({ mode: "readwrite" })) === "granted";
}

/** Ask the browser to allow access again. Must be called from a click. */
export async function allowAccess(dir: DirHandle): Promise<boolean> {
  return !dir.requestPermission || (await dir.requestPermission({ mode: "readwrite" })) === "granted";
}

export interface DataFolder {
  name: string;
  /** Path under the folder, with `/`, to the file: recordings at any depth (under lp/ in the lab's layout); runs,
   *  spikes, presets and tables. */
  files: Map<string, FileHandle>;
  dir: DirHandle;
  /** "lab": the folder has lp/ in it. "recordings": any other folder; cerebro writes under cerebro/. */
  layout: "lab" | "recordings";
  /** Where each part is, for the layout. */
  dirs: LibraryDirs;
}

/**
 * What the list's rows are called (ADR 37ed, part 5): "Cells" in the lab's folder, which is set out by cell, and
 * "Recordings" in any other folder of recordings; before a folder is chosen, "Recordings" in the public build.
 */
export function rowsWord(folder: Pick<DataFolder, "layout"> | null): { one: string; many: string } {
  const cells = folder ? folder.layout === "lab" : import.meta.env.MODE !== "public";
  return cells ? { one: "cell", many: "Cells" } : { one: "recording", many: "Recordings" };
}

async function walk(dir: DirHandle, prefix: string, keep: (name: string) => boolean, deep: boolean, into: Map<string, FileHandle>, skip: (name: string) => boolean = () => false): Promise<void> {
  for await (const entry of dir.values()) {
    if (entry.kind === "file") {
      if (keep(entry.name)) into.set(prefix + entry.name, entry);
    } else if (deep && !entry.name.startsWith(".") && !skip(entry.name)) {
      await walk(entry, `${prefix}${entry.name}/`, keep, deep, into);
    }
  }
}

/** A folder below `dir` by its path ("cerebro/spikes"), made when `create`; null when it is not there. */
async function subdir(dir: DirHandle, path: string, create = false): Promise<DirHandle | null> {
  let d = dir;
  try {
    for (const part of path.split("/").filter(Boolean)) d = await d.getDirectoryHandle(part, create ? { create: true } : undefined);
    return d;
  } catch (e) {
    if (create) throw new Error(`could not make ${path} in ${dir.name}: ${e instanceof Error ? e.message : String(e)}`);
    return null; // the folder has no such part yet
  }
}

/** One of the parts cerebro writes into (runs, spikes, presets), made if it is not there yet. */
export const partDir = async (folder: DataFolder, part: "runs" | "spikes" | "presets"): Promise<DirHandle> =>
  (await subdir(folder.dir, folder.dirs[part], true))!;

const isDat = (n: string) => /\.dat$/i.test(n);

/** List what the app uses in the folder. Only names are read; no file is opened. */
export async function listFolder(dir: DirHandle): Promise<DataFolder> {
  const files = new Map<string, FileHandle>();
  const lp = await subdir(dir, LIBRARY_DIRS.recordings);
  const layout = lp ? "lab" : "recordings";
  const dirs: LibraryDirs = lp ? LIBRARY_DIRS : PLAIN_DIRS;
  // the recordings: under lp/ in the lab's folder; anywhere else but in the folder cerebro writes into
  if (lp) await walk(lp, `${LIBRARY_DIRS.recordings}/`, isDat, true, files);
  else await walk(dir, "", isDat, true, files, (n) => n === CEREBRO_DIR);
  for (const part of [dirs.runs, dirs.spikes, dirs.presets]) {
    const d = await subdir(dir, part);
    if (d) await walk(d, `${part}/`, (n) => /\.json$/i.test(n), false, files);
  }
  // the priority list, which the app reads and never writes
  const tables = await subdir(dir, dirs.tables);
  if (tables) await walk(tables, `${dirs.tables}/`, (n) => /\.txt$/i.test(n), false, files);
  return { name: dir.name, files, dir, layout, dirs };
}

/** What a recording holds, from its header and tree: a few kilobytes read, no samples. */
export async function readRecordingSummary(folder: DataFolder, path: string): Promise<RecordingSummary> {
  const h = folder.files.get(path);
  if (!h) throw new Error(`${path} is not in ${folder.name}`);
  return summarizeRecording(await openHeka(blobSource(await h.getFile())));
}

export async function readText(folder: DataFolder, path: string): Promise<string> {
  const h = folder.files.get(path);
  if (!h) throw new Error(`${path} is not in the data folder`);
  return (await h.getFile()).text();
}

/**
 * Write a new file into runs/, spikes/ or presets/. Refuses a name that is
 * already there: nothing in the data folder is ever replaced.
 */
export async function writeNew(folder: DataFolder, part: "runs" | "spikes" | "presets", name: string, text: string): Promise<string> {
  if (/[\\/]/.test(name)) throw new Error(`"${name}" is not a plain file name`);
  const dir = await partDir(folder, part);
  for await (const existing of dir.keys()) if (existing.toLowerCase() === name.toLowerCase()) throw new Error(`${folder.dirs[part]}/${name} already exists; nothing is replaced`);
  const handle = await dir.getFileHandle(name, { create: true });
  const w = await handle.createWritable();
  await w.write(text);
  await w.close();
  const path = `${folder.dirs[part]}/${name}`;
  folder.files.set(path, handle);
  return path;
}

/** The names in one part of the folder, for choosing the next revision. */
export async function namesIn(folder: DataFolder, part: "runs" | "spikes" | "presets"): Promise<string[]> {
  try {
    const dir = await subdir(folder.dir, folder.dirs[part]);
    if (!dir) return [];
    const names: string[] = [];
    for await (const n of dir.keys()) names.push(n);
    return names;
  } catch {
    return [];
  }
}

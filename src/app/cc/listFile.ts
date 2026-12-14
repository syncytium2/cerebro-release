// Where the inspector's list of APs is written as it grows, so closing the tab loses nothing (ADR e12c).
//
// Chrome and Edge only (the File System Access API). Either
// - a folder the person opened with "Open folder (saves the list into it)": the list goes to
//   `cerebro-ap-list.csv` in that folder; or
// - a file the person picks once ("Keep the list in a file…").
// The handle is remembered in IndexedDB; the browser asks again, once a session, before writing (one click).
// Before the first write to a file that already holds a list, that list is read and merged in, so a page whose own
// storage was cleared never overwrites rows it does not have.

import type { DirHandle, FileHandle } from "../dataFolder.ts";

export const canKeepFile = () => typeof window !== "undefined" && "showSaveFilePicker" in window && typeof indexedDB !== "undefined";
export const canOpenFolder = () => typeof window !== "undefined" && "showDirectoryPicker" in window;

export const LIST_NAME = "cerebro-ap-list.csv";

/** Folders never read, whatever is chosen: DANDI sets the lab has put off limits. */
const OFF_LIMITS = new Set(["000008", "000020", "001351"]);

type Perm = { queryPermission?(o: { mode: "readwrite" }): Promise<string>; requestPermission?(o: { mode: "readwrite" }): Promise<string> };

const DB = "cerebro-cc";
const STORE = "handles";
const KEY = "ap-list-file";

function db(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DB, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE);
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
}

export interface ListFile {
  handle: FileHandle;
  /** How the page names it: the file's name, and the folder's when it is one. */
  label: string;
}

export async function rememberedListFile(): Promise<ListFile | null> {
  try {
    const d = await db();
    return await new Promise((resolve, reject) => {
      const get = d.transaction(STORE).objectStore(STORE).get(KEY);
      get.onsuccess = () => resolve((get.result as ListFile | undefined) ?? null);
      get.onerror = () => reject(get.error);
    });
  } catch {
    return null;
  }
}

export async function rememberListFile(f: ListFile | null): Promise<void> {
  try {
    const d = await db();
    await new Promise<void>((resolve, reject) => {
      const tx = d.transaction(STORE, "readwrite");
      if (f) tx.objectStore(STORE).put(f, KEY);
      else tx.objectStore(STORE).delete(KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // kept for this visit only
  }
}

/** Ask for a file to keep the list in (a dialog; from a click). */
export async function pickListFile(suggested: string): Promise<ListFile> {
  const pick = (window as unknown as { showSaveFilePicker(o: unknown): Promise<FileHandle> }).showSaveFilePicker;
  const handle = await pick({ suggestedName: suggested, id: "cerebro-ap-list", types: [{ description: "CSV", accept: { "text/csv": [".csv"] } }] });
  return { handle, label: handle.name };
}

export async function canWrite(h: FileHandle): Promise<boolean> {
  const p = h as unknown as Perm;
  return !p.queryPermission || (await p.queryPermission({ mode: "readwrite" })) === "granted";
}

/** Ask the browser to allow writing again. Must be called from a click or key. */
export async function allowWrite(h: FileHandle): Promise<boolean> {
  const p = h as unknown as Perm;
  return !p.requestPermission || (await p.requestPermission({ mode: "readwrite" })) === "granted";
}

export async function readList(h: FileHandle): Promise<string> {
  return (await h.getFile()).text();
}

export async function writeList(h: FileHandle, text: string): Promise<void> {
  const w = await h.createWritable();
  await w.write(text);
  await w.close();
}

/** Ask for a folder of recordings that the page may also write its list into (a dialog; from a click). */
export async function pickFolder(): Promise<DirHandle> {
  const pick = (window as unknown as { showDirectoryPicker(o: { mode: string; id: string }): Promise<DirHandle> }).showDirectoryPicker;
  return pick({ mode: "readwrite", id: "cerebro-cc-data" });
}

/** The recordings in a folder and its subfolders (.dat, .nwb, and .cc.json with .cc.f32). */
export async function folderFiles(dir: DirHandle): Promise<File[]> {
  if (OFF_LIMITS.has(dir.name)) throw new Error(`${dir.name} is off limits; nothing in it is read`);
  const files: File[] = [];
  const walk = async (d: DirHandle) => {
    for await (const e of d.values()) {
      if (e.kind === "file") {
        if (/\.dat$|\.nwb$|\.cc\.json$|\.cc\.f32$/i.test(e.name)) files.push(await e.getFile());
      } else if (!e.name.startsWith(".") && !OFF_LIMITS.has(e.name)) await walk(e);
    }
  };
  await walk(dir);
  return files;
}

/** The folder's list file, made when the first row is written. */
export async function listIn(dir: DirHandle): Promise<ListFile> {
  const handle = await dir.getFileHandle(LIST_NAME, { create: true });
  return { handle, label: `${dir.name}/${LIST_NAME}` };
}

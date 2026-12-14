// The SHA-256 of what the page opened for each record: the .nwb file itself, or for an export (.cc.json and .cc.f32)
// its samples file. An export may not carry its source's SHA-256 (the model cells of scripts/synthetic-cc.ts do not),
// and the AP list keys its rows by file content, never by name (ADR e12c).

import type { CcCell } from "../../core/ccSweeps.ts";

const opened = new WeakMap<CcCell, string>();

export const setOpenedSha = (c: CcCell, sha: string) => void opened.set(c, sha);

/** The source file's SHA-256 if the record carries it, else that of what was opened (else its name; as apList's fileId). */
export const fileIdOf = (c: CcCell): string => c.manifest.source.sha256 || opened.get(c) || `name:${c.manifest.source.file}`;

/** What was opened, when it is not the source file whose SHA-256 the record carries. */
export const openedShaOf = (c: CcCell): string => (c.manifest.source.sha256 ? "" : opened.get(c) ?? "");

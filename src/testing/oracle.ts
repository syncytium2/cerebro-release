// Access to the oracle data: real recordings plus what Igor made of them.
//
// data/oracle/ is gitignored (the recordings are the lab's, and large), so on a
// fresh clone every oracle suite skips. A green run then covers only the
// synthetic tests; say so rather than let it pass for more.
//
// Layout, produced by tools/pxp_extract.py:
//   data/oracle/<cell>.dat               the PatchMaster bundle
//   data/oracle/<cell>/manifest.json     waves + root variables from the .pxp
//   data/oracle/<cell>/<wave>.f32|.f64   raw samples, Igor's own precision

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export const ORACLE_ROOT = join(import.meta.dirname, "..", "..", "data", "oracle");

export interface OracleWave {
  file: string;
  n: number;
  dx: number | null;
  x0: number | null;
  note: string;
}

export interface OracleCell {
  cell: string;
  datPath: string;
  waves: Record<string, OracleWave>;
  variables: Record<string, number | string>;
  /** Samples exactly as Igor stored them (Float32Array or Float64Array). */
  wave(name: string): Float32Array | Float64Array;
}

export function oracleCell(cell: string): OracleCell | null {
  const dir = join(ORACLE_ROOT, cell);
  const manifestPath = join(dir, "manifest.json");
  if (!existsSync(manifestPath)) return null;
  const m = JSON.parse(readFileSync(manifestPath, "utf8"));
  return {
    cell,
    datPath: join(ORACLE_ROOT, `${cell}.dat`),
    waves: m.waves,
    variables: m.variables,
    wave(name) {
      const w = m.waves[name] as OracleWave | undefined;
      if (!w) throw new Error(`oracle ${cell} has no wave ${name}`);
      const buf = readFileSync(join(dir, w.file));
      const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
      return w.file.endsWith(".f64") ? new Float64Array(ab) : new Float32Array(ab);
    },
  };
}

/** Parse Igor's KEY:VALUE; wave note (keys separated by ; or CR). */
export function noteKeys(note: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of note.split(/[;\r\n]/)) {
    const i = part.indexOf(":");
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}

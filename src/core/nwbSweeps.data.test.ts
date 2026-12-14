// The page's NWB reader against tools/nwb_icephys.py: every series, every flag, every note, every sample.
// Reading only; nothing is measured.
//
// For each folder data/cc/<set> made by `tools/nwb_icephys.py ~/data/dandi/<set>/...nwb -o data/cc/<set>`, each
// export is compared with the page's reading of the recording it names, found under ~/data/dandi/<set>. Skips
// without the exports or the recordings. CEREBRO_CC_EXPORTS names another folder of sets.
// DANDI 000008, 000020 and 001351 are never read here (LatchBio task 2; off limits until Tony says).

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { describe, expect, it } from "vitest";
import { cellFromNwb, type H5Node } from "./nwbSweeps.ts";
import type { CcManifest } from "./ccSweeps.ts";

const DANDI = join(homedir(), "data", "dandi");
const EXPORTS = process.env.CEREBRO_CC_EXPORTS ?? join(import.meta.dirname, "..", "..", "data", "cc");
const OFF_LIMITS = new Set(["000008", "000020", "001351"]);

function nwbFiles(dir: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const e of readdirSync(dir, { withFileTypes: true, recursive: true })) {
    if (e.isFile() && e.name.endsWith(".nwb")) out.set(e.name, join(e.parentPath, e.name));
  }
  return out;
}

const sets = existsSync(EXPORTS) && existsSync(DANDI)
  ? readdirSync(EXPORTS).filter((s) => !OFF_LIMITS.has(s) && existsSync(join(DANDI, s)) && readdirSync(join(EXPORTS, s)).some((f) => f.endsWith(".cc.json")))
  : [];

describe.skipIf(!sets.length)("NWB read in the page = NWB read by tools/nwb_icephys.py", async () => {
  const h5wasm = (await import("h5wasm/node")).default;
  await h5wasm.ready;
  for (const set of sets) {
    const recordings = nwbFiles(join(DANDI, set));
    const exports = readdirSync(join(EXPORTS, set)).filter((f) => f.endsWith(".cc.json")).sort();
    describe(set, () => {
      for (const ex of exports) {
        it(ex, () => {
          const py = JSON.parse(readFileSync(join(EXPORTS, set, ex), "utf8")) as CcManifest;
          const path = recordings.get(py.source.file);
          expect(path, `${py.source.file} is not under ${join(DANDI, set)}`).toBeTruthy();
          const f = new h5wasm.File(path!, "r");
          const cell = cellFromNwb(f as unknown as H5Node, py.source.file, py.source.sha256, py.tool);
          f.close();
          const strip = (m: CcManifest) => JSON.parse(JSON.stringify({ ...m, tool: null }));
          expect(strip(cell.manifest)).toEqual(strip(py));
          const pyBin = new Float32Array(readFileSync(join(EXPORTS, set, py.samples.file)).buffer.slice(0));
          const ours = new Float32Array(cell.sweeps.reduce((n, s) => n + (s.response?.length ?? 0) + (s.stimulus?.length ?? 0), 0));
          let o = 0;
          for (const s of cell.sweeps) for (const a of [s.response, s.stimulus]) if (a) (ours.set(a, o), (o += a.length));
          expect(ours.length).toBe(pyBin.length);
          expect(Buffer.from(ours.buffer).equals(Buffer.from(pyBin.buffer))).toBe(true);
        }, 120_000);
      }
    });
  }
});

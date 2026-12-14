// The bridge jump, spike classes and peak against current on real recordings with known answers (DANDI 000292) and on
// the quirky model file (tools/make_quirky_nwb.py, data/fixtures-cc). Skips what is absent.
// DANDI 000008, 000020 and 001351 are never read here (LatchBio task 2; off limits until Tony says).

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { describe, expect, it } from "vitest";
import { cellFromNwb, type H5Node } from "./nwbSweeps.ts";
import { PRESETS, type Reading } from "./apQc.ts";
import { bridgeOfCell, cellSummary, fitLine, peaksVsCurrent } from "./bridge.ts";
import { rheobaseAp } from "./spikeClass.ts";

const D292 = join(homedir(), "data", "dandi", "000292");
const FIX = process.env.CEREBRO_CC_FIXTURES ?? [join(import.meta.dirname, "..", "..", "data", "fixtures-cc"), join(homedir(), "Developer", "cerebro", "data", "fixtures-cc")].find((d) => existsSync(join(d, "quirky.nwb"))) ?? "";
const S = structuredClone(PRESETS["Lab, other cells (2 V/s)"]);

async function open(path: string) {
  const h5wasm = (await import("h5wasm/node")).default;
  await h5wasm.ready;
  const f = new h5wasm.File(path, "r");
  const cell = cellFromNwb(f as unknown as H5Node, path.split("/").pop()!, "x", { name: "t", version: null, versionDate: null, born: null, commit: null, line: "" });
  f.close();
  return cell;
}

// known answers by this definition (Tony's lead, 2026-11-14): the 2018-02-08 cell has a symmetric bridge error of
// about 124–131 MΩ, 18118024 about 16, the 2019 cells 7.6–10.5 (their files store mV and pA under volts and amperes)
const KNOWN: [string, Reading, number, number][] = [
  ["sub-2018-02-08-0001", "file", 115, 140],
  ["sub-18118024", "file", 15, 18],
  ["sub-19o22001", "stored mV, pA", 7.5, 10.5],
  ["sub-19o23001", "stored mV, pA", 7.5, 10.5],
  ["sub-19o23010", "stored mV, pA", 7.5, 10.5],
  ["sub-19o23046", "stored mV, pA", 7.5, 10.5],
];

describe("bridge jump on DANDI 000292", () => {
  for (const [sub, reading, lo, hi] of KNOWN) {
    const path = join(D292, sub, `${sub}_icephys.nwb`);
    it.skipIf(!existsSync(path))(`${sub}: median onset and offset jump between ${lo} and ${hi} MΩ`, async () => {
      const b = bridgeOfCell(cellSummary(await open(path), reading, S));
      expect(b.sweeps.length).toBeGreaterThanOrEqual(5);
      expect(b.medianOnset_MOhm!).toBeGreaterThan(lo);
      expect(b.medianOnset_MOhm!).toBeLessThan(hi);
      expect(b.medianOffset_MOhm!).toBeGreaterThan(lo);
      expect(b.medianOffset_MOhm!).toBeLessThan(hi);
    }, 60_000);
  }
});

describe.skipIf(!FIX)("the quirky model file", () => {
  for (const name of ["quirky", "quirky-equal"]) {
    const path = join(FIX, `${name}.nwb`);
    it.skipIf(!existsSync(path))(`${name}: classes, rheobase, bridge and peak slope as its answers say`, async () => {
      const ans = JSON.parse(readFileSync(join(FIX, `${name}.answers.json`), "utf8"));
      const cell = await open(path);
      const sum = cellSummary(cell, "stored mV, pA", S);
      for (const sw of ans.sweeps as { sweep_number: number; step_pA: number | null; aps: { class: string }[]; note?: string }[]) {
        const i = sum.findIndex((x) => x?.sweepNumber === sw.sweep_number);
        expect(i, `sweep_number ${sw.sweep_number}`).toBeGreaterThanOrEqual(0);
        const x = sum[i]!;
        const noStim = /no stimulus/.test(sw.note ?? "");
        if (noStim) (expect(cell.sweeps[i].stimulus ?? null).toBeNull(), expect(x.step).toBeNull(), expect(x.bridge).toBeNull());
        else if (sw.step_pA === null || sw.step_pA === 0) expect(x.step).toBeNull();
        else expect(x.step_pA!).toBeCloseTo(sw.step_pA, 0);
        // the answers name "before step" for a spontaneous AP; with no step in the stimulus cerebro says "no step"
        expect(x.spikes.classes).toEqual(sw.aps.map((a) => (x.step === null ? "no step" : a.class)));
      }
      const r = rheobaseAp(sum.map((x) => ({ step_pA: x?.step_pA ?? null, classes: x?.spikes.classes ?? [] })))!;
      expect(sum[r.sweep]!.step_pA!).toBeCloseTo(ans.rheobase_pA, 0);
      const b = bridgeOfCell(sum);
      // the membrane charges a little within 0.08–0.2 ms (150 MΩ, 20 ms), so the jump reads about 1 MΩ above Rs
      expect(b.medianOnset_MOhm!).toBeGreaterThan(ans.rs_MOhm);
      expect(b.medianOnset_MOhm!).toBeLessThan(ans.rs_MOhm * 1.1);
      expect(b.medianOffset_MOhm!).toBeCloseTo(b.medianOnset_MOhm!, 1);
      const pts = peaksVsCurrent(sum);
      const f = fitLine(pts.map((p) => p.step_pA / 1000), pts.map((p) => p.peak_mV))!;
      expect(f.b).toBeCloseTo(ans.peak_vs_current_slope_mV_per_nA, 1);
    }, 60_000);
  }
});

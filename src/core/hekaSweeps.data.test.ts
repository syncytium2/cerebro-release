// PatchMaster bundles as the current-clamp page's records (hekaSweeps.ts), on Jenn's GnRH recordings of 2021-22 and
// 2024 (data/oracle/cc-dat, 13 files; hekaStim.data.test.ts checks their commands against the current monitor).
// Skips without them.

import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { analyseCell, PRESETS } from "./apQc.ts";
import { openHeka, readTraceAsIgorWave } from "./heka.ts";
import { readStimTree, stimulationOf, stimulusSamples, sweepStimulus } from "./hekaStim.ts";
import { cellsFromHeka } from "./hekaSweeps.ts";
import { fileSource } from "../node/fileSource.ts";

const CC_DIR = [
  process.env.CEREBRO_CC_DAT ?? "",
  join(import.meta.dirname, "..", "..", "data", "oracle", "cc-dat"),
  join(homedir(), "cerebro", "data", "oracle", "cc-dat"),
  join(homedir(), "Developer", "cerebro", "data", "oracle", "cc-dat"),
].find((d) => d && existsSync(join(d, "20210424b.dat")));

const tool = { name: "test", version: null, versionDate: null, born: null, commit: null, line: "test" };

describe.skipIf(!CC_DIR)("PatchMaster bundles as current-clamp records: Jenn's GnRH recordings", () => {
  it("makes a record of every current-clamp series with a voltage, each sweep's command built, nothing flagged", async () => {
    let records = 0, sweeps = 0, flags = 0, noStim = 0, noneInFile = 0, testPulse = 0;
    for (const name of readdirSync(CC_DIR!).filter((n) => n.endsWith(".dat"))) {
      const src = await fileSource(join(CC_DIR!, name));
      try {
        const f = await openHeka(src);
        const { cells, notes } = await cellsFromHeka(f, await readStimTree(f), name, "sha", tool);
        if (!cells.length) noneInFile++;
        if (notes.some((n) => /CC test pulse/.test(n))) testPulse++;
        records += cells.length;
        for (const c of cells) {
          expect(c.manifest.name.startsWith(`${name.replace(".dat", "")} s`)).toBe(true);
          for (const s of c.sweeps) {
            sweeps++;
            flags += s.meta.flags.length;
            if (!s.stimulus) noStim++;
            expect(s.meta.response!.unit).toBe("volts");
            expect(s.meta.stimulus?.unit).toBe("amperes");
            expect(s.stimulus!.length).toBe(s.response!.length);
          }
        }
      } finally {
        await src.close();
      }
    }
    expect({ records, sweeps, flags, noStim, noneInFile, testPulse }).toEqual({ records: 81, sweeps: 1093, flags: 0, noStim: 0, noneInFile: 1, testPulse: 3 });
  }, 120_000);

  it("holds each sweep's voltage as Igor did and its command as the stimulus tree gives it", async () => {
    const src = await fileSource(join(CC_DIR!, "20210826d.dat"));
    try {
      const f = await openHeka(src);
      const tree = (await readStimTree(f))!;
      const { cells } = await cellsFromHeka(f, tree, "20210826d.dat", "sha", tool);
      const c = cells.find((x) => x.manifest.name === "20210826d s5 0 to 50pA")!;
      const s = f.groups[0].series.find((x) => x.index === 5)!;
      expect(c.sweeps.map((x) => x.meta.response!.name)).toEqual(s.sweeps.map((sw) => `20210826dg1s5sw${sw.index}t1`));
      for (const [i, sw] of s.sweeps.entries()) {
        const tr = sw.traces.find((t) => t.yUnit === "V")!;
        expect(c.sweeps[i].response).toEqual((await readTraceAsIgorWave(f, tr)).y);
        expect(c.sweeps[i].meta.response!.rate).toBe(1 / tr.xInterval);
        const cmd = Float32Array.from(stimulusSamples(sweepStimulus(stimulationOf(tree, sw)!, sw.index), tr.xInterval, tr.dataPoints));
        expect(c.sweeps[i].stimulus).toEqual(cmd);
      }
    } finally {
      await src.close();
    }
  });

  it("gives the page's analysis the protocol's steps: '0 to 50pA' is 5 ... 50 pA above the holding, 0 pA no step", async () => {
    const src = await fileSource(join(CC_DIR!, "20210826d.dat"));
    try {
      const f = await openHeka(src);
      const { cells } = await cellsFromHeka(f, await readStimTree(f), "20210826d.dat", "sha", tool);
      const c = cells.find((x) => x.manifest.name === "20210826d s5 0 to 50pA")!;
      const r = analyseCell(c, PRESETS["Lab, GnRH (1 V/s)"], "file");
      expect(r.protocol).toBe("0 to 50pA");
      expect(r.steps.map((x) => (x.step ? Math.round(x.step.amp * 1e12) : null))).toEqual([null, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50]);
      expect(r.rheobase_pA).toBeCloseTo(15, 6);
      expect(r.ap).not.toBeNull();
    } finally {
      await src.close();
    }
  });
});

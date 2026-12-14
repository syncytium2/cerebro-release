// The stimulus built from the tree against what the amplifier recorded: the OCVM series of 20220729a (voltage clamp,
// 0 mV, +100 mV, a ramp to -200 mV, twice), whose V-mon trace is the membrane potential the command produced.
// Skips without the recording: CEREBRO_OCVM_DAT names it, or it is found in the Dropbox data folder.

import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { openHeka, readTrace } from "./heka.ts";
import { readStimTree, stimulationOf, stimulusSamples, sweepStimulus } from "./hekaStim.ts";
import { fileSource } from "../node/fileSource.ts";

const REL = join("data", "backup pxp", "rudi ocvm", "20220729a.dat");
const DAT = [
  process.env.CEREBRO_OCVM_DAT ?? "",
  join(homedir(), "University of Michigan Dropbox", "Richard DeFazio", REL),
  join(homedir(), "Library", "CloudStorage", "Dropbox-UniversityofMichigan", "Richard DeFazio", REL),
].find((p) => p && existsSync(p));

describe.skipIf(!DAT)("stimulus against the recorded V-mon: 20220729a OCVM", () => {
  it("every sweep of every OCVM series follows its command to within 1.5 mV", async () => {
    const src = await fileSource(DAT!);
    try {
      const f = await openHeka(src);
      const tree = (await readStimTree(f))!;
      let sweeps = 0;
      let worst = 0;
      for (const s of f.groups[0].series.filter((x) => x.label.startsWith("OCVM"))) {
        for (const sw of s.sweeps) {
          const st = stimulationOf(tree, sw)!;
          expect(st.entryName).toBe(s.label);
          const stim = sweepStimulus(st, sw.index);
          expect(stim.refused).toEqual([]);
          const vmon = sw.traces.find((t) => t.label === "V-mon")!;
          const v = await readTrace(f, vmon);
          const w = stimulusSamples(stim, vmon.xInterval, vmon.dataPoints);
          expect(stim.storedDuration / vmon.xInterval).toBeCloseTo(vmon.dataPoints, 6);
          // leave out 5 samples either side of each change, where the clamp is still settling
          const edges = stim.segments.map((g) => Math.round(g.traceStart! / vmon.xInterval));
          for (let i = 0; i < v.length; i++) {
            if (edges.some((e) => Math.abs(i - e) < 5)) continue;
            worst = Math.max(worst, Math.abs(v[i] - w[i]));
          }
          sweeps++;
        }
      }
      expect(sweeps).toBe(50);
      expect(worst).toBeLessThan(1.5e-3);
    } finally {
      await src.close();
    }
  });
});

// Voltage clamp, the lab's Kv studies (Dropbox "defazio PNA data" 2020 and "jenn thresh" 2018, PatchMaster v2x90.1;
// copied to data/oracle/kv-dat on 2026-12-08, content hashes checked). Two checks:
// - the recovery and inactivation protocols (VCK_rec, VCK_inact) lengthen a gap by a log increase from 0 (increment
//   2 ms, factor 2): every trace's length is the template's, 0, 2, 4 ... 512 ms of gap;
// - V-mon follows the command in every voltage-clamp segment to within 1.5 mV, but at the far ends of the steps
//   (-90 to -110 mV, +80 mV), where it stops short, toward the holding: at -110 mV by exactly 7.43 mV in every 2020 cell
//   and by about 2.9 mV in the 2018 cells. A limit reached at the amplifier, not a misread template; counted, not failed.
const KV_DIR = [
  process.env.CEREBRO_KV_DAT ?? "",
  join(import.meta.dirname, "..", "..", "data", "oracle", "kv-dat"),
  join(homedir(), "cerebro", "data", "oracle", "kv-dat"),
  join(homedir(), "Developer", "cerebro", "data", "oracle", "kv-dat"),
].find((d) => d && existsSync(join(d, "2020", "20200312e.dat")));

async function* kvFiles(dir: string): AsyncGenerator<string> {
  const { readdirSync, statSync } = await import("node:fs");
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* kvFiles(p);
    else if (/^\d{8}[a-z]\.dat$/.test(name)) yield p;
  }
}

describe.skipIf(!KV_DIR)("stimulus in voltage clamp: the Kv studies", () => {
  it("lengthens the recovery gap 0, 2, 4 ... 512 ms, as every trace's length says", async () => {
    let sweeps = 0;
    for await (const path of kvFiles(KV_DIR!)) {
      const src = await fileSource(path);
      try {
        const f = await openHeka(src);
        const tree = (await readStimTree(f))!;
        for (const g of f.groups) for (const s of g.series) {
          if (!/^VCK_(rec|inact)/.test(s.label)) continue;
          for (const sw of s.sweeps) {
            const stim = sweepStimulus(stimulationOf(tree, sw)!, sw.index);
            expect(stim.refused).toEqual([]);
            const gap = stim.segments[1].duration;
            expect(+(gap * 1e3).toFixed(9)).toBe(sw.index === 1 ? 0 : 2 * 2 ** (sw.index - 2));
            for (const tr of sw.traces) {
              if (sw.index === s.sweeps.length && tr.dataPoints * tr.xInterval < stim.storedDuration) continue; // stopped
              expect(Math.abs(tr.dataPoints - stim.storedDuration / tr.xInterval)).toBeLessThanOrEqual(1);
            }
            sweeps++;
          }
        }
      } finally {
        await src.close();
      }
    }
    expect(sweeps).toBe(319);
  }, 120_000);

  it("V-mon follows the command to within 1.5 mV, but where it stops short of the far ends of the steps", async () => {
    let sweeps = 0;
    let segments = 0;
    let short = 0;
    let worst = 0;
    for await (const path of kvFiles(KV_DIR!)) {
      const src = await fileSource(path);
      try {
        const f = await openHeka(src);
        const tree = (await readStimTree(f))!;
        for (const g of f.groups) for (const s of g.series) for (const sw of s.sweeps) {
          const st = stimulationOf(tree, sw)!;
          if (st.channels[0].amplMode !== "VC") continue;
          const vmon = sw.traces.find((t) => t.yUnit === "V");
          if (!vmon) continue;
          const stim = sweepStimulus(st, sw.index);
          expect(stim.refused).toEqual([]);
          const v = await readTrace(f, vmon);
          const w = stimulusSamples(stim, vmon.xInterval, vmon.dataPoints);
          const edges = stim.segments.filter((x) => x.traceStart !== null).map((x) => Math.round(x.traceStart! / vmon.xInterval));
          for (let k = 0; k < edges.length; k++) {
            const a = edges[k] + 10, b = Math.min(edges[k + 1] ?? vmon.dataPoints, vmon.dataPoints) - 10;
            if (b - a < 10) continue;
            const d = Array.from(v.subarray(a, b), (x, i) => x - w[a + i]).sort((p, q) => p - q);
            const off = d[d.length >> 1];
            const command = w[(a + b) >> 1];
            segments++;
            if (Math.abs(off) <= 1.5e-3) continue;
            // short of the command, toward the holding, at the far ends of the steps only
            const towardHolding = Math.sign(off) === Math.sign(stim.holding - command);
            if (towardHolding && (command <= -0.0895 || command >= 0.0795) && Math.abs(off) < 7.5e-3) { short++; continue; }
            worst = Math.max(worst, Math.abs(off));
          }
          sweeps++;
        }
      } finally {
        await src.close();
      }
    }
    expect(sweeps).toBe(1506);
    expect(segments).toBe(8005);
    expect(short).toBe(402);
    expect(worst).toBe(0);
  }, 300_000);
});

// Current clamp: Jenn's GnRH recordings of 2021-22 and 2024 (Dropbox "jenn thresh", 13 files copied to
// data/oracle/cc-dat on 2026-12-08, content hashes checked), whose current monitor records the current delivered.
// The template's levels are relative to 1 nA (PatchMaster manual), so 0.005 is 5 pA; the holding follows the same rule
// (TrHolding stores it in amperes). Where the template asks for more than about -1.01 nA the amplifier clipped, and the
// monitor sits at its limit: those segments are counted, not failed.
const CC_DIR = [
  process.env.CEREBRO_CC_DAT ?? "",
  join(import.meta.dirname, "..", "..", "data", "oracle", "cc-dat"),
  join(homedir(), "cerebro", "data", "oracle", "cc-dat"),
  join(homedir(), "Developer", "cerebro", "data", "oracle", "cc-dat"),
].find((d) => d && existsSync(join(d, "20210424b.dat")));

describe.skipIf(!CC_DIR)("stimulus against the recorded current monitor: current clamp", () => {
  it("every current-clamp sweep delivers its template to within 1.5 pA + 1%, but where the amplifier clipped", async () => {
    const { readdirSync } = await import("node:fs");
    let sweeps = 0;
    let clipped = 0;
    let worst = 0;
    for (const name of readdirSync(CC_DIR!).filter((n) => n.endsWith(".dat"))) {
      const src = await fileSource(join(CC_DIR!, name));
      try {
        const f = await openHeka(src);
        const tree = (await readStimTree(f))!;
        for (const g of f.groups) for (const s of g.series) for (const sw of s.sweeps) {
          const st = stimulationOf(tree, sw)!;
          if (st.channels[0].amplMode !== "CC") continue;
          const imon = sw.traces.find((t) => t.yUnit === "A");
          if (!imon) continue;
          const stim = sweepStimulus(st, sw.index);
          expect(stim.refused).toEqual([]);
          expect(stim.unit).toBe("A");
          const v = await readTrace(f, imon);
          const w = stimulusSamples(stim, imon.xInterval, imon.dataPoints);
          const edges = stim.segments.map((x) => Math.round(x.traceStart! / imon.xInterval));
          for (let k = 0; k < edges.length; k++) {
            const a = edges[k] + 20, b = (edges[k + 1] ?? imon.dataPoints) - 20;
            if (b - a < 20) continue;
            const d = Array.from(v.subarray(a, b), (x, i) => x - w[a + i]).sort((p, q) => p - q);
            const med = d[d.length >> 1];
            const level = w[(a + b) >> 1];
            const excess = Math.abs(med) - 1.5e-12 - 0.01 * Math.abs(level);
            if (excess <= 0) continue;
            const measured = level + med;
            if (Math.abs(level) > 1.01e-9 && Math.abs(measured) >= 1.01e-9 && Math.abs(measured) < Math.abs(level)) { clipped++; continue; }
            worst = Math.max(worst, excess);
          }
          sweeps++;
        }
      } finally {
        await src.close();
      }
    }
    expect(sweeps).toBe(1477);
    expect(clipped).toBe(27);
    expect(worst).toBe(0);
  }, 120_000);

  it("reads a step family as the protocol names it: '0 to 50pA' is 0, 5, ... 50 pA above the holding", async () => {
    const src = await fileSource(join(CC_DIR!, "20210826d.dat"));
    try {
      const f = await openHeka(src);
      const tree = (await readStimTree(f))!;
      const s = f.groups[0].series.find((x) => x.label === "0 to 50pA")!;
      const st = stimulationOf(tree, s.sweeps[0])!;
      const steps = s.sweeps.map((sw) => {
        const g = sweepStimulus(st, sw.index);
        return +((g.segments[1].to - g.holding) * 1e12).toFixed(6);
      });
      expect(steps).toEqual([0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50]);
    } finally {
      await src.close();
    }
  });
});

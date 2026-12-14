// The stimulus tree: records read at HEKA's offsets, and sweeps built from them by the rules in hekaStim.ts.
// Hand-built trees; the recordings are checked by hekaStim.data.test.ts and scripts/heka-stim-check.ts.

import { describe, expect, it } from "vitest";
import { serializeTree, type TreeNode } from "./hekaTree.ts";
import { parseStimTree, stimulationOf, stimulusSamples, sweepStimulus, type IncrementMode } from "./hekaStim.ts";
import type { HekaSweep } from "./heka.ts";

const LE = true;
const SIZES = [584, 248, 400, 80];
const MODES: IncrementMode[] = ["inc", "dec", "incInterleaved", "decInterleaved", "alternate", "logInc"];

function rec(size: number, fill: (v: DataView, b: Uint8Array) => void): Uint8Array {
  const b = new Uint8Array(size);
  fill(new DataView(b.buffer), b);
  return b;
}
const text = (b: Uint8Array, o: number, s: string) => b.set(new TextEncoder().encode(s), o);

interface SegSpec {
  cls?: number; store?: number; v?: number; vSrc?: number; vMode?: IncrementMode; vFactor?: number; vInc?: number;
  t: number; tSrc?: number; tMode?: IncrementMode; tFactor?: number; tInc?: number;
}
function seg(s: SegSpec, level: number): TreeNode {
  return {
    level, children: [], bytes: rec(80, (v) => {
      v.setUint8(4, s.cls ?? 0);
      v.setUint8(5, s.store ?? 1);
      v.setUint8(6, MODES.indexOf(s.vMode ?? "inc"));
      v.setUint8(7, MODES.indexOf(s.tMode ?? "logInc"));
      v.setFloat64(8, s.v ?? 0, LE);
      v.setInt32(16, s.vSrc ?? 0, LE);
      v.setFloat64(20, s.vFactor ?? 1, LE);
      v.setFloat64(28, s.vInc ?? 0, LE);
      v.setFloat64(36, s.t, LE);
      v.setInt32(44, s.tSrc ?? 0, LE);
      v.setFloat64(48, s.tFactor ?? 1, LE);
      v.setFloat64(56, s.tInc ?? 0, LE);
    }),
  };
}
interface ChSpec { mode?: number; unit?: string; holding?: number; stimToDac?: number; segs: SegSpec[] }
function channel(c: ChSpec): TreeNode {
  return {
    level: 2, children: c.segs.map((s) => seg(s, 3)), bytes: rec(400, (v, b) => {
      v.setUint8(25, c.mode ?? 1);
      text(b, 40, c.unit ?? "V");
      v.setFloat64(48, c.holding ?? 0, LE);
      v.setUint16(76, c.stimToDac ?? 1, LE);
    }),
  };
}
interface StSpec { name: string; sweeps?: number; dt?: number; startSeg?: number; startTime?: number; channels: ChSpec[] }
function stimulation(s: StSpec): TreeNode {
  return {
    level: 1, children: s.channels.map(channel), bytes: rec(248, (v, b) => {
      text(b, 4, s.name);
      v.setInt32(100, s.startSeg ?? 0, LE);
      v.setFloat64(104, s.startTime ?? 0, LE);
      v.setFloat64(112, s.dt ?? 1e-4, LE);
      v.setInt32(144, s.sweeps ?? 1, LE);
    }),
  };
}
function tree(stims: StSpec[]) {
  const root: TreeNode = { level: 0, children: stims.map(stimulation), bytes: rec(584, (_v, b) => text(b, 8, "v2x90.2 test")) };
  return parseStimTree(serializeTree({ root, littleEndian: LE, sizes: SIZES }));
}
const one = (s: StSpec) => tree([s]).stimulations[0];
const levels = (st: ReturnType<typeof one>, sweep: number) => sweepStimulus(st, sweep).segments.map((g) => +(g.to * 1e3).toFixed(6));

describe("the stimulus tree as stored", () => {
  it("reads the records at HEKA's offsets", () => {
    const t = tree([{ name: "Passive", sweeps: 16, dt: 1e-5, channels: [{ holding: -0.07, stimToDac: 3, segs: [{ v: -0.06, vSrc: 1, t: 0.02 }, { v: -0.005, t: 0.02 }] }] }]);
    expect(t.versionName).toBe("v2x90.2 test");
    const st = t.stimulations[0];
    expect(st).toMatchObject({ index: 1, entryName: "Passive", numberSweeps: 16, sampleInterval: 1e-5 });
    expect(st.channels[0]).toMatchObject({ amplMode: "VC", dacUnit: "V", holding: -0.07, stimToDacId: 3 });
    expect(st.channels[0].segments[1]).toMatchObject({ class: "constant", store: "store", voltage: -0.005, voltageSource: 0, duration: 0.02 });
  });

  it("finds a sweep's stimulation by SwStimCount, counted from 1", () => {
    const t = tree([{ name: "a", channels: [] }, { name: "b", channels: [] }]);
    expect(stimulationOf(t, { stimCount: 2 } as HekaSweep)?.entryName).toBe("b");
    expect(stimulationOf(t, { stimCount: 3 } as HekaSweep)).toBeNull();
  });
});

describe("a sweep's stimulus", () => {
  it("takes 'hold' as the holding and adds a relative level to it (the lab's passive step)", () => {
    const st = one({ name: "Passive", channels: [{ holding: -0.07, stimToDac: 3, segs: [{ v: -0.06, vSrc: 1, t: 0.02 }, { v: -0.005, t: 0.02 }, { v: -0.06, vSrc: 1, t: 0.02 }] }] });
    expect(levels(st, 1)).toEqual([-70, -75, -70]);
    expect(sweepStimulus(st, 1).refused).toEqual([]);
  });

  it("takes a level as stored when not relative", () => {
    const st = one({ name: "abs", channels: [{ holding: -0.07, stimToDac: 1, segs: [{ v: 0.1, t: 0.1 }] }] });
    expect(levels(st, 1)).toEqual([100]);
  });

  it("runs a ramp from the level before it, and from the holding when it comes first", () => {
    const st = one({ name: "ocvm", channels: [{ holding: -0.07, segs: [{ cls: 1, v: 0, t: 0.01 }, { v: 0.1, t: 0.01 }, { cls: 1, v: -0.2, t: 0.01 }] }] });
    const s = sweepStimulus(st, 1).segments;
    expect([s[0].from, s[0].to]).toEqual([-0.07, 0]);
    expect([s[2].from, s[2].to]).toEqual([0.1, -0.2]);
  });

  it("steps a level from sweep to sweep in the increment mode's order", () => {
    const spec = (vMode: IncrementMode): StSpec => ({ name: "steps", sweeps: 6, channels: [{ segs: [{ v: -0.01, vInc: 0.005, vMode, t: 0.5 }] }] });
    const run = (m: IncrementMode) => [1, 2, 3, 4, 5, 6].map((k) => levels(one(spec(m)), k)[0]);
    expect(run("inc")).toEqual([-10, -5, 0, 5, 10, 15]);
    expect(run("dec")).toEqual([15, 10, 5, 0, -5, -10]);
    // PM's example for 6 sweeps: 1, 6, 2, 5, 3, 4
    expect(run("alternate")).toEqual([-10, 15, -5, 10, 0, 5]);
  });

  it("refuses what HEKA does not document, and says why", () => {
    const inter = one({ name: "i", sweeps: 6, channels: [{ segs: [{ v: 0, vInc: 0.005, vMode: "incInterleaved", t: 0.5 }] }] });
    expect(sweepStimulus(inter, 2).refused[0]).toMatch(/interleaved|order is not documented/i);
    const factor = one({ name: "f", sweeps: 6, channels: [{ segs: [{ v: 0.01, vFactor: 2, t: 0.5 }] }] });
    expect(Number.isNaN(sweepStimulus(factor, 2).segments[0].to)).toBe(true);
    expect(sweepStimulus(factor, 2).refused[0]).toMatch(/factor 2/);
    const param = one({ name: "p", channels: [{ segs: [{ v: 0, vSrc: 3, t: 0.5 }] }] });
    expect(sweepStimulus(param, 1).refused[0]).toMatch(/parameter p2/);
    const sine = one({ name: "s", channels: [{ segs: [{ cls: 3, v: 0, t: 0.5 }] }] });
    expect(sweepStimulus(sine, 1).refused[0]).toMatch(/sine/);
  });

  it("ignores the increment mode when nothing changes from sweep to sweep", () => {
    const st = one({ name: "flat", sweeps: 6, channels: [{ segs: [{ v: 0.02, vMode: "incInterleaved", t: 0.5 }] }] });
    expect(levels(st, 4)).toEqual([20]);
    expect(sweepStimulus(st, 4).refused).toEqual([]);
  });

  it("changes a duration from sweep to sweep", () => {
    const st = one({ name: "dur", sweeps: 3, channels: [{ segs: [{ v: 0, t: 0.1, tInc: 0.05, tMode: "inc" }] }] });
    expect([1, 2, 3].map((k) => +sweepStimulus(st, k).segments[0].duration.toFixed(12))).toEqual([0.1, 0.15, 0.2]);
    // a log mode that changes a duration is not documented
    const log = one({ name: "log", sweeps: 3, channels: [{ segs: [{ v: 0, t: 0.1, tInc: 0.05, tMode: "logInc" }] }] });
    expect(sweepStimulus(log, 2).refused[0]).toMatch(/duration/);
  });

  it("doubles a gap from 0 as the Kv recovery protocols do (log increase, read from the recordings)", () => {
    const st = one({ name: "VCK_rec-70", sweeps: 10, channels: [{ segs: [{ v: -0.03, t: 0.1 }, { v: -0.07, t: 0, tInc: 0.002, tFactor: 2, tMode: "logInc" }, { v: -0.01, t: 0.1 }] }] });
    const gaps = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((k) => +(sweepStimulus(st, k).segments[1].duration * 1e3).toFixed(9));
    expect(gaps).toEqual([0, 2, 4, 8, 16, 32, 64, 128, 256, 512]);
    expect(sweepStimulus(st, 10).refused).toEqual([]);
    // from another base the formula is not known
    const other = one({ name: "x", sweeps: 3, channels: [{ segs: [{ v: 0, t: 0.01, tInc: 0.002, tFactor: 2, tMode: "logInc" }] }] });
    expect(sweepStimulus(other, 2).refused[0]).toMatch(/factor 2/);
  });

  it("reads a current-clamp level relative to 1 nA", () => {
    const st = one({ name: "cc", channels: [{ mode: 2, unit: "A", holding: 0, segs: [{ v: 0.1, t: 0.5 }] }] });
    const s = sweepStimulus(st, 1);
    expect(s.unit).toBe("A");
    expect(s.segments[0].to).toBeCloseTo(100e-12, 20);
  });

  it("places the trace from the data start segment, without segments not stored", () => {
    const st = one({
      name: "store", startSeg: 1, startTime: 0.002, channels: [{ segs: [{ v: 0, t: 0.01 }, { v: 0.01, t: 0.02 }, { v: 0.02, t: 0.005, store: 0 }, { v: 0.03, t: 0.01 }] }],
    });
    const s = sweepStimulus(st, 1);
    expect(s.segments.map((g) => (g.traceStart === null ? null : +g.traceStart.toFixed(12)))).toEqual([null, 0, null, 0.018]);
    expect(s.storedDuration).toBeCloseTo(0.028, 12);
  });

  it("draws the samples on the trace's time base", () => {
    const st = one({ name: "w", channels: [{ holding: 0, segs: [{ v: 0.01, t: 0.002 }, { cls: 1, v: 0.03, t: 0.002 }] }] });
    const w = stimulusSamples(sweepStimulus(st, 1), 0.001, 5);
    expect(Array.from(w, (x) => +(x * 1e3).toFixed(9))).toEqual([10, 10, 20, 30, 30]);
  });
});

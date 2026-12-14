// A small recording built in memory, broken as a crash breaks one (its last series dropped from every tree, its
// samples left in the data), then recovered: the trees must come back as they were. The same check on the lab's own
// recordings is in docs/heka-recover.md.

import { describe, expect, it } from "vitest";
import { bufferSource } from "./bytes.ts";
import { acquisitionClock, openHeka, patchmasterTimeFromClock, readTrace } from "./heka.ts";
import { addLostSeries, BUNDLE_HEADER_SIZE, bundleHeader, findLostSeries } from "./hekaRecover.ts";
import { cloneNode, serializeTree, type Tree, type TreeNode } from "./hekaTree.ts";

const le = true;
const rec = (size: number, set: (v: DataView, b: Uint8Array) => void = () => {}): Uint8Array => {
  const b = new Uint8Array(size);
  set(new DataView(b.buffer), b);
  return b;
};
const node = (level: number, bytes: Uint8Array, children: TreeNode[] = []): TreeNode => ({ level, bytes, children });

const DT = 5e-5; // 20 kHz
const POINTS = [1000, 3000];
const T0 = patchmasterTimeFromClock("2025-09-25T11:56:27.627");
const STARTS = [T0, T0 + 147.1];
const TIMER0 = 4839.9;
const SCALER = 3.0517578125e-14;
const MIN_MAX: [number, number][] = [[-500, 20], [-1200, -3]];

function samples(series: number): Int16Array {
  const n = POINTS[series];
  const [lo, hi] = MIN_MAX[series];
  const out = new Int16Array(n);
  for (let i = 0; i < n; i++) out[i] = lo + ((i * 37) % (hi - lo + 1));
  out[n - 1] = hi;
  return out;
}

/** An intact two-series recording: the samples, and its pulsed, stimulus and amplifier trees. */
function intact() {
  let offset = BUNDLE_HEADER_SIZE;
  const series: TreeNode[] = [];
  const stims: TreeNode[] = [];
  const amps: TreeNode[] = [];
  POINTS.forEach((n, k) => {
    const trace = rec(512, (v, b) => {
      b.set(new TextEncoder().encode("Imon-2"), 4);
      v.setInt32(40, offset, le);
      v.setInt32(44, n, le);
      b[70] = 0; // int16
      v.setFloat64(72, SCALER, le);
      v.setFloat64(104, DT, le);
      v.setFloat64(224, MIN_MAX[k][0] * SCALER, le);
      v.setFloat64(232, MIN_MAX[k][1] * SCALER, le);
    });
    offset += 2 * n;
    const sweep = rec(352, (v) => {
      v.setInt32(40, k + 1, le);
      v.setInt32(44, 1, le);
      v.setFloat64(48, STARTS[k], le);
      v.setFloat64(56, TIMER0 + (STARTS[k] - STARTS[0]), le);
    });
    const se = rec(1728, (v, b) => {
      b.set(new TextEncoder().encode("LP 60min"), 4);
      v.setInt32(116, k + 1, le);
      v.setInt32(120, 1, le);
      v.setInt32(128, k + 1, le);
      v.setFloat64(136, STARTS[k], le);
    });
    series.push(node(2, se, [node(3, sweep, [node(4, trace)])]));
    const segment = (d: number) => rec(80, (v) => v.setFloat64(36, d, le));
    stims.push(node(1, rec(584), [node(2, rec(400), [node(3, segment(0.01)), node(3, segment(n * DT - 0.01))])]));
    amps.push(node(1, rec(16, (v) => v.setInt32(4, k + 1, le)), [node(2, rec(560))]));
  });
  const data = new Uint8Array(offset);
  POINTS.forEach((_, k) => {
    const s = samples(k);
    const start = BUNDLE_HEADER_SIZE + (k === 0 ? 0 : 2 * POINTS[0]);
    data.set(new Uint8Array(s.buffer), start);
  });
  const pul: Tree = { littleEndian: le, sizes: [640, 144, 1728, 352, 512], root: node(0, rec(640), [node(1, rec(144), series)]) };
  const pgf: Tree = { littleEndian: le, sizes: [640, 584, 400, 80], root: node(0, rec(640), stims) };
  const amp: Tree = { littleEndian: le, sizes: [80, 16, 560], root: node(0, rec(80), amps) };
  return { data, pul, pgf, amp };
}

/** What a crash leaves: the last series in no tree; its samples still in the data. */
function broken(t: ReturnType<typeof intact>) {
  const drop = (tree: Tree, depth: number): Tree => {
    const copy = { ...tree, root: cloneNode(tree.root) };
    const parent = depth === 2 ? copy.root.children[0] : copy.root;
    parent.children.pop();
    return copy;
  };
  return { pul: drop(t.pul, 2), pgf: drop(t.pgf, 1), amp: drop(t.amp, 1) };
}

const commentOf = (t: Tree) => t.root.children[0].children.at(-1)!.bytes.subarray(36, 116);

describe("recovering a series a crash left out", () => {
  it("finds the samples no tree describes, and how long they run", () => {
    const t = intact();
    const lost = findLostSeries(broken(t).pul, t.data.byteLength)!;
    expect(lost.describedEnd).toBe(BUNDLE_HEADER_SIZE + 2 * POINTS[0]);
    expect(lost.points).toBe(POINTS[1]);
    expect(lost.leftoverBytes).toBe(0);
    expect(lost.durationS).toBeCloseTo(POINTS[1] * DT, 12);
    expect(findLostSeries(t.pul, t.data.byteLength)).toBeNull();
  });

  it("counts a partial sample at the crash as left over, not as a sample", () => {
    const t = intact();
    const lost = findLostSeries(broken(t).pul, t.data.byteLength + 1)!;
    expect(lost.points).toBe(POINTS[1]);
    expect(lost.leftoverBytes).toBe(1);
  });

  it("gives back the trees the intact recording had, given its start and comment", () => {
    const t = intact();
    const b = broken(t);
    const comment = "recovered after crash; start: test";
    const original = cloneNode(t.pul.root);
    commentOf({ ...t.pul, root: original }).set(new TextEncoder().encode(comment));
    const lost = findLostSeries(b.pul, t.data.byteLength)!;
    const r = addLostSeries(b, lost, STARTS[1], comment, { min: MIN_MAX[1][0] * SCALER, max: MIN_MAX[1][1] * SCALER });
    expect(r.series).toBe(2);
    expect(serializeTree(r.pul)).toEqual(serializeTree({ ...t.pul, root: original }));
    expect(serializeTree(r.pgf!)).toEqual(serializeTree(t.pgf));
    expect(serializeTree(r.amp!)).toEqual(serializeTree(t.amp));
  });

  it("leaves the broken trees as they were", () => {
    const t = intact();
    const b = broken(t);
    const before = serializeTree(b.pul);
    addLostSeries(b, findLostSeries(b.pul, t.data.byteLength)!, STARTS[1], "x", { min: 0, max: 0 });
    expect(serializeTree(b.pul)).toEqual(before);
  });

  it("makes a bundle the ordinary reader opens, with the lost samples as the new series", async () => {
    const t = intact();
    const b = broken(t);
    const r = addLostSeries(b, findLostSeries(b.pul, t.data.byteLength)!, STARTS[1], "x", { min: 0, max: 0 });
    const pul = serializeTree(r.pul);
    const items = { ".dat": { start: BUNDLE_HEADER_SIZE, length: t.data.byteLength - BUNDLE_HEADER_SIZE }, ".pul": { start: t.data.byteLength, length: pul.byteLength } };
    const unbundled = new Uint8Array(BUNDLE_HEADER_SIZE);
    unbundled.set(new TextEncoder().encode("DAT1"), 0);
    unbundled.set(new TextEncoder().encode("v2x92, 23-February-2023"), 8);
    const file = new Uint8Array(t.data.byteLength + pul.byteLength);
    file.set(t.data);
    file.set(bundleHeader(unbundled, items, le), 0);
    file.set(pul, t.data.byteLength);
    const f = await openHeka(bufferSource(file));
    expect(f.signature).toBe("DAT2");
    const s = f.groups[0].series;
    expect(s).toHaveLength(2);
    expect(acquisitionClock(s[1].time)).toBe(acquisitionClock(STARTS[1]));
    const got = await readTrace(f, s[1].sweeps[0].traces[0]);
    expect(Array.from(got)).toEqual(Array.from(samples(1), (x) => x * SCALER));
  });

  it("opens the unbundled .dat with its separate .pul", async () => {
    const t = intact();
    const dat = t.data.slice();
    dat.set(new TextEncoder().encode("DAT1"), 0);
    const f = await openHeka(bufferSource(dat), { pul: bufferSource(serializeTree(broken(t).pul)) });
    expect(f.groups[0].series).toHaveLength(1);
    await expect(openHeka(bufferSource(dat))).rejects.toThrow(/Unbundled/);
  });

  it("refuses a series whose sweep holds more than one trace", () => {
    const t = intact();
    const b = broken(t);
    const sweep = b.pul.root.children[0].children[0].children[0];
    sweep.children.push(cloneNode(sweep.children[0]));
    expect(() => findLostSeries(b.pul, t.data.byteLength)).toThrow(/2 traces/);
  });

  it("writes a local time into a time stamp and reads it back the same", () => {
    for (const s of ["2025-09-25T12:08:03.000", "2026-03-03T13:10:51.250", "2024-12-11T09:00:00.000"]) {
      expect(acquisitionClock(patchmasterTimeFromClock(s))).toBe(s);
    }
  });
});

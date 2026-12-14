// Recover a PatchMaster recording that a crash left unfinished.
//
// When PatchMaster dies during acquisition it leaves the recording unbundled: a .dat with a header that lists no
// items, and its trees (.pul, .pgf, .amp, ...) in separate files saved when the last finished series ended. The
// samples of the series running at the crash are in the .dat, after the last series the .pul describes, but no tree
// describes them, so no reader shows them. This finds those samples and writes the trees again with that series added,
// so the result is an ordinary bundle every reader opens.
//
// What a lost series is given, and why (checked on intact recordings of this lab, 2026-12-02: 20250925b, 20260303a,
// 20250826a, every series):
// - Its samples start at the byte where the last described series ends: in intact bundles each series starts exactly
//   there (gap 0), and the last one ends exactly at the end of the data.
// - Its records are copies of the last described series' (label, amplifier state, trace scaling, sample interval),
//   with one sweep: the lab's loose-patch series are one long sweep each.
// - SeSeriesCount, SeAmplStateSeries and SwStimCount are the new series' number; the stimulus (.pgf) and amplifier
//   (.amp) trees, which hold one entry per series, get a copy of the last entry, the amplifier entry numbered.
// - Its time is NOT in the file. The caller supplies it and says where it came from; it is recorded in the series
//   comment and in the report. SwTimer is the last sweep's timer plus the time between the two, an estimate.
// - TrYmin and TrYmax are the samples' minimum and maximum, scaled, and the stimulus's last segment in each channel
//   lasts the recorded time less the segments before it: so PatchMaster writes them for a series stopped early (every
//   series of 20250925b, 20260303a and 20250826a: a 0.01 s segment, then one of the recorded length less 0.01 s).
//   The caller supplies the minimum and maximum, from the samples.
// - CRC fields are copied unchanged, so they are stale for the new records. Readers here and Igor ignore them.
//
// Not handled, and refused with a reason: a template series whose sweep holds more than one trace, or interleaved
// samples (how PatchMaster lays those out when cut off has not been seen).

import { cloneNode, type Tree, type TreeNode } from "./hekaTree.ts";

const Se = { Comment: 36, SeriesCount: 116, NumberSweeps: 120, AmplStateSeries: 128, Time: 136 } as const;
const Sw = { StimCount: 40, SweepCount: 44, Time: 48, Timer: 56 } as const;
const Tr = { Data: 40, DataPoints: 44, DataFormat: 70, XInterval: 104, Ymin: 224, Ymax: 232, InterleaveSize: 292 } as const;
const StSeg = { Duration: 36 } as const; // StimFile_v1000: seDuration
const AmpSe = { SeriesCount: 4 } as const;
const BYTES_PER_SAMPLE = [2, 4, 4, 8];

const view = (n: TreeNode) => new DataView(n.bytes.buffer, n.bytes.byteOffset, n.bytes.byteLength);

export interface LostSeries {
  /** Byte in the .dat where the described samples end and the lost ones start. */
  describedEnd: number;
  /** End of the samples in the .dat (its size, for an unbundled one). */
  dataEnd: number;
  /** Whole samples after describedEnd. */
  points: number;
  /** Bytes after the last whole sample (a partial write at the crash). */
  leftoverBytes: number;
  sampleInterval: number;
  durationS: number;
  bytesPerSample: number;
  /** 1-based group and series of the series the lost one is copied from. */
  template: { group: number; series: number; time: number; sweepTime: number; sweepTimer: number };
}

function lastSeries(pul: Tree) {
  const groups = pul.root.children;
  const g = groups[groups.length - 1];
  if (!g || g.children.length === 0) throw new Error("The .pul describes no series to copy from");
  const s = g.children[g.children.length - 1];
  return { g, gIndex: groups.length, s, sIndex: g.children.length };
}

/** Where a trace's samples end, interleaved or not. */
function traceEnd(tr: TreeNode, le: boolean): number {
  const v = view(tr);
  const off = v.getInt32(Tr.Data, le);
  const n = v.getInt32(Tr.DataPoints, le);
  const bps = BYTES_PER_SAMPLE[tr.bytes[Tr.DataFormat]];
  const il = v.getInt32(Tr.InterleaveSize, le);
  if (il <= 0) return off + n * bps;
  const skip = v.getInt32(Tr.InterleaveSize + 4, le);
  const perBlock = Math.floor(il / bps);
  const blocks = Math.ceil(n / perBlock);
  return off + (blocks - 1) * skip + (n - (blocks - 1) * perBlock) * bps;
}

/** Whether the .dat holds samples no series in the .pul describes, and what the lost series would be. */
export function findLostSeries(pul: Tree, dataEnd: number): LostSeries | null {
  const le = pul.littleEndian;
  let describedEnd = 0;
  for (const g of pul.root.children) for (const s of g.children) for (const sw of s.children) for (const tr of sw.children) {
    describedEnd = Math.max(describedEnd, traceEnd(tr, le));
  }
  if (dataEnd <= describedEnd) return null;

  const { s, gIndex, sIndex } = lastSeries(pul);
  const sweep = s.children[s.children.length - 1];
  if (!sweep) throw new Error(`Series ${sIndex} has no sweep to copy from`);
  if (sweep.children.length !== 1) {
    throw new Error(`Series ${sIndex}'s sweep holds ${sweep.children.length} traces; only one-trace series can be recovered so far`);
  }
  const tr = sweep.children[0];
  const tv = view(tr);
  if (tv.getInt32(Tr.InterleaveSize, le) > 0) throw new Error(`Series ${sIndex}'s samples are interleaved; not handled yet`);
  const bps = BYTES_PER_SAMPLE[tr.bytes[Tr.DataFormat]];
  if (!bps) throw new Error(`Unknown sample format ${tr.bytes[Tr.DataFormat]}`);
  const points = Math.floor((dataEnd - describedEnd) / bps);
  const sampleInterval = tv.getFloat64(Tr.XInterval, le);
  const sw = view(sweep);
  return {
    describedEnd,
    dataEnd,
    points,
    leftoverBytes: dataEnd - describedEnd - points * bps,
    sampleInterval,
    durationS: points * sampleInterval,
    bytesPerSample: bps,
    template: {
      group: gIndex,
      series: sIndex,
      time: view(s).getFloat64(Se.Time, le),
      sweepTime: sw.getFloat64(Sw.Time, le),
      sweepTimer: sw.getFloat64(Sw.Timer, le),
    },
  };
}

export interface Recovered {
  pul: Tree;
  pgf?: Tree;
  amp?: Tree;
  /** 1-based number of the series added, within its group. */
  series: number;
}

function withAppended(tree: Tree, expected: number, name: string): Tree {
  const kids = tree.root.children;
  if (kids.length !== expected) {
    throw new Error(`The ${name} tree has ${kids.length} entries for ${expected} series; expected one per series`);
  }
  const root: TreeNode = { ...tree.root, children: [...kids, cloneNode(kids[kids.length - 1])] };
  return { ...tree, root };
}

/**
 * The trees with the lost series added. `start` is its PatchMaster time stamp (see heka.ts acquisitionClock for the
 * clock); `comment` goes into its series comment (80 characters at most) and should say where `start` came from.
 * The trees given are not changed.
 */
export function addLostSeries(
  trees: { pul: Tree; pgf?: Tree; amp?: Tree },
  lost: LostSeries,
  start: number,
  comment: string,
  range: { min: number; max: number },
): Recovered {
  const { pul } = trees;
  const le = pul.littleEndian;
  const { g, s, sIndex } = lastSeries(pul);
  const nSeries = pul.root.children.reduce((a, gr) => a + gr.children.length, 0);
  const newNumber = nSeries + 1;

  const series = cloneNode(s);
  series.children = [series.children[series.children.length - 1]];
  const sv = view(series);
  sv.setFloat64(Se.Time, start, le);
  sv.setInt32(Se.SeriesCount, newNumber, le);
  sv.setInt32(Se.NumberSweeps, 1, le);
  sv.setInt32(Se.AmplStateSeries, newNumber, le);
  const text = new TextEncoder().encode(comment.slice(0, 79));
  series.bytes.fill(0, Se.Comment, Se.Comment + 80);
  series.bytes.set(text, Se.Comment);

  const sweep = series.children[0];
  const wv = view(sweep);
  wv.setFloat64(Sw.Time, start, le);
  wv.setFloat64(Sw.Timer, lost.template.sweepTimer + (start - lost.template.sweepTime), le);
  wv.setInt32(Sw.SweepCount, 1, le);
  wv.setInt32(Sw.StimCount, newNumber, le);

  const tv = view(sweep.children[0]);
  tv.setInt32(Tr.Data, lost.describedEnd, le);
  tv.setInt32(Tr.DataPoints, lost.points, le);
  tv.setFloat64(Tr.Ymin, range.min, le);
  tv.setFloat64(Tr.Ymax, range.max, le);

  const group: TreeNode = { ...g, children: [...g.children, series] };
  const groups = pul.root.children.map((x) => (x === g ? group : x));
  const out: Recovered = { pul: { ...pul, root: { ...pul.root, children: groups } }, series: sIndex + 1 };
  if (trees.pgf) {
    out.pgf = withAppended(trees.pgf, nSeries, "stimulus (.pgf)");
    const stim = out.pgf.root.children[out.pgf.root.children.length - 1];
    for (const channel of stim.children) {
      const segs = channel.children;
      if (segs.length === 0) continue;
      const before = segs.slice(0, -1).reduce((a, sg) => a + view(sg).getFloat64(StSeg.Duration, le), 0);
      view(segs[segs.length - 1]).setFloat64(StSeg.Duration, lost.durationS - before, le);
    }
  }
  if (trees.amp) {
    out.amp = withAppended(trees.amp, nSeries, "amplifier (.amp)");
    const kids = out.amp.root.children;
    view(kids[kids.length - 1]).setInt32(AmpSe.SeriesCount, newNumber, le); // AmplTreeFile_v1000: SeSeriesCount = 4
  }
  return out;
}

// ---------------------------------------------------------------------------
// The bundle header (DataFile_v9.txt): signature, version, time, item count, byte order, then 12 item slots of
// { start int32, length int32, extension char[8] }. Slots as PatchMaster v2x92 fills them (checked on 20250925b.dat).

export const BUNDLE_SLOTS = [".dat", ".pul", ".pgf", ".amp", ".sol", "", "", ".mrk", ".mth", ".onl", "", ""] as const;
export const BUNDLE_HEADER_SIZE = 256;

/**
 * A bundle header for `items` (extension to start and length), built from the unbundled .dat's own header so the
 * version, time and byte-order bytes are PatchMaster's. Items are placed in PatchMaster's slots.
 */
export function bundleHeader(unbundledHeader: Uint8Array, items: Record<string, { start: number; length: number }>, littleEndian: boolean): Uint8Array {
  const h = unbundledHeader.slice(0, BUNDLE_HEADER_SIZE);
  h.set(new TextEncoder().encode("DAT2"), 0);
  const v = new DataView(h.buffer);
  v.setInt32(48, 10, littleEndian); // PatchMaster v2x92 writes 10 here
  h[52] = littleEndian ? 1 : 0;
  h.fill(0, 64, 64 + 16 * 12);
  BUNDLE_SLOTS.forEach((ext, i) => {
    const it = ext ? items[ext] : undefined;
    if (!it) return;
    const o = 64 + 16 * i;
    v.setInt32(o, it.start, littleEndian);
    v.setInt32(o + 4, it.length, littleEndian);
    h.set(new TextEncoder().encode(ext), o + 8);
  });
  return h;
}

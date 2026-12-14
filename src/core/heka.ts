// Reader for HEKA PatchMaster bundle files (.dat).
//
// Layouts are from HEKA's own format notes, vendored in the Igor repo at
// coding-project/documentation/td analysis/FileFormat_2x71/ (PatchMaster
// v2x71-v2x90, "v9" records) and coding-project/FileFormat_v1000/. The Igor
// readers this replaces are readHEKAfiles_v9_0.ipf and the fork inside
// the_collector v2_4.ipf; where they made a choice the format leaves open, this
// reader makes the same one and says so, because the oracle for it is Igor's
// output.
//
// What is read: the bundle header, the pulsed tree (root > group > series >
// sweep > trace) and each trace's samples on demand. The stimulus tree (.pgf)
// is read by hekaStim.ts. Not yet read: the amplifier (.amp) and solution trees.
//
// Differences from the Igor readers, all deliberate:
// - Samples are decoded by the trace's own TrDataFormat (int16, int32, real32,
//   real64). Igor always read int16 (readHEKAfiles_v9_0.ipf:605), which is
//   wrong for any other format and happens to be right for this lab's files.
// - Every group is read, not only group 1.

import { type ByteSource, fixedString } from "./bytes.ts";
import { parseTree, type TreeNode } from "./hekaTree.ts";

// ---------------------------------------------------------------------------
// Public shapes

export type DataFormat = "int16" | "int32" | "real32" | "real64";
const DATA_FORMATS: readonly DataFormat[] = ["int16", "int32", "real32", "real64"];
const BYTES_PER_SAMPLE: Record<DataFormat, number> = { int16: 2, int32: 4, real32: 4, real64: 8 };

export type RecordingMode =
  | "InOut" | "OnCell" | "OutOut" | "WholeCell" | "CClamp" | "VClamp" | "NoMode";
const RECORDING_MODES: readonly RecordingMode[] = [
  "InOut", "OnCell", "OutOut", "WholeCell", "CClamp", "VClamp", "NoMode",
];

export interface BundleItem {
  extension: string;
  start: number;
  length: number;
}

export interface HekaTrace {
  /** 1-based index within its sweep: the `t` in Igor's g1s1sw1t1 names. */
  index: number;
  label: string;
  /** Absolute byte offset of the first sample in the bundle. */
  dataOffset: number;
  dataPoints: number;
  dataFormat: DataFormat;
  /** Multiply raw samples by this to get SI units. */
  dataScaler: number;
  /** HEKA's zero offset. Stored, not applied: Igor never subtracted it either. */
  zeroData: number;
  xInterval: number;
  xStart: number;
  xUnit: string;
  yUnit: string;
  /** Bytes per interleave block; 0 when the samples are contiguous. */
  interleaveSize: number;
  /** Bytes from the start of one block to the start of the next. */
  interleaveSkip: number;
  recordingMode: RecordingMode | null;
  /** 0 = not an amplifier channel; 1..n = amplifier number. */
  amplIndex: number;
  adcChannel: number;
  bandwidth: number;
  cSlow: number;
  rsValue: number;
  holding: number | null;
}

export interface HekaSweep {
  /** 1-based: the `sw` in g1s1sw1t1. */
  index: number;
  label: string;
  /** PatchMaster time stamp, seconds; see wallClock(). */
  time: number;
  /** Stopwatch, seconds since the experiment's timer was started. */
  timer: number;
  temperature: number;
  stimCount: number;
  sweepCount: number;
  traces: HekaTrace[];
}

export interface HekaSeries {
  /** 1-based: the `s` in g1s1sw1t1. */
  index: number;
  label: string;
  comment: string;
  time: number;
  seriesCount: number;
  sweeps: HekaSweep[];
}

export interface HekaGroup {
  /** 1-based: the `g` in g1s1sw1t1. */
  index: number;
  label: string;
  text: string;
  experimentNumber: number;
  series: HekaSeries[];
}

export interface HekaFile {
  signature: string;
  version: string;
  littleEndian: boolean;
  items: BundleItem[];
  rootVersionName: string;
  rootText: string;
  groups: HekaGroup[];
  source: ByteSource;
}

// ---------------------------------------------------------------------------
// Bundle header (DataFile_v9.txt)
//
//   Signature   0  char[8]   "DAT1" / "DAT2"
//   Version     8  char[32]
//   Time       40  float64
//   Items      48  int32
//   IsLittle   52  byte
//   BundleItems 64  12 x { Start int32, Length int32, Extension char[8] }

const BUNDLE_HEADER_SIZE = 256;

async function readBundleHeader(src: ByteSource) {
  const h = await src.read(0, BUNDLE_HEADER_SIZE);
  const signature = fixedString(h, 0, 8);
  if (signature !== "DAT1" && signature !== "DAT2") {
    throw new Error(
      `Not a PatchMaster .dat: signature is "${signature}" (want "DAT1", unbundled, or "DAT2", a bundle).`,
    );
  }
  const version = fixedString(h, 8, 32);
  // DAT1 bundles predate the endianness flag and are big-endian (68k/PPC Macs)
  const littleEndian = signature === "DAT2" ? h[52] !== 0 : false;
  const view = new DataView(h.buffer, h.byteOffset, h.byteLength);
  const items: BundleItem[] = [];
  for (let i = 0; i < 12; i++) {
    const o = 64 + 16 * i;
    const start = view.getInt32(o, littleEndian);
    const length = view.getInt32(o + 4, littleEndian);
    const extension = fixedString(h, o + 8, 8);
    if (length > 0 && extension) items.push({ extension, start, length });
  }
  return { signature, version, littleEndian, items };
}

// ---------------------------------------------------------------------------
// Tree format: see hekaTree.ts.

/** Field accessors that return null when a field lies past the end of a short record. */
export class Rec {
  private bytes: Uint8Array;
  private le: boolean;
  private view: DataView;
  constructor(bytes: Uint8Array, le: boolean) {
    this.bytes = bytes;
    this.le = le;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }
  get littleEndian() { return this.le; }
  private has(offset: number, width: number) {
    return offset + width <= this.bytes.byteLength;
  }
  i32(o: number) { return this.has(o, 4) ? this.view.getInt32(o, this.le) : null; }
  i16(o: number) { return this.has(o, 2) ? this.view.getInt16(o, this.le) : null; }
  u8(o: number) { return this.has(o, 1) ? this.view.getUint8(o) : null; }
  f64(o: number) { return this.has(o, 8) ? this.view.getFloat64(o, this.le) : null; }
  str(o: number, width: number) { return this.has(o, 1) ? fixedString(this.bytes, o, width) : ""; }
}

// PulsedFile_v9.txt offsets. Only fields used or likely to be used are listed.
const Ro = { VersionName: 8, RootText: 120 } as const;
const Gr = { Label: 4, Text: 36, ExperimentNumber: 116 } as const;
const Se = { Label: 4, Comment: 36, SeriesCount: 116, Time: 136 } as const;
const Sw = { Label: 4, StimCount: 40, SweepCount: 44, Time: 48, Timer: 56, Temperature: 96 } as const;
const Tr = {
  Label: 4, Data: 40, DataPoints: 44, RecordingMode: 68, AmplIndex: 69, DataFormat: 70,
  DataScaler: 72, ZeroData: 88, YUnit: 96, XInterval: 104, XStart: 112, XUnit: 120,
  Bandwidth: 144, CSlow: 176, RsValue: 192, AdcChannel: 222,
  InterleaveSize: 292, InterleaveSkip: 296, TrHolding: 408,
} as const;

function toTrace(node: TreeNode, le: boolean, index: number): HekaTrace {
  const r = new Rec(node.bytes, le);
  const fmt = r.u8(Tr.DataFormat) ?? 0;
  const mode = r.u8(Tr.RecordingMode);
  const dataFormat = DATA_FORMATS[fmt];
  if (!dataFormat) throw new Error(`Unknown TrDataFormat ${fmt}`);
  return {
    index,
    label: r.str(Tr.Label, 32),
    dataOffset: r.i32(Tr.Data) ?? 0,
    dataPoints: r.i32(Tr.DataPoints) ?? 0,
    dataFormat,
    dataScaler: r.f64(Tr.DataScaler) ?? 1,
    zeroData: r.f64(Tr.ZeroData) ?? 0,
    xInterval: r.f64(Tr.XInterval) ?? NaN,
    xStart: r.f64(Tr.XStart) ?? 0,
    xUnit: r.str(Tr.XUnit, 8),
    yUnit: r.str(Tr.YUnit, 8),
    interleaveSize: r.i32(Tr.InterleaveSize) ?? 0,
    interleaveSkip: r.i32(Tr.InterleaveSkip) ?? 0,
    recordingMode: mode === null ? null : RECORDING_MODES[mode] ?? null,
    amplIndex: r.u8(Tr.AmplIndex) ?? 0,
    adcChannel: r.i16(Tr.AdcChannel) ?? -1,
    bandwidth: r.f64(Tr.Bandwidth) ?? NaN,
    cSlow: r.f64(Tr.CSlow) ?? NaN,
    rsValue: r.f64(Tr.RsValue) ?? NaN,
    holding: r.f64(Tr.TrHolding),
  };
}

function toSweep(node: TreeNode, le: boolean, index: number): HekaSweep {
  const r = new Rec(node.bytes, le);
  return {
    index,
    label: r.str(Sw.Label, 32),
    time: r.f64(Sw.Time) ?? NaN,
    timer: r.f64(Sw.Timer) ?? NaN,
    temperature: r.f64(Sw.Temperature) ?? NaN,
    stimCount: r.i32(Sw.StimCount) ?? 0,
    sweepCount: r.i32(Sw.SweepCount) ?? 0,
    traces: node.children.map((c, i) => toTrace(c, le, i + 1)),
  };
}

function toSeries(node: TreeNode, le: boolean, index: number): HekaSeries {
  const r = new Rec(node.bytes, le);
  return {
    index,
    label: r.str(Se.Label, 32),
    comment: r.str(Se.Comment, 80),
    time: r.f64(Se.Time) ?? NaN,
    seriesCount: r.i32(Se.SeriesCount) ?? 0,
    sweeps: node.children.map((c, i) => toSweep(c, le, i + 1)),
  };
}

function toGroup(node: TreeNode, le: boolean, index: number): HekaGroup {
  const r = new Rec(node.bytes, le);
  return {
    index,
    label: r.str(Gr.Label, 32),
    text: r.str(Gr.Text, 80),
    experimentNumber: r.i32(Gr.ExperimentNumber) ?? 0,
    series: node.children.map((c, i) => toSeries(c, le, i + 1)),
  };
}

// ---------------------------------------------------------------------------
// Entry points

/**
 * Read a bundle's header and pulsed tree. Samples are read later, per trace.
 *
 * A recording PatchMaster never finished (a crash) is left unbundled: a .dat whose header lists no items, with the
 * trees in separate files beside it (.pul, .pgf, ...). Pass the .pul as `pul` to read one; the trace offsets in it are
 * offsets into that .dat, as in a bundle. Such a .dat may hold samples no tree describes: see hekaRecover.ts.
 */
export async function openHeka(src: ByteSource, opts: { pul?: ByteSource } = {}): Promise<HekaFile> {
  const header = await readBundleHeader(src);
  const pul = header.items.find((it) => it.extension.toLowerCase() === ".pul");
  let tree;
  if (pul) tree = parseTree(await src.read(pul.start, pul.length));
  else if (opts.pul) tree = parseTree(await opts.pul.read(0, opts.pul.size));
  else if (header.items.length === 0) {
    throw new Error("Unbundled .dat (a recording PatchMaster did not finish): its .pul is a separate file; open it with that");
  } else throw new Error("Bundle has no .pul (pulsed) tree");
  const { root, littleEndian: treeLE } = tree;
  // An unbundled DAT1 header says nothing reliable about byte order; the tree does.
  const littleEndian = pul ? header.littleEndian : treeLE;
  const r = new Rec(root.bytes, littleEndian);
  return {
    ...header,
    littleEndian,
    rootVersionName: r.str(Ro.VersionName, 32),
    rootText: r.str(Ro.RootText, 400),
    groups: root.children.map((c, i) => toGroup(c, littleEndian, i + 1)),
    source: src,
  };
}

/**
 * A trace's samples in SI units: raw × TrDataScaler, zero offset NOT removed
 * (matching Igor's readers). Interleaved traces are read block by block, as
 * the_collector v2_4.ipf does.
 */
export async function readTrace(file: HekaFile, trace: HekaTrace): Promise<Float64Array> {
  const bps = BYTES_PER_SAMPLE[trace.dataFormat];
  const n = trace.dataPoints;
  const out = new Float64Array(n);
  const le = file.littleEndian;

  const decode = (bytes: Uint8Array, into: number) => {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const count = Math.floor(bytes.byteLength / bps);
    const s = trace.dataScaler;
    switch (trace.dataFormat) {
      case "int16": for (let i = 0; i < count; i++) out[into + i] = view.getInt16(2 * i, le) * s; break;
      case "int32": for (let i = 0; i < count; i++) out[into + i] = view.getInt32(4 * i, le) * s; break;
      case "real32": for (let i = 0; i < count; i++) out[into + i] = view.getFloat32(4 * i, le) * s; break;
      case "real64": for (let i = 0; i < count; i++) out[into + i] = view.getFloat64(8 * i, le) * s; break;
    }
    return count;
  };

  if (trace.interleaveSize > 0) {
    const perBlock = Math.floor(trace.interleaveSize / bps);
    let pos = trace.dataOffset;
    let done = 0;
    while (done < n) {
      const take = Math.min(perBlock, n - done);
      done += decode(await file.source.read(pos, take * bps), done);
      pos += trace.interleaveSkip;
    }
  } else {
    decode(await file.source.read(trace.dataOffset, n * bps), 0);
  }
  return out;
}

/** Igor's wave name for a trace: `<file stem>g<G>s<S>sw<SW>t<T>`. */
export function igorWaveName(stem: string, g: HekaGroup, s: HekaSeries, sw: HekaSweep, t: HekaTrace): string {
  return `${stem}g${g.index}s${s.index}sw${sw.index}t${t.index}`;
}

// ---------------------------------------------------------------------------
// Time (TimeFormat.txt)
//
// PatchMaster stores seconds since 1990-01-01 in a way that, after HEKA's own
// conversion, can come out negative; HEKA adds 2^32 in that case. Igor's
// PMsecs2Igor (get_passive_v4_1.ipf:1821) handled the same wrap with a
// date heuristic. The clock is the acquisition computer's local wall clock:
// there is no time zone in the file, so none is invented here.

const JAN_FIRST_1990 = 1580970496.0;
const MAC_TO_UNIX = 2082844800; // seconds from 1904-01-01 to 1970-01-01

/**
 * A PatchMaster time stamp AS IGOR PRINTS IT, "YYYY-MM-DDTHH:MM:SS.sss" (no zone).
 * This is 6 h 28 min 16 s EARLY: it follows the MacOS recipe in TimeFormat.txt on
 * files written by Windows PatchMaster. Kept because Igor's TIME wave note is the
 * oracle for it. For the real acquisition time use acquisitionClock().
 */
export function wallClock(stored: number): string {
  let t = stored - JAN_FIRST_1990;
  if (t < 0) t += 4294967296;
  return new Date((t - MAC_TO_UNIX) * 1000).toISOString().replace("Z", "");
}

// TimeFormat.txt, Windows: (stored - JanFirst1990, plus 2^32 if negative) + MAC_BASE
// is seconds since 1601-01-01. MAC_BASE is 23,296 s more than the true span from
// 1601 to 1904, and JanFirst1990 is 23,296 s past a midnight, so the Windows
// recipe lands 23,296 s (6 h 28 min 16 s) later than the MacOS one.
const MAC_BASE = 9561652096.0;
const WINDOWS_TO_UNIX = 11644473600; // seconds from 1601-01-01 to 1970-01-01

/**
 * The acquisition computer's local time for a PatchMaster time stamp, by HEKA's
 * Windows recipe, as "YYYY-MM-DDTHH:MM:SS.sss" (no zone: the file has none).
 * Checked 2026-11-11 against the modification times of three 2025-26 recordings:
 * the last series ends 0.5 to 9 minutes before the file was last written. Igor's
 * clock (wallClock) is 6 h 28 min 16 s earlier than this. See docs/parity.md.
 */
export function acquisitionClock(stored: number): string {
  let t = stored - JAN_FIRST_1990;
  if (t < 0) t += 4294967296;
  return new Date((t + MAC_BASE - WINDOWS_TO_UNIX) * 1000).toISOString().replace("Z", "");
}

/**
 * The PatchMaster time stamp for an acquisition-computer local time "YYYY-MM-DDTHH:MM:SS[.sss]": the inverse of
 * acquisitionClock(), for writing a time into a tree (hekaRecover.ts).
 */
export function patchmasterTimeFromClock(local: string): number {
  const ms = Date.parse(local.replace(" ", "T") + "Z");
  if (Number.isNaN(ms)) throw new Error(`Not a time: "${local}" (want YYYY-MM-DDTHH:MM:SS.sss)`);
  let t = ms / 1000 - MAC_BASE + WINDOWS_TO_UNIX;
  if (t < 0) t += 4294967296;
  return t + JAN_FIRST_1990;
}

/**
 * A trace as Igor held it: float32 samples with the trace's x scaling. The
 * detection oracle was computed on these float32 values, so analyses that must
 * agree with Igor should start from this, not from readTrace's float64.
 */
export async function readTraceAsIgorWave(file: HekaFile, trace: HekaTrace) {
  const y = Float32Array.from(await readTrace(file, trace));
  // the_collector sets x0 = 0 whatever TrXStart says (setScale/P x,0,...)
  return { y, x0: 0, dx: trace.xInterval };
}

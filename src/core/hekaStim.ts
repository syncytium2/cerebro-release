// PatchMaster's stimulus tree (.pgf): the stimulus templates a recording was made with.
//
// Layout: HEKA's StimFile_v9.txt (PatchMaster v2.74; the same in v2.90.4 but for a longer root record), vendored in
// coding-project/documentation/HEKA PatchMaster PMN fileformats/. The tree is root > stimulation > channel > segment,
// in hekaTree.ts's format. A sweep names its stimulation by SwStimCount (PulsedFile_v9.txt).
//
// This file reads the records as stored. It does not build a waveform: what a sweep's levels and durations are, once
// increments, sources and relative holding are applied, is in sweepStimulus().
//
// The Igor readers (readHEKAfiles_v9_0.ipf, the_collector v2_4.ipf) read the same records. They are not an oracle for
// the waveform: they match stimulations to series by position, give sweep 1 the first increment already added, take a
// ramp's start from the previous segment's stored value, and only flag durations that change from sweep to sweep.

import { type HekaFile, type HekaSweep, Rec } from "./heka.ts";
import { parseTree, type TreeNode } from "./hekaTree.ts";

export type SegmentClass = "constant" | "ramp" | "continuous" | "sine" | "square" | "chirp";
const SEGMENT_CLASSES: readonly SegmentClass[] = ["constant", "ramp", "continuous", "sine", "square", "chirp"];

export type IncrementMode =
  | "inc" | "dec" | "incInterleaved" | "decInterleaved" | "alternate"
  | "logInc" | "logDec" | "logIncInterleaved" | "logDecInterleaved" | "logAlternate";
const INCREMENT_MODES: readonly IncrementMode[] = [
  "inc", "dec", "incInterleaved", "decInterleaved", "alternate",
  "logInc", "logDec", "logIncInterleaved", "logDecInterleaved", "logAlternate",
];

export type SegmentStore = "noStore" | "store" | "storeStart" | "storeEnd";
const SEGMENT_STORES: readonly SegmentStore[] = ["noStore", "store", "storeStart", "storeEnd"];

export type AmplMode = "any" | "VC" | "CC" | "IDensity";
const AMPL_MODES: readonly AmplMode[] = ["any", "VC", "CC", "IDensity"];

/** A stimulus segment as stored (StimSegmentRecord). Levels are in the channel's DAC unit, durations in seconds. */
export interface StimSegment {
  index: number;
  class: SegmentClass | null;
  classCode: number;
  store: SegmentStore | null;
  voltage: number;
  voltageIncMode: IncrementMode | null;
  voltageSource: number;
  deltaVFactor: number;
  deltaVIncrement: number;
  duration: number;
  durationIncMode: IncrementMode | null;
  durationSource: number;
  deltaTFactor: number;
  deltaTIncrement: number;
}

/** A stimulus channel as stored (ChannelRecord). */
export interface StimChannel {
  index: number;
  linkedChannel: number;
  adcChannel: number;
  adcMode: number;
  doWrite: boolean;
  amplMode: AmplMode | null;
  dacChannel: number;
  dacMode: number;
  dacUnit: string;
  yUnit: string;
  holding: number;
  /** chStimToDacID, a bit set: bit 0 stim scale, bit 1 relative to Vmemb, bit 2 file template, ... */
  stimToDacId: number;
  segments: StimSegment[];
}

/** A stimulation, one stimulus template (StimulationRecord). */
export interface Stimulation {
  /** 1-based, as SwStimCount counts. */
  index: number;
  entryName: string;
  fileName: string;
  dataStartSegment: number;
  dataStartTime: number;
  sampleInterval: number;
  sweepInterval: number;
  numberSweeps: number;
  numberLeaks: number;
  numberAverages: number;
  actualAdcChannels: number;
  actualDacChannels: number;
  isGapFree: boolean;
  channels: StimChannel[];
}

export interface StimTree {
  versionName: string;
  stimulations: Stimulation[];
}

// StimFile_v9.txt offsets.
const Ro = { VersionName: 8 } as const;
const St = {
  EntryName: 4, FileName: 36, DataStartSegment: 100, DataStartTime: 104, SampleInterval: 112, SweepInterval: 120,
  NumberSweeps: 144, NumberLeaks: 148, NumberAverages: 152, ActualAdcChannels: 156, ActualDacChannels: 160,
  IsGapFree: 240,
} as const;
const Ch = {
  LinkedChannel: 4, YUnit: 12, AdcChannel: 20, AdcMode: 22, DoWrite: 23, AmplMode: 25, DacChannel: 28, DacMode: 30,
  DacUnit: 40, Holding: 48, StimToDacID: 76,
} as const;
const Se = {
  Class: 4, StoreKind: 5, VoltageIncMode: 6, DurationIncMode: 7, Voltage: 8, VoltageSource: 16, DeltaVFactor: 20,
  DeltaVIncrement: 28, Duration: 36, DurationSource: 44, DeltaTFactor: 48, DeltaTIncrement: 56,
} as const;

function u16(r: Rec, o: number): number {
  const lo = r.u8(o), hi = r.u8(o + 1);
  if (lo === null || hi === null) return 0;
  return r.littleEndian ? lo | (hi << 8) : (lo << 8) | hi;
}

function toSegment(node: TreeNode, le: boolean, index: number): StimSegment {
  const r = new Rec(node.bytes, le);
  const cls = r.u8(Se.Class) ?? -1;
  return {
    index,
    class: SEGMENT_CLASSES[cls] ?? null,
    classCode: cls,
    store: SEGMENT_STORES[r.u8(Se.StoreKind) ?? -1] ?? null,
    voltage: r.f64(Se.Voltage) ?? NaN,
    voltageIncMode: INCREMENT_MODES[r.u8(Se.VoltageIncMode) ?? -1] ?? null,
    voltageSource: r.i32(Se.VoltageSource) ?? 0,
    deltaVFactor: r.f64(Se.DeltaVFactor) ?? NaN,
    deltaVIncrement: r.f64(Se.DeltaVIncrement) ?? NaN,
    duration: r.f64(Se.Duration) ?? NaN,
    durationIncMode: INCREMENT_MODES[r.u8(Se.DurationIncMode) ?? -1] ?? null,
    durationSource: r.i32(Se.DurationSource) ?? 0,
    deltaTFactor: r.f64(Se.DeltaTFactor) ?? NaN,
    deltaTIncrement: r.f64(Se.DeltaTIncrement) ?? NaN,
  };
}

function toChannel(node: TreeNode, le: boolean, index: number): StimChannel {
  const r = new Rec(node.bytes, le);
  return {
    index,
    linkedChannel: r.i32(Ch.LinkedChannel) ?? 0,
    adcChannel: r.i16(Ch.AdcChannel) ?? -1,
    adcMode: r.u8(Ch.AdcMode) ?? 0,
    doWrite: (r.u8(Ch.DoWrite) ?? 0) !== 0,
    amplMode: AMPL_MODES[r.u8(Ch.AmplMode) ?? -1] ?? null,
    dacChannel: r.i16(Ch.DacChannel) ?? -1,
    dacMode: r.u8(Ch.DacMode) ?? 0,
    dacUnit: r.str(Ch.DacUnit, 8),
    yUnit: r.str(Ch.YUnit, 8),
    holding: r.f64(Ch.Holding) ?? NaN,
    stimToDacId: u16(r, Ch.StimToDacID),
    segments: node.children.map((c, i) => toSegment(c, le, i + 1)),
  };
}

function toStimulation(node: TreeNode, le: boolean, index: number): Stimulation {
  const r = new Rec(node.bytes, le);
  return {
    index,
    entryName: r.str(St.EntryName, 32),
    fileName: r.str(St.FileName, 32),
    dataStartSegment: r.i32(St.DataStartSegment) ?? 0,
    dataStartTime: r.f64(St.DataStartTime) ?? 0,
    sampleInterval: r.f64(St.SampleInterval) ?? NaN,
    sweepInterval: r.f64(St.SweepInterval) ?? NaN,
    numberSweeps: r.i32(St.NumberSweeps) ?? 0,
    numberLeaks: r.i32(St.NumberLeaks) ?? 0,
    numberAverages: r.i32(St.NumberAverages) ?? 0,
    actualAdcChannels: r.i32(St.ActualAdcChannels) ?? 0,
    actualDacChannels: r.i32(St.ActualDacChannels) ?? 0,
    isGapFree: (r.u8(St.IsGapFree) ?? 0) !== 0,
    channels: node.children.map((c, i) => toChannel(c, le, i + 1)),
  };
}

/** Parse a .pgf tree's bytes. */
export function parseStimTree(bytes: Uint8Array): StimTree {
  const { root, littleEndian } = parseTree(bytes);
  const r = new Rec(root.bytes, littleEndian);
  return {
    versionName: r.str(Ro.VersionName, 32),
    stimulations: root.children.map((c, i) => toStimulation(c, littleEndian, i + 1)),
  };
}

/** Read a bundle's stimulus tree, or null when the bundle holds none. */
export async function readStimTree(file: HekaFile): Promise<StimTree | null> {
  const pgf = file.items.find((it) => it.extension.toLowerCase() === ".pgf");
  if (!pgf) return null;
  return parseStimTree(await file.source.read(pgf.start, pgf.length));
}

/** The stimulation a sweep was recorded with: SwStimCount, 1-based. Null when it is out of range. */
export function stimulationOf(tree: StimTree, sweep: HekaSweep): Stimulation | null {
  return tree.stimulations[sweep.stimCount - 1] ?? null;
}

// ---------------------------------------------------------------------------
// A sweep's stimulus
//
// What PatchMaster outputs on a channel for one sweep, from the stored template. The rules and where each comes from
// (PatchMaster manual v2x92, June 2023, "PM" below; checked on recordings where said):
//
// - A segment's level is its stored value (source 0), the channel's holding (source 1), or a PGF parameter p1-p10
//   (sources 2 and up; PM, "Voltage ... val, hold, p1-p10"). Parameters are not resolved here: such a segment is
//   refused. The channel's holding equals the trace's TrHolding in all 507 sweeps compared (2026-12-08).
// - With chStimToDacID bit 1 ("relative to V-memb"), a stored value is added to the channel's holding (PM; IPFX and
//   load-heka-python do the same). A level taken from the holding is the holding alone.
// - A ramp runs from the level the segment before it ended at to its own level (PM: "from the amplitude of the previous
//   segment to the amplitude of this segment"); a first segment's ramp starts at the holding. Checked on the OCVM
//   series of 20220729a: V-mon follows 100 mV -> -200 mV ramps to within 1.2 mV.
// - Constant and continuous segments hold their level. Sine, square and chirp segments are refused.
// - A segment's level and duration may change from sweep to sweep. PM: the values are worked out in logical order,
//   value i = value + (i - 1) x increment when the factor is 1; then the increment mode puts them in output order
//   (increase 1,2,3...; decrease n...1; alternate first, last, second, penultimate ...). HEKA does not say which mode
//   code uses which formula when the factor is not 1, nor the interleaved order for any number of sweeps; the published
//   readers disagree. Those are refused when they change a value. With increment 0 and factor 1 the mode does not
//   matter. One case is read from the recordings instead: a log increase from a base of 0 (see sweepValue), the Kv
//   protocols' doubling intervals, whose trace lengths give every duration.
// - The trace holds the segments from stDataStartSegment (counted from 0: a value of 0 and the first segment stored
//   matched the length of all 1,731 traces checked), less stDataStartTime, leaving out segments not stored (PM: "Not
//   Stored", "First Sweep" and "Last Sweep" segments are output but not stored). A trace may be shorter than the
//   template: a recording stopped early, or 20220209b series 4 (5,000,000 points of a 300.01 s template).
// - Units: a voltage-clamp level is in volts. PM: a current-clamp level is "relative to 1 nA", so it is multiplied by
//   1e-9 to give amperes, and so is the holding. Checked on 1,477 current-clamp sweeps against their current monitor
//   (hekaStim.data.test.ts), where the amplifier did not clip.

export interface SweepSegment {
  index: number;
  class: SegmentClass | null;
  /** Level at the segment's start and end, SI units; equal unless a ramp. NaN when refused. */
  from: number;
  to: number;
  duration: number;
  /** Seconds from the trace's first sample to the segment's start; null when the segment is not in the trace. */
  traceStart: number | null;
}

export interface SweepStimulus {
  stimulation: Stimulation;
  channel: StimChannel;
  /** 1-based sweep number within the series, as recorded. */
  sweep: number;
  /** "V" or "A". */
  unit: string;
  holding: number;
  segments: SweepSegment[];
  /** Seconds of stimulus the trace holds, by the template. */
  storedDuration: number;
  /** Why something could not be built; empty when every segment is known. */
  refused: string[];
}

function outputToLogical(mode: IncrementMode | null, k: number, n: number): number | null {
  switch (mode) {
    case "inc": return k;
    case "dec": return n + 1 - k;
    case "alternate": return k % 2 === 1 ? (k + 1) / 2 : n + 1 - k / 2;
    default: return null;
  }
}

function sweepValue(
  base: number, inc: number, factor: number, mode: IncrementMode | null, k: number, n: number, what: string,
  refused: string[],
): number {
  if (inc === 0 && factor === 1) return base;
  // Log increase from a base of 0 (the lab's Kv recovery and inactivation protocols, VCK_rec and VCK_inact): sweep 1
  // gets 0, sweep k gets increment x factor^(k-2). Read from the recordings, where each trace's length gives the
  // segment's duration: 0, 2, 4, 8 ... 512 ms for increment 2 ms and factor 2 in every such series of 2018 and 2020.
  // From another base the two readings, (base + inc) x factor^(k-2) and base + inc x factor^(k-2), part, and no
  // recording on hand tells them apart: refused below.
  if (mode === "logInc" && base === 0 && factor > 0) return k === 1 ? 0 : inc * factor ** (k - 2);
  if (factor !== 1) {
    refused.push(`${what}: factor ${factor} (HEKA does not say which formula mode "${mode}" uses)`);
    return NaN;
  }
  const i = outputToLogical(mode, k, n);
  if (i === null) {
    refused.push(`${what}: increment mode "${mode}" (its order is not documented)`);
    return NaN;
  }
  return base + (i - 1) * inc;
}

/**
 * The stimulus of one sweep on one channel of its stimulation. `sweep` is 1-based within the series as recorded;
 * `channel` is 1-based within the stimulation (default 1).
 */
export function sweepStimulus(stimulation: Stimulation, sweep: number, channel = 1): SweepStimulus {
  const ch = stimulation.channels[channel - 1];
  if (!ch) throw new Error(`Stimulation "${stimulation.entryName}" has no channel ${channel}`);
  const cc = ch.amplMode === "CC" || ch.dacUnit === "A";
  const scale = cc ? 1e-9 : 1;
  const refused: string[] = [];
  const n = Math.max(stimulation.numberSweeps, sweep);
  const relative = (ch.stimToDacId & 2) !== 0;
  const holding = ch.holding * scale;
  const segments: SweepSegment[] = [];
  let level = holding;
  let traceTime = -stimulation.dataStartTime;
  let storedDuration = 0;
  for (const sg of ch.segments) {
    const what = `segment ${sg.index}`;
    let to: number;
    if (sg.voltageSource === 1) to = holding;
    else if (sg.voltageSource === 0) {
      const v = sweepValue(sg.voltage, sg.deltaVIncrement, sg.deltaVFactor, sg.voltageIncMode, sweep, n, `${what} level`, refused);
      to = v * scale + (relative ? holding : 0);
    } else {
      refused.push(`${what} level: from PGF parameter p${sg.voltageSource - 1} (not read)`);
      to = NaN;
    }
    let duration: number;
    if (sg.durationSource === 0) {
      duration = sweepValue(sg.duration, sg.deltaTIncrement, sg.deltaTFactor, sg.durationIncMode, sweep, n, `${what} duration`, refused);
    } else {
      refused.push(`${what} duration: from source ${sg.durationSource} (not read)`);
      duration = NaN;
    }
    let from = to;
    if (sg.class === "ramp") from = level;
    else if (sg.class !== "constant" && sg.class !== "continuous") {
      refused.push(`${what}: a ${sg.class ?? `class ${sg.classCode}`} segment is not drawn`);
      from = to = NaN;
    }
    const stored = sg.index - 1 >= stimulation.dataStartSegment && sg.store === "store";
    let traceStart: number | null = null;
    if (stored) {
      traceStart = Math.max(0, traceTime);
      storedDuration += Math.max(0, Math.min(duration, traceTime + duration));
      traceTime += duration;
    }
    segments.push({ index: sg.index, class: sg.class, from, to, duration, traceStart });
    level = to;
  }
  return { stimulation, channel: ch, sweep, unit: cc ? "A" : "V", holding, segments, storedDuration, refused };
}

/**
 * The stimulus as samples on a trace's time base: `points` samples `dt` apart from the trace's first sample. NaN where
 * a segment was refused; past the template's end, the level the last segment ended at.
 */
export function stimulusSamples(stim: SweepStimulus, dt: number, points: number): Float64Array {
  const out = new Float64Array(points).fill(NaN);
  let last = NaN;
  for (const sg of stim.segments) {
    if (sg.traceStart === null) continue;
    const i0 = Math.max(0, Math.round(sg.traceStart / dt));
    const i1 = Math.min(points, Math.round((sg.traceStart + sg.duration) / dt));
    for (let i = i0; i < i1; i++) {
      out[i] = sg.from === sg.to ? sg.to : sg.from + ((sg.to - sg.from) * (i - i0 + 1)) / (i1 - i0);
    }
    last = sg.to;
    if (i1 >= points) return out;
  }
  const end = Math.round(stim.storedDuration / dt);
  for (let i = Math.max(0, end); i < points; i++) out[i] = last;
  return out;
}

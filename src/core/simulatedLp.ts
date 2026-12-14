// A simulated loose-patch recording, written as a PatchMaster bundle (.dat) so it goes through the same reader a
// person's file does (ADR 37ed, part 3; ADR 42bc uses it for the tour's pictures). Nothing in it was recorded: the
// current is noise with action currents put in at times this module chooses, and it returns those times, so what a
// detector finds can be compared with what is there.
//
// Each series is one gap-free sweep of one trace (Imon, on-cell, int16), as the lab's loose-patch recordings are.
// The event is biphasic: a fast inward spike, then a slower outward lobe a third its size. Firing comes in bursts
// with quiet stretches between, so a review grid shows clean events, events close together and stretches of none.
// Each series also holds a few artifacts (Tony, 2026-12-14): things that cross the thresholds and are not action
// currents, each of a shape of its own (ARTIFACTS, below), most of them the one-sample glitches the lab's reviewers
// turn down. They are what a person reviewing turns down, and they
// stand apart from the cloud in amplitude against width. They are not in the list of events: the truth names them
// apart, with their kind.
//
// In the second series the events get smaller, wider and further apart as the series goes on (Tony, 2026-12-14),
// as a cell's do when a recording runs down: DRIFT, below. So amplitude, width and interval against time have
// something to show, and the last events of the series are near the thresholds.

import { patchmasterTimeFromClock } from "./heka.ts";
import { BUNDLE_HEADER_SIZE, bundleHeader } from "./hekaRecover.ts";
import { serializeTree, type Tree, type TreeNode } from "./hekaTree.ts";

export interface SimulatedLpOptions {
  /** Seconds per series. */
  seriesSeconds?: number[];
  /** Seconds between the end of one series and the start of the next. */
  gapSeconds?: number;
  /** Samples per second. */
  rate?: number;
  /** Starts the random numbers; the same seed gives the same bytes. */
  seed?: number;
  /** The acquisition computer's clock at the first sample, "YYYY-MM-DDTHH:MM:SS". */
  start?: string;
  label?: string;
}

export interface SimulatedEvent {
  time_s: number;
  /** The inward spike's size (A, positive). */
  amplitude_A: number;
  /** How much slower the event is than the usual one: 1 in a series that does not drift. */
  widening: number;
}

/**
 * How the second series' events change from its start to its end, in a straight line: the size falls to this
 * fraction of what it would have been, the whole event (spike and lobe) is stretched in time by `width`, and the
 * intervals between events, within a burst and between bursts, by `interval`: the cell fires more slowly.
 */
export const DRIFT = { series: 2, amplitude: 0.6, width: 1.8, interval: 3 } as const;

/**
 * The artifacts, each as the current it adds (A) at time t (s) from its start; `size` is 0 to 1, drawn for each one.
 * None has the action current's shape, a fast inward spike with a slower outward lobe a third its size.
 *
 * The glitches are what the lab's turned-down events mostly are. The 065 session looked at 367 of them in four
 * reviewed cells (2026-12-14; descriptions only, no recorded waveform is here): about nine in ten in a good cell are
 * a drop of one sample, sometimes two, back on baseline at the next, with no trough, lobe, step or ringing; the
 * median about the size of an event and the top quarter 2 to 8 times that; about 1 in 20 with a smaller upward
 * point just before; some upward; a few as two or three a few ms apart. (The rest there were noise crossings just
 * over threshold, which the noise here makes by itself.)
 *   glitch          one sample far inward, about an event's size once the peak's smoothing has halved it
 *   large glitch    the same, 2 to 8 times an event's size: the needles that stand above everything on the trace
 *   two-sample glitch   two samples inward
 *   glitch after an upward point   a smaller outward sample, then the drop
 *   upward glitch   one sample outward
 *   glitch pair     two or three glitches a few ms apart
 * The other four are general kinds, drawn by hand; those four cells showed none of them:
 *   slow bump       inward only, up in a third of a ms and back over a few: a synaptic current or a seal that gave
 *   step            the baseline jumps inward and creeps back over several ms: the pipette or the seal moved
 *   outward first   a sharp outward deflection before a small inward one, and no lobe after: reversed polarity
 *   ringing         a few ms of oscillation that dies away: pickup, a tap on the table
 */
const SAMPLE = 0.00005; // the glitches are one sample long at 20 kHz, and as long at any other rate
const one = (t: number, from = 0, samples = 1) => t >= from - 1e-9 && t < from + samples * SAMPLE - 1e-9;
export const ARTIFACTS = {
  glitch: (t: number, size: number) => (one(t) ? -(115 + 90 * size) * 1e-12 : 0),
  "large glitch": (t: number, size: number) => (one(t) ? -(220 + 480 * size) * 1e-12 : 0),
  "two-sample glitch": (t: number, size: number) => (one(t, 0, 2) ? -(90 + 120 * size) * 1e-12 : 0),
  "glitch after an upward point": (t: number, size: number) => (one(t, -SAMPLE) ? (40 + 40 * size) * 1e-12 : one(t) ? -(100 + 150 * size) * 1e-12 : 0),
  "upward glitch": (t: number, size: number) => (one(t) ? (150 + 200 * size) * 1e-12 : 0),
  "glitch pair": (t: number, size: number) => (one(t) || one(t, 0.003) || (size > 0.5 && one(t, 0.0055)) ? -(120 + 90 * size) * 1e-12 : 0),
  "slow bump": (t: number, size: number) => (t < 0 ? 0 : -(110 + 60 * size) * 1e-12 * (1 - Math.exp(-t / 0.0003)) * Math.exp(-t / 0.001)),
  step: (t: number, size: number) => (t < 0 ? 0 : -(100 + 50 * size) * 1e-12 * (1 - Math.exp(-t / 0.00015)) * Math.exp(-t / 0.003)),
  "outward first": (t: number, size: number) => (110 + 50 * size) * 1e-12 * Math.exp(-(((t + 0.0006) / 0.0003) ** 2)) - 90e-12 * Math.exp(-((t / 0.0004) ** 2)),
  ringing: (t: number, size: number) => (t < 0 ? 0 : -(130 + 60 * size) * 1e-12 * Math.cos(2 * Math.PI * 900 * t) * Math.exp(-t / 0.0025) * (1 - Math.exp(-t / 0.0001))),
} as const;
export type ArtifactKind = keyof typeof ARTIFACTS;
/** The kinds seen in the lab's turned-down events; the others are general kinds. */
export const GLITCHES: ArtifactKind[] = ["glitch", "large glitch", "two-sample glitch", "glitch after an upward point", "upward glitch", "glitch pair"];

export interface SimulatedArtifact {
  time_s: number;
  kind: ArtifactKind;
  /** 0 to 1: where in its kind's range of sizes this one is. */
  size: number;
}

export interface SimulatedLp {
  /** The whole .dat bundle. */
  bytes: Uint8Array;
  /** What was put in, per series: each event's peak time from the series' start (s) and its inward size (A, positive). */
  truth: { series: number; start: string; duration_s: number; events: SimulatedEvent[]; artifacts: SimulatedArtifact[] }[];
  rate: number;
  noiseSd_A: number;
}

const LE = true;
/** Amperes per int16 count: 0.1 pA. */
const SCALER = 1e-13;
const NOISE_SD_A = 4e-12;

/** Park-Miller, so a seed gives the same recording everywhere. */
function random(seed: number) {
  let s = seed % 2147483647 || 1;
  const uniform = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const normal = () => Math.sqrt(-2 * Math.log(uniform() || 1e-12)) * Math.cos(2 * Math.PI * uniform());
  return { uniform, normal };
}

const rec = (size: number, set: (v: DataView, b: Uint8Array) => void = () => {}): Uint8Array => {
  const b = new Uint8Array(size);
  set(new DataView(b.buffer), b);
  return b;
};
const node = (level: number, bytes: Uint8Array, children: TreeNode[] = []): TreeNode => ({ level, bytes, children });
const text = (b: Uint8Array, o: number, s: string) => b.set(new TextEncoder().encode(s), o);

/** Event times of one series: bursts of 3 to 12 events 60 to 400 ms apart, with 2 to 9 s of quiet between. */
function eventTimes(duration: number, r: ReturnType<typeof random>, slowing = 1): number[] {
  const out: number[] = [];
  // every interval is stretched by a factor that grows in a straight line from 1 at the start to `slowing` at the end
  const stretch = (t: number) => 1 + (slowing - 1) * (t / duration);
  let t = 1 + 2 * r.uniform();
  while (t < duration - 1) {
    const n = 3 + Math.floor(10 * r.uniform());
    for (let i = 0; i < n && t < duration - 1; i++) {
      out.push(t);
      t += (0.06 + 0.34 * r.uniform()) * stretch(t);
    }
    t += (2 + 7 * r.uniform()) * stretch(t);
  }
  return out;
}

export function simulatedLp(options: SimulatedLpOptions = {}): SimulatedLp {
  const rate = options.rate ?? 20000;
  const lengths = options.seriesSeconds ?? [120, 90];
  const gap = options.gapSeconds ?? 12;
  const label = options.label ?? "LP simulated";
  const r = random(options.seed ?? 20261213);
  const odd = random((options.seed ?? 20261213) + 7919);
  const dt = 1 / rate;
  const t0 = patchmasterTimeFromClock(options.start ?? "2026-01-01T12:00:00");

  const truth: SimulatedLp["truth"] = [];
  const chunks: Int16Array[] = [];
  const series: TreeNode[] = [];
  const stims: TreeNode[] = [];
  let offset = BUNDLE_HEADER_SIZE;
  let start = 0;
  lengths.forEach((seconds, k) => {
    const n = Math.round(seconds * rate);
    const y = new Float64Array(n);
    // noise: white, smoothed a little as an amplifier's filter does, on a baseline that wanders slowly
    let smooth = 0;
    let drift = 0;
    for (let i = 0; i < n; i++) {
      smooth += 0.45 * (r.normal() * NOISE_SD_A * 1.6 - smooth);
      drift += 0.0002 * (r.normal() * 30e-12 - drift);
      y[i] = smooth + drift - 5e-12;
    }
    const drifts = k + 1 === DRIFT.series;
    const events: SimulatedEvent[] = eventTimes(seconds, r, drifts ? DRIFT.interval : 1).map((time) => {
      const along = drifts ? time / seconds : 0; // 0 at the series' start, 1 at its end
      return { time_s: Math.round(time * rate) / rate, amplitude_A: (60 + 50 * r.uniform()) * 1e-12 * (1 + along * (DRIFT.amplitude - 1)), widening: 1 + along * (DRIFT.width - 1) };
    });
    // The artifacts, about one for every 12 events and most of them glitches, as in the lab's cells: every kind
    // of glitch, then two of the four general kinds (the first two in odd series, the other two in even ones), then
    // more plain and large glitches. Each is put in a quiet stretch, at least 60 ms from any event and from each
    // other, by random numbers of their own, so the events are what they would be with no artifacts.
    const general = (Object.keys(ARTIFACTS) as ArtifactKind[]).filter((x) => !GLITCHES.includes(x));
    const kinds: ArtifactKind[] = [...GLITCHES, ...general.slice(k % 2 ? 2 : 0, k % 2 ? 4 : 2)];
    const artifacts: SimulatedArtifact[] = [];
    const want = Math.max(kinds.length, Math.round(events.length / 12));
    for (let tries = 0; artifacts.length < want && tries < 5000; tries++) {
      const time = Math.round((1 + odd.uniform() * (seconds - 2)) * rate) / rate;
      const size = odd.uniform();
      if (events.some((e) => Math.abs(e.time_s - time) < 0.06) || artifacts.some((x) => Math.abs(x.time_s - time) < 0.06)) continue;
      const j = artifacts.length;
      artifacts.push({ time_s: time, kind: j < kinds.length ? kinds[j] : j % 2 ? "glitch" : "large glitch", size });
    }
    artifacts.sort((p, q) => p.time_s - q.time_s);
    for (const x of artifacts) {
      const at = Math.round(x.time_s * rate);
      const shape = ARTIFACTS[x.kind];
      for (let i = Math.max(0, at - Math.round(0.003 * rate)); i < Math.min(n, at + Math.round(0.03 * rate)); i++) y[i] += shape((i - at) * dt, x.size);
    }
    for (const e of events) {
      const at = Math.round(e.time_s * rate);
      const w1 = 0.00022 * e.widening; // the inward spike's width, s
      const w2 = 0.0007 * e.widening; // the outward lobe's
      for (let i = Math.max(0, at - Math.round(0.002 * e.widening * rate)); i < Math.min(n, at + Math.round(0.006 * e.widening * rate)); i++) {
        const t = (i - at) * dt;
        y[i] += -e.amplitude_A * Math.exp(-((t / w1) ** 2)) + 0.33 * e.amplitude_A * Math.exp(-(((t - 0.0011 * e.widening) / w2) ** 2));
      }
    }
    const raw = new Int16Array(n);
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 0; i < n; i++) {
      raw[i] = Math.max(-32768, Math.min(32767, Math.round(y[i] / SCALER)));
      if (raw[i] < lo) lo = raw[i];
      if (raw[i] > hi) hi = raw[i];
    }
    chunks.push(raw);
    const time = t0 + start;
    const trace = rec(512, (v, b) => {
      text(b, 4, "Imon-1");
      v.setInt32(40, offset, LE);
      v.setInt32(44, n, LE);
      b[68] = 1; // on cell
      b[69] = 1; // amplifier 1
      b[70] = 0; // int16
      v.setFloat64(72, SCALER, LE);
      text(b, 96, "A");
      v.setFloat64(104, dt, LE);
      text(b, 120, "s");
      v.setFloat64(144, 2900, LE);
      v.setFloat64(224, lo * SCALER, LE);
      v.setFloat64(232, hi * SCALER, LE);
    });
    offset += 2 * n;
    const sweep = rec(352, (v) => {
      v.setInt32(40, k + 1, LE);
      v.setInt32(44, 1, LE);
      v.setFloat64(48, time, LE);
      v.setFloat64(56, 100 + start, LE);
    });
    const se = rec(1728, (v, b) => {
      text(b, 4, label);
      text(b, 36, "simulated by cerebro: not a recording");
      v.setInt32(116, k + 1, LE);
      v.setInt32(120, 1, LE);
      v.setInt32(128, k + 1, LE);
      v.setFloat64(136, time, LE);
    });
    series.push(node(2, se, [node(3, sweep, [node(4, trace)])]));
    // the stimulus: one voltage-clamp channel held at 0 for the whole sweep
    const segment = rec(80, (v) => {
      v.setUint8(5, 1);
      v.setUint8(7, 5);
      v.setFloat64(20, 1, LE);
      v.setFloat64(36, seconds, LE);
      v.setFloat64(48, 1, LE);
    });
    const channel = rec(400, (v, b) => {
      text(b, 12, "A");
      v.setUint8(25, 1);
      text(b, 40, "V");
      v.setUint16(76, 1, LE);
    });
    const stimulation = rec(248, (v, b) => {
      text(b, 4, label);
      v.setFloat64(112, dt, LE);
      v.setInt32(144, 1, LE);
      v.setInt32(156, 1, LE);
      v.setInt32(160, 1, LE);
      v.setUint8(240, 1);
    });
    stims.push(node(1, stimulation, [node(2, channel, [node(3, segment)])]));
    truth.push({
      series: k + 1,
      start: new Date(Date.parse((options.start ?? "2026-01-01T12:00:00") + "Z") + start * 1000).toISOString().slice(0, 19).replace("T", " "),
      duration_s: n * dt,
      events,
      artifacts,
    });
    start += seconds + gap;
  });

  const version = "v2x90.2, simulated";
  const group = rec(144, (_v, b) => text(b, 4, "simulated"));
  const pul: Tree = { littleEndian: LE, sizes: [640, 144, 1728, 352, 512], root: node(0, rec(640, (_v, b) => text(b, 8, version)), [node(1, group, series)]) };
  const pgf: Tree = { littleEndian: LE, sizes: [584, 248, 400, 80], root: node(0, rec(584, (_v, b) => text(b, 8, version)), stims) };
  const pulBytes = serializeTree(pul);
  const pgfBytes = serializeTree(pgf);
  const dataLength = offset - BUNDLE_HEADER_SIZE;
  const plain = rec(BUNDLE_HEADER_SIZE, (v, b) => {
    text(b, 8, version);
    v.setFloat64(40, t0, LE);
  });
  const header = bundleHeader(plain, {
    ".dat": { start: BUNDLE_HEADER_SIZE, length: dataLength },
    ".pul": { start: offset, length: pulBytes.length },
    ".pgf": { start: offset + pulBytes.length, length: pgfBytes.length },
  }, LE);
  const bytes = new Uint8Array(offset + pulBytes.length + pgfBytes.length);
  bytes.set(header, 0);
  let at = BUNDLE_HEADER_SIZE;
  for (const c of chunks) {
    bytes.set(new Uint8Array(c.buffer, c.byteOffset, c.byteLength), at);
    at += c.byteLength;
  }
  bytes.set(pulBytes, at);
  bytes.set(pgfBytes, at + pulBytes.length);
  return { bytes, truth, rate, noiseSd_A: NOISE_SD_A };
}

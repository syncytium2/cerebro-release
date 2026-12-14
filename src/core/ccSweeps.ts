// Sweeps of current-clamp (and other intracellular) recordings in cerebro's sweep format, docs/cc-sweeps.md:
// a JSON file that says what every sweep is, and a file of float32 samples. tools/nwb_icephys.py writes it from NWB.
//
// The samples are the numbers the source file stored, before its conversion factor. Nothing here corrects them:
// a series carries its file's unit and conversion, a sweep carries the flags the exporter raised, and the person
// looking decides. `scaled` applies the file's conversion only when asked.

import type { AmpSetting } from "./ampSettings.ts";

export const CC_FORMAT = "cerebro.cc-sweeps/1";

export interface CcSeries {
  name: string;
  /** The NWB type the file gave it, e.g. "CurrentClampSeries". */
  type: string;
  unit: string;
  conversion: number;
  offset: number;
  /** Samples per second. */
  rate: number | null;
  startingTime: number | null;
  n: number;
  /** How the source stored it; the samples here are always float32. */
  dtype: string;
  sweepNumber: number | null;
  /** The intracellular electrode the series links to, by name. Optional: exports before 2026-11-14 lack it. */
  electrode?: string | null;
  stimulusDescription: string;
  /** The file's description: parsed JSON when it was JSON, otherwise the text. */
  description: unknown;
  /** Index of the first sample in the samples file. */
  at: number;
}

export interface CcSweepMeta {
  response: CcSeries | null;
  stimulus: CcSeries | null;
  flags: string[];
}

export interface CcManifest {
  format: string;
  tool: { name: string; version: string | null; versionDate: string | null; born: string | null; commit: string | null; line: string };
  source: { file: string; sha256: string };
  name: string;
  subject: Record<string, string>;
  sessionDescription: string;
  experimentDescription: string;
  samples: { file: string; dtype: "float32"; endian: "little"; count: number };
  sweeps: CcSweepMeta[];
  /** What the reader saw in the file as a whole and did not make a sweep of: stimuli with no response of their
   *  sweep number, entries that are not series. Optional: exports before 2026-11-14 lack it. */
  notes?: string[];
}

export interface CcSweep {
  meta: CcSweepMeta;
  /** As stored, before the file's conversion. A view of the samples file. */
  response: Float32Array | null;
  stimulus: Float32Array | null;
}

export interface CcCell {
  manifest: CcManifest;
  sweeps: CcSweep[];
  /** The amplifier's stored settings per current-clamp response (ampSettings.ts), read from an NWB file in the page;
   *  absent for an export, which does not carry them. */
  amp?: AmpSetting[];
}

const littleEndian = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;

/** Check a manifest against its samples and give each sweep views of them. Throws on any mismatch. */
export function readCcSweeps(manifest: CcManifest, samples: ArrayBuffer): CcCell {
  if (manifest.format !== CC_FORMAT) throw new Error(`not a ${CC_FORMAT} file: format is ${JSON.stringify(manifest.format)}`);
  if (manifest.samples.dtype !== "float32" || manifest.samples.endian !== "little") throw new Error("samples must be little-endian float32");
  if (!littleEndian) throw new Error("this computer is big-endian; the samples file is little-endian");
  const count = manifest.samples.count;
  if (samples.byteLength !== count * 4) {
    throw new Error(`${manifest.samples.file} has ${samples.byteLength} bytes; the manifest says ${count} float32 samples (${count * 4} bytes)`);
  }
  const all = new Float32Array(samples);
  const view = (s: CcSeries | null, i: number, role: string): Float32Array | null => {
    if (!s) return null;
    if (!(Number.isInteger(s.at) && Number.isInteger(s.n) && s.at >= 0 && s.n >= 0 && s.at + s.n <= count)) {
      throw new Error(`sweep ${i} ${role} (${s.name}) runs past the samples: at ${s.at}, n ${s.n}, of ${count}`);
    }
    return all.subarray(s.at, s.at + s.n);
  };
  const sweeps = manifest.sweeps.map((meta, i) => ({ meta, response: view(meta.response, i, "response"), stimulus: view(meta.stimulus, i, "stimulus") }));
  return { manifest, sweeps };
}

/** The values in the file's own SI unit, by its conversion and offset (NWB: value = data * conversion + offset). */
export function scaled(s: CcSeries, raw: Float32Array): Float32Array {
  const out = new Float32Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw[i] * s.conversion + s.offset;
  return out;
}

/** The protocol named in the series' description, when the file gave one. */
export function protocolOf(s: CcSeries | null): string | null {
  const d = s?.description;
  if (d && typeof d === "object" && "protocol" in d && typeof (d as { protocol: unknown }).protocol === "string") {
    return (d as { protocol: string }).protocol;
  }
  return null;
}

/** Free-text comments written into the series' description, as the file has them. */
export function commentsOf(s: CcSeries | null): string[] {
  const d = s?.description;
  if (d && typeof d === "object" && "comments" in d) {
    const c = (d as { comments: unknown }).comments;
    if (Array.isArray(c)) return c.map(String);
    if (typeof c === "string") return [c];
  }
  return [];
}

// ---------------------------------------------------------------------------
// The exporter's flags (tools/nwb_icephys.py, flags_for), so a file read in the browser is flagged the same way.

const CURRENT_CLAMP = new Set(["CurrentClampSeries", "IZeroClampSeries"]);
/** Responses recorded against a command, so a missing stimulus is worth a flag (I=0 has none by design). */
const COMMANDED = new Set(["CurrentClampSeries", "VoltageClampSeries"]);
const VOLT_SCALES = [1, 1e-3, 1e-6];
const AMP_SCALES = [1, 1e-9, 1e-12];
// Files store the conversion as float32 as often as float64 (DANDI 001893: 0.0010000000474974513), so 1e-6 relative.
const near = (x: number, scales: number[]) => scales.some((s) => Math.abs(x - s) <= 1e-6 * s);
const g = (x: number) => {
  // Python's %g for the values met here
  const s = x.toPrecision(6);
  return String(Number(s)).replace(/e([+-])(\d)$/, "e$10$2");
};

/** A current-clamp response (CurrentClampSeries or IZeroClampSeries): the only kind the page draws and measures. */
export const isCurrentClamp = (s: CcSeries | null | undefined): boolean => !!s && CURRENT_CLAMP.has(s.type);

/** At most about this many samples, evenly spaced, decide whether a voltage's size is plausible. */
const PROBE = 10000;

/** The median size of a series' finite values in the file's own unit, from every k-th sample from the first
 *  (k = floor(n / PROBE), at least 1). The upper median, as tools/nwb_icephys.py takes it. */
export function medianSize(s: CcSeries, raw: Float32Array): number | null {
  const k = Math.max(1, Math.floor(raw.length / PROBE));
  const v: number[] = [];
  for (let i = 0; i < raw.length; i += k) {
    const x = Math.abs(raw[i] * s.conversion + s.offset);
    if (Number.isFinite(x)) v.push(x);
  }
  if (!v.length) return null;
  v.sort((a, b) => a - b);
  return v[Math.floor(v.length / 2)];
}

/** The largest size of a series' finite values in the file's own unit. */
export function maxSize(s: CcSeries, raw: Float32Array): number | null {
  let m = -1;
  for (let i = 0; i < raw.length; i++) {
    const x = Math.abs(raw[i] * s.conversion + s.offset);
    if (x > m && Number.isFinite(x)) m = x;
  }
  return m < 0 ? null : m;
}

/** Contradictions in a sweep's metadata, and between its metadata and its values when the samples are given.
 *  Never a correction: each is a sentence for a person to read. */
export function flagsFor(resp: CcSeries, stim: CcSeries | null, rdata?: Float32Array | null, sdata?: Float32Array | null): string[] {
  const out: string[] = [];
  const cc = CURRENT_CLAMP.has(resp.type);
  const vc = resp.type === "VoltageClampSeries";
  if (resp.type.endsWith("StimulusSeries")) out.push(`a ${resp.type} is stored under acquisition, where the responses go`);
  if (cc && resp.unit !== "volts") out.push(`response is ${resp.type} but its unit is '${resp.unit}', not volts`);
  if (cc && !near(resp.conversion, VOLT_SCALES)) out.push(`response conversion ${g(resp.conversion)} does not scale a stored voltage to volts`);
  if (vc && !near(resp.conversion, AMP_SCALES)) out.push(`response conversion ${g(resp.conversion)} does not scale a stored current to amperes`);
  if (rdata && cc && resp.unit === "volts") {
    const m = medianSize(resp, rdata);
    if (m !== null && m > 1) out.push("by the file's unit and conversion the voltage sits beyond 1 V (median size); no cell does: it looks like mV labelled volts");
  }
  if (rdata && vc && resp.unit === "amperes") {
    const m = maxSize(resp, rdata);
    if (m !== null && m > 1e-6) out.push("by the file's unit and conversion the current reaches beyond 1 µA; no patch recording does: it looks like pA or nA labelled amperes");
  }
  if (resp.rate === null) out.push("response has no sampling rate (starting_time has no rate)");
  if (stim === null) {
    if (COMMANDED.has(resp.type)) out.push("no stimulus with this sweep number");
  } else {
    if (cc && stim.type !== "CurrentClampStimulusSeries") out.push(`current-clamp response paired with a ${stim.type}`);
    if (cc && stim.unit !== "amperes") out.push(`stimulus of a current-clamp sweep has unit '${stim.unit}', not amperes`);
    if (sdata && cc && stim.unit === "amperes") {
      const m = maxSize(stim, sdata);
      if (m !== null && m > 1e-6) out.push("by the file's unit and conversion the stimulus reaches beyond 1 µA; no patch stimulus does: it looks like pA labelled amperes");
    }
    if (stim.n !== resp.n) out.push(`stimulus has ${stim.n} samples, response ${resp.n}`);
    if (stim.rate !== resp.rate) out.push(`stimulus rate ${stim.rate} differs from response rate ${resp.rate}`);
  }
  return out;
}

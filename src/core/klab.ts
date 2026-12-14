// Reading an imaging recording as interface2 exports it for the lab (`<slice_id>.klab.json`, "colonel-lab-recording"
// version 3: colonel_kernel docs/lab-recording-contract.md, branch lab-contract-v3, read 2026-12-06), for the join
// page's calcium view (ADR 636b). cerebro reads from it only what that view draws:
//
//   time                   frame times, s, on the imaging clock
//   traces.dff_production  the producer's dF/F0, frames x ROIs, column-major; NaN on a blanked frame
//   rois, target_roi       the ROI labels, and which column is the loose-patch cell
//   regions, cleaning      the protocol's regions, and the spans the producer blanked or marked onset-only
//   spikes.source, .gaps   which spike file the producer read, the offset it applied, and the gaps it was given
//
// The raw fluorescence is not decoded. Nothing here cleans, bridges or filters: the producer makes every export
// decision and a reader only checks (Tony, 2026-11-17, quoted in the contract).
//
// Two things the contract does not say, each kept in one place:
//   - the sign of spikes.source.offset_s is cerebro's own (spike-file.md: "times minus offset_s are seconds from the
//     start of that imaging recording"). interface2 confirmed it on 2026-12-06 (if2_spikes.m, db4 spike_offset_s).
//     It is in imagingToFileClock.
//   - whether a frame's time is the start, middle or end of its exposure. Nobody knows yet (asked of Tony,
//     2026-12-06). Frame i is drawn as a step from time[i] to time[i+1], as interface2 asked, and the view says the
//     convention is unconfirmed. It is in frameTime.

import { sha256 } from "./sha256.ts";

export const KLAB_FORMAT = "colonel-lab-recording";
export const KLAB_VERSION = 3;

export interface KlabSpan {
  start_s: number;
  end_s: number;
}

export interface KlabCleaning {
  method: "blank" | "onset-only" | "roi-dropped";
  /** "ALL", or the labels the entry names. */
  rois: "ALL" | string[];
  reason: string;
  /** null for roi-dropped. */
  start_s: number | null;
  end_s: number | null;
}

export interface KlabSpikeSource {
  cell: string;
  revision: number;
  file: string;
  /** Of the cerebro file's own `times`. */
  sha256: string;
  reviewed: boolean | null;
  offset_s: number;
  triggered_series: number;
}

export interface Klab {
  sliceId: string;
  cohort: string | null;
  dtNominal_s: number;
  nFrames: number;
  nRoi: number;
  /** Frame times as the file gives them, s, imaging clock. */
  time: Float64Array;
  /** ROI labels, in column order. */
  rois: string[];
  /** 0-based column of the loose-patch cell, or null. (The file's `target_roi` is 1-based.) */
  target: number | null;
  /** dF/F0, column-major: ROI k is dff.subarray(k * nFrames, (k + 1) * nFrames). */
  dff: Float32Array;
  regions: (KlabSpan & { name: string })[];
  cleaning: KlabCleaning[];
  /** null when the producer paired no spike file. */
  spikes: { n: number; gaps: KlabSpan[]; source: KlabSpikeSource } | null;
  /** The producer's run and how dF/F0 was made, as the file says. */
  provenance: { exportRun: string | null; created: string | null; dff: string | null };
  /** Things a reader should be told that do not stop the file being read. */
  warnings: string[];
}

/** Where a time on the imaging clock falls on a spike file's own axis, given the offset the producer applied. */
export function imagingToFileClock(t_s: number, offset_s: number): number {
  return t_s + offset_s;
}

/** The time a frame is drawn at, from the time the file gives it. */
export function frameTime(t_s: number): number {
  return t_s;
}

const fail = (why: string): never => {
  throw new Error(`imaging file: ${why}`);
};

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const num = (v: unknown, what: string): number => (typeof v === "number" && Number.isFinite(v) ? v : fail(`${what} is not a number`));
const str = (v: unknown, what: string): string => (typeof v === "string" ? v : fail(`${what} is not text`));

function bytesOf(b64: string, what: string): Uint8Array {
  let bin: string;
  try {
    bin = atob(b64);
  } catch {
    return fail(`${what} is not base64`);
  }
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** One of the file's arrays, its hash checked. Little-endian, as every computer this runs on is. */
function arrayOf(v: unknown, what: string, dtype: "float32" | "float64", shape: number[], warnings: string[]): Uint8Array {
  if (!isObj(v)) return fail(`${what} is missing`);
  if (v.dtype !== dtype) fail(`${what} is ${String(v.dtype)}, not ${dtype}`);
  const s = v.shape;
  if (!Array.isArray(s) || s.length !== shape.length || s.some((n, i) => n !== shape[i])) fail(`${what} has shape ${JSON.stringify(s)}, not ${JSON.stringify(shape)}`);
  if (shape.length === 2 && v.order !== undefined && v.order !== "column-major") fail(`${what} is ${String(v.order)}, not column-major`);
  const bytes = bytesOf(str(v.b64, `${what}.b64`), what);
  const want = shape.reduce((a, b) => a * b, 1) * (dtype === "float32" ? 4 : 8);
  if (bytes.length !== want) fail(`${what} holds ${bytes.length} bytes, not the ${want} its shape needs`);
  if (typeof v.sha256 === "string") {
    const h = sha256();
    h.update(bytes);
    if (h.hex() !== v.sha256.toLowerCase()) fail(`${what} does not match its hash: the file was altered or mis-read`);
  } else {
    warnings.push(`${what} carries no hash, so it could not be checked.`);
  }
  return bytes;
}

function spans(v: unknown, what: string): KlabSpan[] {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) return fail(`${what} is not a list`);
  return v.map((g, i) => {
    if (!isObj(g)) return fail(`${what}[${i}] is not an object`);
    return { start_s: num(g.start_s, `${what}[${i}].start_s`), end_s: num(g.end_s, `${what}[${i}].end_s`) };
  });
}

/** Read a parsed `.klab.json`. Throws, with the reason, on anything that is not a version 3 file that proves itself. */
export function readKlab(json: unknown): Klab {
  if (!isObj(json)) return fail("not a JSON object");
  if (json.format !== KLAB_FORMAT) fail(`its format is ${JSON.stringify(json.format)}, not "${KLAB_FORMAT}"`);
  if (json.version !== KLAB_VERSION) fail(`it is version ${JSON.stringify(json.version)}; only version ${KLAB_VERSION} is read (blanked frames as gaps)`);
  if ("exclusions" in json) fail("it carries the version 1 field `exclusions`");
  const warnings: string[] = [];
  const nFrames = num(json.n_frames, "n_frames");
  const nRoi = num(json.n_roi, "n_roi");
  if (!Number.isInteger(nFrames) || !Number.isInteger(nRoi) || nFrames < 1 || nRoi < 1) fail("n_frames and n_roi must be whole numbers above 0");
  const dtNominal_s = num(json.dt_nominal_s, "dt_nominal_s");

  const tb = arrayOf(json.time, "time", "float64", [nFrames], warnings);
  const time = new Float64Array(tb.buffer, tb.byteOffset, nFrames);
  for (let i = 0; i < nFrames; i++) {
    if (!Number.isFinite(time[i])) fail(`time[${i}] is not finite`);
    if (i > 0 && !(time[i] > time[i - 1])) fail(`time is not strictly increasing at frame ${i + 1}`);
  }

  if (!Array.isArray(json.rois) || json.rois.length !== nRoi) fail(`rois does not list ${nRoi} ROIs`);
  const rois = (json.rois as unknown[]).map((r, i) => (isObj(r) ? str(r.label, `rois[${i}].label`) : fail(`rois[${i}] is not an object`)));
  if (new Set(rois).size !== rois.length) fail("two ROIs share a label");
  let target: number | null = null;
  if (json.target_roi !== null && json.target_roi !== undefined) {
    const t = num(json.target_roi, "target_roi");
    if (!Number.isInteger(t) || t < 1 || t > nRoi) fail(`target_roi ${t} is not a column of the ${nRoi} ROIs`);
    target = t - 1;
  }

  if (!isObj(json.traces)) fail("traces is missing");
  const db = arrayOf((json.traces as Obj).dff_production, "traces.dff_production", "float32", [nFrames, nRoi], warnings);
  const dff = new Float32Array(db.buffer, db.byteOffset, nFrames * nRoi);

  const regions = spans(json.regions, "regions").map((s, i) => ({ ...s, name: str(((json.regions as unknown[])[i] as Obj).name, `regions[${i}].name`) }));

  if (!Array.isArray(json.cleaning)) fail("cleaning is missing (it is written even when empty)");
  const cleaning = (json.cleaning as unknown[]).map((c, i): KlabCleaning => {
    if (!isObj(c)) return fail(`cleaning[${i}] is not an object`);
    const method = c.method;
    if (method !== "blank" && method !== "onset-only" && method !== "roi-dropped") return fail(`cleaning[${i}] has method ${JSON.stringify(method)}; version 3 has blank, onset-only and roi-dropped`);
    const named = c.rois === "ALL" ? "ALL" : Array.isArray(c.rois) ? c.rois.map((r) => str(r, `cleaning[${i}].rois`)) : fail(`cleaning[${i}].rois is neither "ALL" nor a list`);
    const span = method === "roi-dropped";
    return {
      method, rois: named, reason: typeof c.reason === "string" ? c.reason : "",
      start_s: span ? null : num(c.start_s, `cleaning[${i}].start_s`),
      end_s: span ? null : num(c.end_s, `cleaning[${i}].end_s`),
    };
  });

  // A frame that is NaN in dF/F0 without a blank that names it: said, not refused. The view draws it as a gap either way.
  const blankOf = (k: number) => cleaning.filter((c) => c.method === "blank" && (c.rois === "ALL" || c.rois.includes(rois[k])));
  let stray = 0;
  for (let k = 0; k < nRoi; k++) {
    const blanks = blankOf(k);
    for (let i = 0; i < nFrames; i++) {
      if (!Number.isNaN(dff[k * nFrames + i])) continue;
      const t = time[i];
      if (!blanks.some((b) => t >= b.start_s! - dtNominal_s && t <= b.end_s! + dtNominal_s)) stray++;
    }
  }
  if (stray > 0) warnings.push(`${stray} frame${stray === 1 ? " is" : "s are"} empty (NaN) outside every blanked span the file lists.`);

  let spikes: Klab["spikes"] = null;
  if (json.spikes !== null && json.spikes !== undefined) {
    const s = json.spikes;
    if (!isObj(s)) return fail("spikes is not an object");
    if (s.clock !== "imaging") fail(`its spike times are on the clock ${JSON.stringify(s.clock)}, not "imaging"`);
    const src = s.source;
    if (!isObj(src)) return fail("spikes.source is missing");
    spikes = {
      n: num(s.n, "spikes.n"),
      gaps: spans(s.gaps, "spikes.gaps"),
      source: {
        cell: str(src.cell, "spikes.source.cell"),
        revision: num(src.revision, "spikes.source.revision"),
        file: typeof src.file === "string" ? src.file : "",
        sha256: str(src.sha256, "spikes.source.sha256").toLowerCase(),
        reviewed: typeof src.reviewed === "boolean" ? src.reviewed : null,
        offset_s: num(src.offset_s, "spikes.source.offset_s"),
        triggered_series: num(src.triggered_series, "spikes.source.triggered_series"),
      },
    };
  }

  const p = isObj(json.provenance) ? json.provenance : {};
  return {
    sliceId: str(json.slice_id, "slice_id"),
    cohort: typeof json.cohort === "string" ? json.cohort : null,
    dtNominal_s, nFrames, nRoi, time, rois, target, dff, regions, cleaning, spikes,
    provenance: {
      exportRun: typeof p.export_run === "string" ? p.export_run : null,
      created: typeof p.created === "string" ? p.created : null,
      dff: typeof p.dff_production === "string" ? p.dff_production : null,
    },
    warnings,
  };
}

/** What the page holds of the cell, as it would save it: enough to tell whether an imaging file was made from it. */
export interface CellAsSaved {
  cell: string;
  /** Of the event times, as the spike file hashes them. */
  sha256: string;
  n: number;
  /** The series that is t = 0. */
  zeroSeries: number | null;
  /** The imaging recordings the file would name (timeZero.imaging). */
  imaging: readonly { recording: string; triggeredSeries: number; offset_s: number }[];
  gaps: readonly KlabSpan[];
}

export interface KlabMatch {
  /** Why the calcium must not be drawn against this cell; empty when it may be. */
  refusals: string[];
  /** Things that do not move the picture but should be read. */
  notes: string[];
  /** The offset to draw with: imaging time plus this is time on the cell's axis. */
  offset_s: number;
}

const GAP_TOLERANCE_S = 1e-3;

/**
 * Whether an imaging file was made from the cell as the page holds it. A wrong cell, other events or another offset
 * would put the calcium beside events it was not exported with, shifted or not, so each is a refusal and says which.
 */
export function matchKlab(klab: Klab, cell: CellAsSaved): KlabMatch {
  const refusals: string[] = [];
  const notes: string[] = [];
  const src = klab.spikes?.source;
  if (!src) return { refusals: [`${klab.sliceId} was exported with no spike file, so nothing says where it falls on this cell's time axis.`], notes, offset_s: 0 };
  if (src.cell !== cell.cell) {
    return { refusals: [`${klab.sliceId} was exported with the spike file of ${src.cell}; this is ${cell.cell}.`], notes, offset_s: src.offset_s };
  }
  if (src.sha256 !== cell.sha256) {
    refusals.push(`${klab.sliceId} was exported with ${src.cell} revision ${src.revision} (${klab.spikes!.n} events). The events here are not those (${cell.n} events): open that revision, or export the imaging again from this one.`);
  }
  const named = cell.imaging.find((i) => i.recording === klab.sliceId);
  if (named) {
    if (named.triggeredSeries !== src.triggered_series) refusals.push(`The imaging file says ${klab.sliceId} started with series ${src.triggered_series}; this cell's pairing says series ${named.triggeredSeries}.`);
    if (Math.abs(named.offset_s - src.offset_s) > 1e-9) refusals.push(`The imaging file was shifted by ${src.offset_s} s; this cell's pairing gives ${named.offset_s} s.`);
  } else if (src.triggered_series === cell.zeroSeries && src.offset_s === 0) {
    notes.push(`This cell names no pairing with ${klab.sliceId}. The imaging file says it started with series ${src.triggered_series}, which is t = 0 here, so it is drawn from there.`);
  } else {
    refusals.push(`This cell names no pairing with ${klab.sliceId}, and the imaging file's (series ${src.triggered_series}, shifted ${src.offset_s} s) is not this cell's t = 0 (series ${cell.zeroSeries ?? "unknown"}).`);
  }
  // the gaps the producer was given, against the cell's own: a difference says one side is stale, without moving anything
  const t0 = imagingToFileClock(frameTime(klab.time[0]), src.offset_s);
  const t1 = imagingToFileClock(frameTime(klab.time[klab.nFrames - 1]), src.offset_s);
  const mine = cell.gaps.filter((g) => g.end_s > t0 && g.start_s < t1);
  const theirs = klab.spikes!.gaps.map((g) => ({ start_s: imagingToFileClock(g.start_s, src.offset_s), end_s: imagingToFileClock(g.end_s, src.offset_s) })).filter((g) => g.end_s > t0 && g.start_s < t1);
  const same = mine.length === theirs.length && mine.every((g, i) => Math.abs(g.start_s - theirs[i].start_s) < GAP_TOLERANCE_S && Math.abs(g.end_s - theirs[i].end_s) < GAP_TOLERANCE_S);
  if (!same) notes.push(`The imaging file lists ${theirs.length} gap${theirs.length === 1 ? "" : "s"} in the loose patch during the imaging; this cell has ${mine.length} there. The shading below is this cell's.`);
  return { refusals, notes, offset_s: src.offset_s };
}

/** The lowest and highest finite value of a ROI between two frames (inclusive, exclusive); null when all are empty. */
export function roiRange(klab: Klab, k: number, from: number, to: number): [number, number] | null {
  let lo = Infinity;
  let hi = -Infinity;
  const base = k * klab.nFrames;
  for (let i = Math.max(0, from); i < Math.min(klab.nFrames, to); i++) {
    const v = klab.dff[base + i];
    if (v !== v) continue;
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  return hi >= lo ? [lo, hi] : null;
}

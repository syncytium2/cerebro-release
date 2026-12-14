// NWB intracellular recordings to the sweep format (docs/cc-sweeps.md) inside the page, the same as
// tools/nwb_icephys.py writes from Python: samples as stored, the file's unit and conversion beside them, its
// contradictions as flags, stimulus and response paired by sweep_number (and, where several stimuli share one, by
// electrode). Never by name or by position.
//
// The HDF5 reading itself is given from outside (h5wasm in the page and in the tests), through the few calls below,
// so this file needs neither a browser nor Node.

import { AMP_FIELDS, type AmpSetting } from "./ampSettings.ts";
import { CC_FORMAT, flagsFor, isCurrentClamp, readCcSweeps, type CcCell, type CcManifest, type CcSeries, type CcSweepMeta } from "./ccSweeps.ts";

export interface H5Attr { value: unknown }
export interface H5Node {
  keys?: () => string[];
  get?: (name: string) => H5Node | null;
  /** h5wasm: the target of a soft link. */
  get_link?: (name: string) => string;
  attrs: Record<string, H5Attr>;
  value?: unknown;
  dtype?: unknown;
  shape?: number[] | null;
}

const text = (v: unknown): string => (v === undefined || v === null ? "" : typeof v === "string" ? v : String(v));
/** A number from an attribute or dataset that may be a scalar, a bigint, or an array of one (DANDI 001893 stores
 *  starting_time with shape [1]). */
const num = (v: unknown): number => {
  if (v !== null && typeof v === "object" && "length" in (v as ArrayLike<unknown>)) {
    const a = v as ArrayLike<unknown>;
    return a.length ? num(a[0]) : NaN;
  }
  return typeof v === "bigint" ? Number(v) : Number(v);
};
const attr = (n: H5Node | null | undefined, k: string): unknown => n?.attrs?.[k]?.value;

function dtypeName(d: unknown): string {
  // h5wasm gives struct-style codes: "<f" float32, "<d" float64, "<h" int16, ...
  const s = text(d);
  const map: Record<string, string> = { "<f": "float32", "<d": "float64", "<h": "int16", "<i": "int32", "<H": "uint16", ">f": "float32", ">d": "float64" };
  return map[s] ?? s;
}

interface Read {
  info: Omit<CcSeries, "at">;
  data: Float32Array;
  /** starting_time was given but is NaN (written as null). */
  t0NaN: boolean;
}

/** The name of the electrode a series soft-links to, or null. h5wasm's get_link takes a path from the file's root. */
function electrodeOf(root: H5Node, group: H5Node, path: string): string | null {
  try {
    if (!group.keys?.().includes("electrode")) return null;
    const t = root.get_link?.(`/${path}/electrode`);
    return typeof t === "string" && t ? t.split("/").pop() ?? null : null;
  } catch {
    return null;
  }
}

/** A series, or null when the entry is not one (a group with no `data` dataset, or a dataset). */
function seriesOf(root: H5Node, group: H5Node, path: string, name: string): Read | null {
  if (typeof group.get !== "function") return null;
  const data = group.get("data");
  if (!data || data.value === undefined) return null;
  const st = group.get("starting_time");
  const desc = text(attr(group, "description"));
  let description: unknown = desc;
  try {
    description = JSON.parse(desc);
  } catch {
    // plain text
  }
  const raw = data.value as ArrayLike<number>;
  const y = raw instanceof Float32Array ? raw : Float32Array.from(typeof raw === "object" && raw !== null ? raw : [], Number);
  const sn = attr(group, "sweep_number");
  const t0 = st ? num(st.value) : null;
  // a rate that is not a positive number (NaN, 0) is no rate: the sweep is flagged and not measured
  const rate = st && attr(st, "rate") !== undefined ? num(attr(st, "rate")) : null;
  return {
    info: {
      name,
      type: text(attr(group, "neurodata_type")),
      unit: text(attr(data, "unit")),
      conversion: attr(data, "conversion") === undefined ? 1 : num(attr(data, "conversion")),
      offset: attr(data, "offset") === undefined ? 0 : num(attr(data, "offset")),
      rate: rate === null || !(rate > 0) ? null : rate,
      startingTime: t0 === null || Number.isNaN(t0) ? null : t0,
      n: y.length,
      dtype: dtypeName(data.dtype),
      sweepNumber: sn === undefined ? null : num(sn),
      electrode: electrodeOf(root, group, path),
      stimulusDescription: text(attr(group, "stimulus_description")),
      description,
    },
    data: y,
    t0NaN: t0 !== null && Number.isNaN(t0),
  };
}

const NAMES_SHOWN = 5;
const listed = (names: string[]) => names.slice(0, NAMES_SHOWN).join(", ") + (names.length > NAMES_SHOWN ? `, and ${names.length - NAMES_SHOWN} more` : "");

/** Read an opened NWB file into a cell. `tool` and `sha256` describe what read it and what was read. */
export function cellFromNwb(root: H5Node, fileName: string, sha256: string, tool: CcManifest["tool"]): CcCell {
  const notes: string[] = [];
  const notSeries: string[] = [];
  const readGroup = (path: string): Read[] => {
    const g = root.get!(path);
    const out: Read[] = [];
    for (const k of g?.keys?.() ?? []) {
      const s = seriesOf(root, g!.get!(k)!, `${path}/${k}`, k);
      if (s) out.push(s);
      else notSeries.push(`${path}/${k}`);
    }
    return out;
  };
  const acq = readGroup("acquisition");
  const stims = new Map<number | null, Read[]>();
  for (const s of readGroup("stimulus/presentation")) {
    const list = stims.get(s.info.sweepNumber) ?? [];
    list.push(s);
    stims.set(s.info.sweepNumber, list);
  }
  acq.sort((a, b) => (a.info.sweepNumber ?? 2 ** 30) - (b.info.sweepNumber ?? 2 ** 30) || (a.info.name < b.info.name ? -1 : a.info.name > b.info.name ? 1 : 0));

  const chunks: Float32Array[] = [];
  const used = new Set<Read>();
  let at = 0;
  const place = (s: Read): CcSeries => {
    const out = { ...s.info, at };
    at += s.data.length;
    chunks.push(s.data);
    return out;
  };
  const sweeps: CcSweepMeta[] = acq.map((r) => {
    let cands = r.info.sweepNumber === null ? [] : stims.get(r.info.sweepNumber) ?? [];
    // several stimuli with one sweep number (one per electrode, in a multi-electrode file): the one on this electrode
    if (cands.length > 1 && r.info.electrode) {
      const same = cands.filter((s) => s.info.electrode === r.info.electrode);
      if (same.length === 1) cands = same;
    }
    const stim = cands.length === 1 ? cands[0] : null;
    if (stim) used.add(stim);
    const response = place(r);
    const stimulus = stim ? place(stim) : null;
    const flags = flagsFor(response, stimulus, r.data, stim?.data ?? null);
    if (cands.length > 1) flags.push(`${cands.length} stimuli share this sweep number; none paired`);
    if (r.t0NaN) flags.push("response starting_time is NaN");
    if (stim?.t0NaN) flags.push("stimulus starting_time is NaN");
    return { response, stimulus, flags };
  });
  const orphans = [...stims.values()].flat().filter((s) => !used.has(s)).map((s) => s.info.name).sort();
  if (orphans.length) notes.push(`${orphans.length} stimulus series are paired with no response, so are not shown: ${listed(orphans)}`);
  if (notSeries.length) notes.push(`${notSeries.length} entries are not series, so are not shown: ${listed(notSeries)}`);

  const subjG = root.get!("general/subject");
  const subject: Record<string, string> = {};
  for (const k of subjG?.keys?.() ?? []) subject[k] = text(subjG!.get!(k)?.value);
  const samples = new Float32Array(at);
  let o = 0;
  for (const c of chunks) {
    samples.set(c, o);
    o += c.length;
  }
  const name = fileName.replace(/\.nwb$/i, "");
  const manifest: CcManifest = {
    format: CC_FORMAT,
    tool,
    source: { file: fileName, sha256 },
    name,
    subject,
    sessionDescription: text(root.get!("session_description")?.value),
    experimentDescription: text(root.get!("general/experiment_description")?.value),
    samples: { file: `${name}.cc.f32`, dtype: "float32", endian: "little", count: at },
    sweeps,
    notes,
  };
  const cell = readCcSweeps(manifest, samples.buffer);
  // the amplifier's settings, as stored, for review (ampSettings.ts); kept beside the manifest, which matches the export
  const amp: AmpSetting[] = [];
  for (const r of acq) {
    if (!isCurrentClamp({ ...r.info, at: 0 })) continue;
    const grp = root.get!(`acquisition/${r.info.name}`);
    const values: AmpSetting["values"] = {};
    for (const f of AMP_FIELDS) {
      const d = grp?.get?.(f);
      if (d && d.value !== undefined) values[f] = num(d.value);
    }
    amp.push({ series: r.info.name, sweepNumber: r.info.sweepNumber, values });
  }
  cell.amp = amp;
  return cell;
}

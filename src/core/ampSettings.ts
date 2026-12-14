// The amplifier's own settings in current clamp, as the file stores them: the bridge balance, the capacitance
// compensation (neutralisation) and the bias (holding) current. NWB's CurrentClampSeries holds them as
// `bridge_balance` (ohms), `capacitance_compensation` (farads) and `bias_current` (amperes); most native formats store
// the same (Tony, 2026-11-15). They are shown for a person to review on import, beside the bridge cerebro measures
// (bridge.ts), and copied with every AP. Nothing here corrects them: a value that cannot be in the labelled unit is
// said to look like another unit, and the person decides. docs/cc-qc.md.

import type { CcCell } from "./ccSweeps.ts";

export type AmpField = "bridge_balance" | "capacitance_compensation" | "bias_current";
export const AMP_FIELDS: AmpField[] = ["bridge_balance", "capacitance_compensation", "bias_current"];
export const AMP_LABEL: Record<AmpField, string> = {
  bridge_balance: "bridge balance",
  capacitance_compensation: "capacitance compensation",
  bias_current: "bias current",
};
/** The unit NWB says each is stored in, and the unit a person reads it in. */
const SI: Record<AmpField, { unit: string; show: string; k: number }> = {
  bridge_balance: { unit: "ohms", show: "MΩ", k: 1e-6 },
  capacitance_compensation: { unit: "farads", show: "pF", k: 1e12 },
  bias_current: { unit: "amperes", show: "pA", k: 1e12 },
};

/** One current-clamp response's settings, as stored: undefined when the file has no such field, NaN when it says
 *  "not recorded". */
export interface AmpSetting {
  series: string;
  sweepNumber: number | null;
  values: Partial<Record<AmpField, number>>;
}

/** One setting across a record's current-clamp sweeps. */
export interface AmpFieldSummary {
  field: AmpField;
  /** Sweeps whose series has the field at all. */
  stored: number;
  /** Of those, how many are NaN (not recorded). */
  nan: number;
  /** The finite values as stored: lowest and highest, and how many distinct. */
  min: number | null;
  max: number | null;
  distinct: number;
  /** The value in the unit a person reads (MΩ, pF, pA), taking the file's unit as given; null when none is finite or
   *  when the value cannot be in that unit (then `looksLike` says what it may be). */
  shown: [number, number] | null;
  /** When the stored value cannot be in the labelled unit, what it looks like, e.g. "MΩ stored under ohms". */
  looksLike: string | null;
}

export interface AmpSummary {
  /** Current-clamp sweeps looked at. */
  sweeps: number;
  fields: AmpFieldSummary[];
  /** Sentences for the review, one per field, and one for a file that stores none. */
  lines: string[];
  /** Whether anything is there to review (a finite value, or a value that looks like the wrong unit). */
  anything: boolean;
}

/** Whether `x` (as stored) can be the setting in its labelled SI unit; if not, which unit it looks like. */
function unitCheck(f: AmpField, x: number): string | null {
  const a = Math.abs(x);
  if (a === 0) return null;
  if (f === "bridge_balance") return a < 1e4 ? "MΩ stored under ohms" : a > 1e10 ? "a value no bridge setting has" : null;
  if (f === "capacitance_compensation") return a >= 1e-3 && a <= 1e4 ? "pF stored under farads" : a > 1e-9 ? "a value no compensation setting has" : null;
  return a >= 1e-3 ? "pA stored under amperes" : a > 1e-6 ? "a value no bias current has" : null;
}

const g = (x: number) => (Math.abs(x) >= 1000 || (Math.abs(x) < 0.01 && x !== 0) ? x.toExponential(3) : String(Number(x.toPrecision(4))));

export function ampSummary(list: AmpSetting[] | undefined): AmpSummary | null {
  if (!list) return null;
  const fields = AMP_FIELDS.map((f): AmpFieldSummary => {
    const vals = list.map((s) => s.values[f]).filter((x): x is number => x !== undefined);
    const fin = vals.filter(Number.isFinite);
    const min = fin.length ? Math.min(...fin) : null;
    const max = fin.length ? Math.max(...fin) : null;
    const looks = min === null ? null : unitCheck(f, Math.abs(min) > Math.abs(max!) ? min : max!);
    return {
      field: f, stored: vals.length, nan: vals.length - fin.length, min, max, distinct: new Set(fin).size,
      shown: min === null || looks ? null : [min * SI[f].k, max! * SI[f].k],
      looksLike: looks,
    };
  });
  const lines: string[] = [];
  const n = list.length;
  if (fields.every((x) => x.stored === 0)) lines.push(`none stored: the ${n} current-clamp series carry no bridge balance, capacitance compensation or bias current`);
  else {
    for (const x of fields) {
      const name = AMP_LABEL[x.field];
      if (x.stored === 0) { lines.push(`${name}: not stored`); continue; }
      if (x.min === null) { lines.push(`${name}: not recorded (NaN on all ${x.stored})`); continue; }
      const raw = x.min === x.max ? g(x.min) : `${g(x.min)} to ${g(x.max!)}`;
      const where = x.distinct === 1 ? `on all ${x.stored - x.nan}` : `${x.distinct} values over ${x.stored - x.nan}`;
      const nan = x.nan ? `, NaN on ${x.nan}` : "";
      const u = SI[x.field];
      const read = x.shown
        ? ` = ${x.shown[0] === x.shown[1] ? g(x.shown[0]) : `${g(x.shown[0])} to ${g(x.shown[1])}`} ${u.show}`
        : x.looksLike ? `: cannot be ${u.unit}; it looks like ${x.looksLike}` : "";
      const zero = x.field === "bridge_balance" && x.min === 0 && x.max === 0 ? " (bridge off, or not recorded as 0)" : "";
      lines.push(`${name}: ${raw} as stored (${u.unit})${read}${zero}, ${where} sweeps${nan}`);
    }
  }
  return { sweeps: n, fields, lines, anything: fields.some((x) => x.min !== null) };
}

/** The stored bridge balance in MΩ, for setting beside the measured jump: taken as labelled (ohms), or, when it looks
 *  like MΩ stored under ohms, as stored, said so. Null when none is finite, or it varies across sweeps. */
export function storedBridgeMOhm(s: AmpSummary | null): { value: number; basis: string } | null {
  const b = s?.fields.find((x) => x.field === "bridge_balance");
  if (!b || b.min === null || b.distinct !== 1) return null;
  if (b.shown) return { value: b.shown[0], basis: "as stored, ohms" };
  if (b.looksLike === "MΩ stored under ohms") return { value: b.min, basis: "stored as ohms, read as MΩ (it cannot be ohms)" };
  return null;
}

/** For a copied row: each setting as stored, with its unit and what it looks like. */
export function ampFields(s: AmpSummary | null): [string, string][] {
  if (!s) return AMP_FIELDS.map((f) => [`amp_${f}_stored`, "not read (an export, not the .nwb)"]);
  return s.fields.map((x): [string, string] => {
    const key = `amp_${x.field}_stored`;
    if (x.stored === 0) return [key, "not stored"];
    if (x.min === null) return [key, "NaN (not recorded)"];
    const raw = x.min === x.max ? g(x.min) : `${g(x.min)} to ${g(x.max!)}`;
    return [key, `${raw} ${SI[x.field].unit}${x.looksLike ? ` (looks like ${x.looksLike})` : ""}`];
  });
}

/** A cell's settings, if it was read from an NWB file in the page (an export does not carry them). */
export const ampOf = (c: CcCell): AmpSummary | null => ampSummary(c.amp);

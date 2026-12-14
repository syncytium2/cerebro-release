// Detection settings as cerebro keeps them: named, readable, and saying what
// they were tuned for.
//
// The lab's .ibt files (presets.ts) are a bare dump of numbers. They carry no
// name, no units (the current-clamp preset holds volts where the others hold
// amps) and no sampling rate, although three of the settings are counts of
// points and so mean different lengths of time at 10 and 20 kHz. A third of the
// file is settings the current detector never reads. This record holds the 13
// settings the detector uses, plus what the .ibt leaves out. .ibt stays as the
// way in from Igor and the way back to it.
//
// Nothing here chooses a setting. There is still no default (see the ADR on
// detection settings): these functions describe, check and compare.

import type { DetectParams } from "./detect.ts";
import { parseIbt, writeIbt, type IbtSettings } from "./presets.ts";

export const SETTINGS_FORMAT = "cerebro-settings";
export const SETTINGS_VERSION = 1;

/** The settings the detector reads, in the order the panel shows them. */
export const PARAM_KEYS: readonly (keyof DetectParams)[] = [
  "preDerivSmooth", "derivSmooth", "derivThreshold_pA_ms", "derivMinWidth_ms", "windowSearch_ms", "sign",
  "peakThreshold_pA", "peakSmooth", "areaThreshold_pA_ms", "baseOffset_ms", "baseDuration_ms",
  "traceDuration_ms", "traceOffset_ms", "followTrough_ms",
];

/**
 * Settings cerebro added after Igor's 13. Absent means 0, which is Igor's behaviour, so settings and files written
 * before they existed read as they always did, and settings that leave them at 0 are written without them.
 */
export const OPTIONAL_KEYS: readonly (keyof DetectParams)[] = ["followTrough_ms"];

/** A setting's value, an absent optional one as 0. */
export const paramValue = (p: DetectParams, k: keyof DetectParams): number => p[k] ?? 0;

/** Whether two sets of settings detect the same way. */
export const sameParams = (a: DetectParams, b: DetectParams): boolean => PARAM_KEYS.every((k) => paramValue(a, k) === paramValue(b, k));

/** Settings counted in sample points: their meaning in time depends on the sampling rate. */
export const POINT_KEYS = ["preDerivSmooth", "derivSmooth", "peakSmooth"] as const satisfies readonly (keyof DetectParams)[];

export interface DetectionSettings {
  format: typeof SETTINGS_FORMAT;
  version: typeof SETTINGS_VERSION;
  name: string;
  note: string;
  /**
   * What the recording measures. "A": thresholds are pA and pA/ms as labelled.
   * "V": a current-clamp preset, where the same numbers are in volt-based units
   * (see presets.ts). null: not stated.
   */
  signal: "A" | "V" | null;
  /** The sample interval these were tuned at, s; null when not known (an .ibt does not say). */
  tunedSampleInterval_s: number | null;
  params: DetectParams;
  /** Where the numbers came from. */
  origin: { kind: "ibt"; file: string } | { kind: "cerebro"; basedOn: string | null };
}

/** The 13 detector settings out of anything that has them (an .ibt has more). */
export function pickParams(source: DetectParams): DetectParams {
  const keep = (k: keyof DetectParams) => !OPTIONAL_KEYS.includes(k) || (source[k] !== undefined && source[k] !== 0);
  return Object.fromEntries(PARAM_KEYS.filter(keep).map((k) => [k, source[k]])) as unknown as DetectParams;
}

/** What is wrong with a set of values, in words; empty when nothing is. */
export function validateParams(p: DetectParams): string[] {
  const errors: string[] = [];
  for (const k of PARAM_KEYS) {
    if (OPTIONAL_KEYS.includes(k) && p[k] === undefined) continue;
    if (typeof p[k] !== "number" || !Number.isFinite(p[k])) errors.push(`${k} is not a number`);
  }
  if (errors.length) return errors;
  if (p.sign !== 1 && p.sign !== -1) errors.push("sign must be 1 (outward, upward) or -1 (inward, downward)");
  for (const k of POINT_KEYS) {
    if (!Number.isInteger(p[k]) || p[k] < 0) errors.push(`${k} is a count of points: a whole number, 0 or more`);
  }
  const positive = ["derivThreshold_pA_ms", "derivMinWidth_ms", "windowSearch_ms", "baseDuration_ms", "traceDuration_ms"] as const;
  for (const k of positive) if (!(p[k] > 0)) errors.push(`${k} must be more than 0`);
  const notNegative: (keyof DetectParams)[] = ["peakThreshold_pA", "areaThreshold_pA_ms", "baseOffset_ms", "traceOffset_ms", "followTrough_ms"];
  for (const k of notNegative) if (paramValue(p, k) < 0) errors.push(`${k} cannot be negative`);
  return errors;
}

/** Settings from one of the lab's .ibt files. The file gives no rate and no units, so neither is claimed. */
export function settingsFromIbt(fileName: string, bytes: Uint8Array): DetectionSettings {
  const ibt = parseIbt(bytes);
  return {
    format: SETTINGS_FORMAT,
    version: SETTINGS_VERSION,
    name: fileName.replace(/\.ibt$/i, ""),
    note: "",
    signal: null,
    tunedSampleInterval_s: null,
    params: pickParams(ibt),
    origin: { kind: "ibt", file: fileName },
  };
}

/**
 * An .ibt file for Igor. The fields the current detector does not read are
 * filled from `template` when given (so a preset that came from an .ibt goes
 * back with its other fields untouched), otherwise with the panel's defaults.
 */
export function settingsToIbt(s: DetectionSettings, template?: IbtSettings): Uint8Array {
  const rest: Omit<IbtSettings, keyof DetectParams> = template ?? {
    derivMaxWidth_ms: 5, areaWindow_ms: 10, averageCutoff_pA: 1000, automan: 1, displayplots: 0, savewaves: 0,
    scale1: [0, 0, 0, 0], scale2: [0, 0, 0, 0], useTB: 0,
  };
  const extra = OPTIONAL_KEYS.filter((k) => paramValue(s.params, k) !== 0);
  if (extra.length) throw new Error(`"${s.name}" uses ${extra.join(", ")}, which Igor does not have, so it cannot go to an .ibt file`);
  const { followTrough_ms: _, ...igor } = s.params;
  return writeIbt({ ...rest, ...igor } as IbtSettings);
}

export function serializeSettings(s: DetectionSettings): string {
  return JSON.stringify(s, null, 2) + "\n";
}

export function parseSettings(text: string): DetectionSettings {
  const s = JSON.parse(text) as DetectionSettings;
  if (s.format !== SETTINGS_FORMAT) throw new Error(`not a settings file: format is ${JSON.stringify(s.format)}`);
  if (s.version !== SETTINGS_VERSION) throw new Error(`settings version ${s.version} is not understood (this reader knows ${SETTINGS_VERSION})`);
  if (typeof s.params !== "object" || s.params === null) throw new Error("settings file has no params");
  const errors = validateParams(s.params);
  if (errors.length) throw new Error(`settings file "${s.name}" is not usable: ${errors.join("; ")}`);
  if (s.signal !== "A" && s.signal !== "V" && s.signal !== null) throw new Error('settings file: signal must be "A", "V" or null');
  if (s.tunedSampleInterval_s !== null && !(s.tunedSampleInterval_s > 0)) throw new Error("settings file: tunedSampleInterval_s must be more than 0, or null");
  return { ...s, params: pickParams(s.params) };
}

/** The settings whose values differ, with both values. */
export function diffParams(from: DetectParams, to: DetectParams): { key: keyof DetectParams; from: number; to: number }[] {
  return PARAM_KEYS.filter((k) => paramValue(from, k) !== paramValue(to, k)).map((k) => ({ key: k, from: paramValue(from, k), to: paramValue(to, k) }));
}

/**
 * What to tell the user when settings meet a recording sampled at another rate.
 * null when the rates agree. When the settings' own rate is unknown the message
 * says so: silence would read as "checked and fine".
 */
export function sampleRateNote(s: DetectionSettings, recordingInterval_s: number): string | null {
  const kHz = (dx: number) => `${+(1 / dx / 1000).toPrecision(4)} kHz`;
  const points = POINT_KEYS.map((k) => `${k} ${s.params[k]} (${+(s.params[k] * recordingInterval_s * 1000).toPrecision(3)} ms here)`).join(", ");
  if (s.tunedSampleInterval_s === null) {
    return `"${s.name}" does not say what sampling rate it was tuned at. This recording is ${kHz(recordingInterval_s)}; the settings counted in points are ${points}.`;
  }
  if (Math.abs(s.tunedSampleInterval_s - recordingInterval_s) <= 1e-9 * recordingInterval_s) return null;
  return `"${s.name}" was tuned at ${kHz(s.tunedSampleInterval_s)} and this recording is ${kHz(recordingInterval_s)}. The settings counted in points cover a different length of time: ${points}.`;
}

/**
 * The same settings with the point counts changed to cover the same time at
 * another rate. A proposal for the user to accept, never applied silently:
 * box widths cannot always be matched exactly, and the thresholds were tuned
 * with the old smoothing. Needs the tuned rate.
 */
export function rescaledForInterval(s: DetectionSettings, recordingInterval_s: number): DetectionSettings {
  if (s.tunedSampleInterval_s === null) throw new Error(`"${s.name}" does not say what rate it was tuned at, so its point counts cannot be rescaled`);
  const ratio = s.tunedSampleInterval_s / recordingInterval_s;
  const params = { ...s.params };
  for (const k of POINT_KEYS) {
    const scaled = Math.round(s.params[k] * ratio);
    (params[k] as number) = s.params[k] > 0 ? Math.max(1, scaled) : 0;
  }
  return {
    ...s,
    name: `${s.name} (rescaled)`,
    tunedSampleInterval_s: recordingInterval_s,
    params,
    origin: { kind: "cerebro", basedOn: s.name },
  };
}

// The settings a slice's series are detected with (ADR 2026-11-16, slice settings). A person tunes the settings on
// one series of a slice, often the second or third, and those become the slice's: every series of the slice is
// detected with them unless a person gives that series its own. A saved file says which is which, so taking a
// cell up again puts both back.

import type { DetectParams } from "./detect.ts";
import { PARAM_KEYS, paramValue, sameParams } from "./settings.ts";
import type { SpikeFile } from "./spikeFile.ts";

/** Settings as a person chose them: what they were called, what was changed from that, and every value used. */
export interface SettingsChoice {
  presetName: string;
  overrides: Partial<Record<keyof DetectParams, number>>;
  params: DetectParams;
}

/** A slice's settings, and the series they were set on. */
export interface SliceSettings extends SettingsChoice {
  /** The cell and series the settings were set on; null when the file they came from does not say. */
  from: { cell: string; series: number } | null;
  /** When they became the slice's, UTC; null when not known. */
  at: string | null;
}

export { sameParams };

/** Where `params` differ from the slice's, as "label value (slice: value)" pieces, in the settings' order. */
export function differences(params: DetectParams, slice: DetectParams, label: (k: keyof DetectParams) => string = (k) => k): string[] {
  return PARAM_KEYS.filter((k) => paramValue(params, k) !== paramValue(slice, k)).map((k) => `${label(k)} ${paramValue(params, k)} (slice: ${paramValue(slice, k)})`);
}

/**
 * The slice settings a saved file was detected with, and which of its series had their own. A file from
 * 2026-11-16 says so (`detection.slice`, `record.basis`). An earlier one is read as best it can be: settings
 * common to the whole file are the slice's; otherwise the first series' settings are, and a series that differs
 * from them had its own. `own[i]` is null for a series whose list no one set of settings made (merged runs,
 * times from Igor).
 */
export function sliceFromFile(file: Pick<SpikeFile, "series" | "detection" | "cell">): { slice: SliceSettings | null; own: (boolean | null)[] } {
  const each: (SettingsChoice | null)[] = file.series.map((s) => {
    if (s.record) return s.record.settings ? { presetName: s.record.preset, overrides: s.record.overrides, params: s.record.settings } : null;
    if (s.settings) return { presetName: s.preset ?? "saved settings", overrides: {}, params: s.settings };
    if (s.runs || !file.detection?.settings) return null;
    return { presetName: file.detection.preset ?? "saved settings", overrides: file.detection.overrides ?? {}, params: file.detection.settings };
  });
  const d = file.detection;
  let slice: SliceSettings | null = null;
  if (d?.slice) {
    slice = { presetName: d.slice.preset, overrides: d.slice.overrides, params: d.slice.settings, from: d.slice.from, at: d.slice.at };
  } else if (d?.settings) {
    slice = { presetName: d.preset ?? "saved settings", overrides: d.overrides ?? {}, params: d.settings, from: null, at: null };
  } else {
    const i = each.findIndex((c) => c !== null);
    if (i >= 0) slice = { ...each[i]!, from: { cell: file.cell, series: file.series[i].series }, at: null };
  }
  const own = file.series.map((s, i) => {
    const c = each[i];
    if (!c) return null;
    if (s.record?.basis === "own") return true;
    if (s.record?.basis === "slice") return false;
    return !slice || !sameParams(c.params, slice.params);
  });
  return { slice, own };
}

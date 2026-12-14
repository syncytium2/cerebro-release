// The exchange file: one cell's event times, as cerebro hands them to other tools.
//
// docs/spike-file.md is the contract, and the ADR "Event times leave cerebro as
// one JSON file per cell" is the reason. In short: the lab's old route (Igor ->
// CSV -> paste into MATLAB) lost up to 5 ms per event to rounding and carried no
// record of what the times meant. This file carries the times at full double
// precision, a hash that lets the reader prove nothing changed on the way, and
// what the times are measured from.
//
// Nothing here imports Node: the browser app writes the same file.

import type { DetectParams } from "./detect.ts";

export const SPIKE_FILE_FORMAT = "cerebro-spikes";
export const SPIKE_FILE_VERSION = 1;

export interface SpikeFileSeries {
  /** PatchMaster series number. */
  series: number;
  /** Igor's wave name, e.g. 20260121ag1s2sw1t1. */
  wave: string;
  label: string;
  /** Start of this series on the file's time axis, s. */
  offset_s: number;
  duration_s: number;
  sampleInterval_s: number;
  /** Events this series contributed to `times`. */
  events: number;
  /**
   * A person confirmed this series' review. Written by the app from 2026-11-13, so that a cell
   * reviewed in part can be taken up again where it was left; absent in files written before.
   */
  confirmed?: boolean;
  /** Present only when the cell's series were not all detected with the same settings. */
  preset?: string;
  settings?: DetectParams;
  /**
   * Present only when this series' events were merged from several detection
   * runs (stored Igor results, runs of cerebro's detector): each run's name and
   * how many events it held. `settings` is then absent: no one set of settings made the list.
   */
  runs?: { name: string; events: number }[];
  /** From 2026-11-16: what was done to this series, so its settings can be looked at again. See SpikeFileSeriesRecord. */
  record?: SpikeFileSeriesRecord;
}

/** One whole-series detection a person ran during the review that was saved. */
export interface SpikeFileDetectionRun {
  /** UTC, ISO 8601. */
  at: string;
  preset: string;
  overrides: Partial<Record<keyof DetectParams, number>>;
  events: number;
}

/**
 * Written by the app from 2026-11-16 for every series (ADR 2026-11-16 "Each series in a spike file carries its own
 * settings and review record"). Absent in earlier files, whose turned-down events are recovered only by detecting
 * again (core/reload.ts).
 */
export interface SpikeFileSeriesRecord {
  /** What the settings were called, and what differs from that preset. */
  preset: string;
  overrides: Partial<Record<keyof DetectParams, number>>;
  /** Every setting the series' list was made with; null when the list was merged from several runs (`runs`). */
  settings: DetectParams | null;
  /** Events in the list before review. */
  detected: number;
  /** Peak times of listed events a person turned down, on the series' own clock (s from its start), ascending. */
  rejected_s: number[];
  /** Peak times of events a person added by hand, on the series' clock, ascending. */
  added_s: number[];
  /** A person looked at this series' settings and said they are right; null when nobody has. */
  settingsChecked: { by: string | null; at: string; note: string | null } | null;
  /**
   * Whole-series detections run on this series while it was reviewed, oldest first; the last made the list.
   * Carried over from the file a review was taken up from.
   */
  detections: SpikeFileDetectionRun[];
  /**
   * From 2026-11-16 (ADR "A slice's series start from the settings set on one of them"): "slice" when the series was
   * detected with its slice's settings, "own" when a person gave it settings of its own. Absent for a merged list.
   */
  basis?: "slice" | "own";
  /** Whether the settings it was detected with are the slice's settings as saved; false after the slice's were changed. */
  matchesSlice?: boolean;
}

export interface SpikeFileExcluded {
  series: number;
  wave: string;
  label: string;
  reason: string;
}

/**
 * One imaging recording paired with one of the file's series by the two
 * recordings' wall clocks. `times` minus `offset_s` are seconds from the start
 * of that imaging recording.
 */
export interface SpikeFileImaging {
  /** The imaging recording's name (interface2's slice id, e.g. 20250827_199). */
  recording: string;
  /** Its start on the acquisition computer's clock, "YYYY-MM-DDTHH:MM:SS", no zone. Derived, to the second. */
  start: string;
  /** The series PatchMaster started on the imaging software's trigger. */
  triggeredSeries: number;
  /** That series' start on this file's time axis, s. 0 when the file already counts from the imaging start. */
  offset_s: number;
  /** Imaging start minus series start by the wall clocks, after the length correction, s. A check, not a correction. */
  clockDifference_s: number;
  /** Where the pairing came from, in words. */
  source: string;
}

export interface SpikeFile {
  format: typeof SPIKE_FILE_FORMAT;
  version: typeof SPIKE_FILE_VERSION;
  /** Loose-patch date code, e.g. 20260121a; with a series suffix when a file holds several cells. */
  cell: string;
  /** Counts up each time this cell is exported again; the highest is current. */
  revision: number;
  /** From 2026-11-13: a person's note on the cell, as typed. Absent when there is none. */
  note?: string;
  source: {
    /** "patchmaster" for a recording analysed here; "igor-experiment" for times taken from a .pxp. */
    kind: "patchmaster" | "igor-experiment";
    file: string;
    bytes: number | null;
    version: string | null;
    /** The precision the times were held in at the source: float32 in a few older Igor experiments. */
    precision: "float64" | "float32";
    /** Anything the reader should know about the source, in words; null when there is nothing. */
    note: string | null;
    /** From 2026-11-16: SHA-256 of the whole recording file, lower-case hex, so a later check knows it has the same recording. */
    sha256?: string;
  };
  /**
   * What t = 0 is. PatchMaster is started by a TTL pulse from the imaging
   * software, so when `series` is the triggered series, t = 0 here is t = 0 of
   * the imaging recording. Which series that is, is a person's call (a movement
   * restart makes it a later one), so the choice is recorded, not assumed.
   */
  timeZero: {
    /** null when unknown: Igor did not record which series it joined. */
    series: number | null;
    wave: string | null;
    /** The raw PatchMaster time stamp of that series, s. */
    patchmasterTime: number | null;
    /** The acquisition computer's local time, "YYYY-MM-DDTHH:MM:SS.sss", no zone. */
    localClock: string | null;
    /** How the series was chosen, in words. */
    chosenBy: string;
    /**
     * The imaging recordings known to have started with one of this file's
     * series. Absent when no settled pairing is known. See SpikeFileImaging.
     */
    imaging?: SpikeFileImaging[];
  };
  units: "s";
  /** Event times from t = 0, ascending within each series. */
  times: number[];
  /** times.length, repeated so a truncated list is caught. */
  n: number;
  /** SHA-256 of `times` as little-endian float64 bytes, lower-case hex. */
  sha256: string;
  /** Start of t = 0 to the end of the last series, s. */
  duration_s: number | null;
  /** Time actually recorded within that, s. */
  recorded_s: number | null;
  /** Stretches with no recording, on the file's time axis. */
  gaps: { start_s: number; end_s: number }[];
  /** The series joined, in order. Empty when unknown (times taken from Igor with no record of the selection). */
  series: SpikeFileSeries[];
  /** Series of the same cell that are not in `times`, and why. */
  excluded: SpikeFileExcluded[];
  detection: {
    preset: string | null;
    overrides: Partial<Record<keyof DetectParams, number>>;
    settings: DetectParams | null;
    /**
     * From 2026-11-16: the slice's settings, which its series start from, and the cell and series they were set on
     * (null when not known). The block above still says what every series was detected with when that is one set.
     */
    slice?: {
      preset: string;
      overrides: Partial<Record<keyof DetectParams, number>>;
      settings: DetectParams;
      from: { cell: string; series: number } | null;
      at: string | null;
    };
  };
  review: {
    /** false: raw detection, nobody has looked. null: not recorded (times taken from Igor). */
    reviewed: boolean | null;
    by: string | null;
    at: string | null;
    rejected: number;
    added: number;
  };
  /**
   * Optional. The events tagged for the average event: a subset of `times`, as
   * times from t = 0. An event is in when no other event falls within the event
   * trace length either side of it, unless a person put it in or took it out.
   * Absent when the file does not say (times taken from Igor).
   */
  average?: {
    times: number[];
    /** The rule in words, with the trace length used. */
    rule: string;
    /** How many a person put in and took out against the rule. */
    byHand: { in: number; out: number };
  };
  provenance: {
    tool: string;
    commit: string | null;
    /** From 2026-11-13: the tool's version ("v<N>", N commits to the one that ran), that commit's date, and the
     * repo's born-on date (its first commit). Absent in earlier files. */
    version?: string | null;
    versionDate?: string | null;
    born?: string | null;
    /** UTC, ISO 8601. */
    created: string;
  };
}

const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

/** SHA-256 of the times as little-endian float64 bytes: what the reader recomputes. */
export async function timesSha256(times: ArrayLike<number>): Promise<string> {
  const buf = new ArrayBuffer(8 * times.length);
  const view = new DataView(buf);
  for (let i = 0; i < times.length; i++) view.setFloat64(8 * i, times[i], true);
  return hex(new Uint8Array(await crypto.subtle.digest("SHA-256", buf)));
}

export type SpikeFileInput = Omit<SpikeFile, "format" | "version" | "units" | "n" | "sha256" | "times"> & {
  times: ArrayLike<number>;
};

export async function buildSpikeFile(input: SpikeFileInput): Promise<SpikeFile> {
  // -0 is written as 0 by JSON, which would then fail its own hash: make it 0 before hashing
  const times = Array.from(input.times, (t) => (t === 0 ? 0 : t));
  if (times.some((t) => !Number.isFinite(t))) throw new Error("spike file: an event time is not a finite number");
  const fromSeries = input.series.reduce((sum, s) => sum + s.events, 0);
  if (input.series.length > 0 && fromSeries !== times.length) {
    throw new Error(`spike file: the series account for ${fromSeries} events but there are ${times.length} times`);
  }
  return {
    format: SPIKE_FILE_FORMAT,
    version: SPIKE_FILE_VERSION,
    cell: input.cell,
    revision: input.revision,
    ...(input.note ? { note: input.note } : {}),
    source: input.source,
    timeZero: input.timeZero,
    units: "s",
    times,
    n: times.length,
    sha256: await timesSha256(times),
    duration_s: input.duration_s,
    recorded_s: input.recorded_s,
    gaps: input.gaps,
    series: input.series,
    excluded: input.excluded,
    detection: input.detection,
    review: input.review,
    ...(input.average ? { average: input.average } : {}),
    provenance: input.provenance,
  };
}

/**
 * The file's text. Times go one per line so two revisions can be compared with
 * ordinary tools. JavaScript writes each double as the shortest decimal that
 * reads back as the same double, so nothing is rounded.
 */
export function serializeSpikeFile(f: SpikeFile): string {
  const { times, ...rest } = f;
  const head = JSON.stringify({ ...rest, times: "@@TIMES@@" }, null, 2);
  const body = times.length === 0 ? "[]" : "[\n" + times.map((t) => `    ${JSON.stringify(t)}`).join(",\n") + "\n  ]";
  return head.replace('"@@TIMES@@"', body) + "\n";
}

/** Read a spike file and prove it arrived intact: format, version, count and hash. */
export async function parseSpikeFile(text: string): Promise<SpikeFile> {
  const f = JSON.parse(text) as SpikeFile;
  if (f.format !== SPIKE_FILE_FORMAT) throw new Error(`not a spike file: format is ${JSON.stringify(f.format)}`);
  if (f.version !== SPIKE_FILE_VERSION) throw new Error(`spike file version ${f.version} is not understood (this reader knows ${SPIKE_FILE_VERSION})`);
  if (!Array.isArray(f.times) || f.times.some((t) => typeof t !== "number")) throw new Error("spike file: times is not a list of numbers");
  if (f.times.length !== f.n) throw new Error(`spike file: ${f.times.length} times but n says ${f.n}`);
  const sha = await timesSha256(f.times);
  if (sha !== f.sha256) throw new Error("spike file: the times do not match their hash; the file was altered or mis-read");
  return f;
}

/** `<cell>.r<revision>.spikes.json` */
export function spikeFileName(cell: string, revision: number): string {
  return `${cell}.r${revision}.spikes.json`;
}

/** The next revision for a cell, given the names already in the folder. */
export function nextRevision(cell: string, existingNames: readonly string[]): number {
  let max = 0;
  for (const name of existingNames) {
    const m = /^(.*)\.r(\d+)\.spikes\.json$/.exec(name);
    if (m && m[1] === cell) max = Math.max(max, Number(m[2]));
  }
  return max + 1;
}

/**
 * What saving a cell would take out of its newest spike file: the series that file joins that the new one does not,
 * and the imaging recordings it pairs with them. Every reader takes a cell's newest revision as the cell, so a file
 * saved under the same name with other series replaces the old one. The case that made this needed: one recording
 * holding two cells (20260303a: series 1-2 for slice 290, series 3 for slice 296); saving series 3 alone under the
 * recording's name would have made 290's file history (Tony, 2026-12-03: "there must be a warning. the human cannot
 * remember"). A deliberate change (a series left out on review) shows here too; a person confirms it.
 * A file that does not list its series (taken from Igor with no record) gives nothing to compare: nothing is reported.
 */
export function seriesDropped(
  held: { series?: readonly { series: number }[]; timeZero?: { imaging?: readonly { recording: string; triggeredSeries: number }[] } },
  saving: readonly number[],
): { series: number[]; imaging: string[] } {
  const series = (held.series ?? []).map((s) => s.series).filter((n) => !saving.includes(n));
  const imaging = (held.timeZero?.imaging ?? []).filter((i) => series.includes(i.triggeredSeries)).map((i) => i.recording);
  return { series, imaging };
}

// From a cell's detected series to the spike file that leaves cerebro: smart
// concatenate from the cell's t = 0, then the record of what was done. Shared
// by the app; no interface and no file access here.

import type { CellPlan } from "./collect.ts";
import type { DetectParams, DetectedEvent } from "./detect.ts";
import { acquisitionClock } from "./heka.ts";
import { imagingFor, type PairingRow } from "./pairing.ts";
import { averageTags, reviewedEvents, type SeriesReview } from "./review.ts";
import { sameParams as sameSettings, type SliceSettings } from "./sliceSettings.ts";
import { sameParams } from "./settings.ts";
import { smartConc } from "./smartConc.ts";
import type { SpikeFileDetectionRun, SpikeFileExcluded, SpikeFileInput, SpikeFileSeriesRecord } from "./spikeFile.ts";

export interface DetectedSeries {
  events: readonly DetectedEvent[];
  params: DetectParams;
  presetName: string;
  /** The settings that differ from the preset's, with the values used. */
  overrides?: Partial<Record<keyof DetectParams, number>>;
  /** What a person did to the detector's list; absent when nobody has looked. */
  review?: SeriesReview;
  /** Set when `events` is several runs merged into one list (runs.ts): each run's name and event count. */
  mergedFrom?: { name: string; events: number }[];
  /** A person looked at this series' settings and said they are right; a new detection takes it back. */
  settingsChecked?: SpikeFileSeriesRecord["settingsChecked"];
  /** Whole-series detections run on this series during the review, oldest first. */
  detections?: readonly SpikeFileDetectionRun[];
  /** Whether the list was made with the slice's settings or settings of the series' own. */
  basis?: "slice" | "own";
  /** The cell's slice settings as they stand when saved; the same on every series of a cell. */
  slice?: SliceSettings | null;
}

const ascending = (xs: readonly number[]) => [...xs].sort((a, b) => a - b);

/** What a series' record says: its settings, what review changed, whether the settings were checked, and the runs. */
export function seriesRecord(result: DetectedSeries): SpikeFileSeriesRecord {
  return {
    preset: result.presetName,
    overrides: result.overrides ?? {},
    settings: result.mergedFrom ? null : result.params,
    detected: result.events.length,
    rejected_s: ascending(result.review?.rejected ?? []),
    added_s: ascending((result.review?.added ?? []).map((e) => e.peakTime)),
    settingsChecked: result.settingsChecked ? { ...result.settingsChecked, note: result.settingsChecked.note?.trim() || null } : null,
    detections: [...(result.detections ?? [])],
    ...(!result.mergedFrom && result.basis ? { basis: result.basis } : {}),
    ...(!result.mergedFrom && result.slice ? { matchesSlice: sameSettings(result.params, result.slice.params) } : {}),
  };
}


/**
 * The spike file for one cell. Every series of the cell must have been
 * detected. `t = 0` is the cell's zero series, which the Collector made a
 * person confirm.
 *
 * The times are the events left after review: the detector's minus those
 * turned down, plus those added. `review.reviewed` is true only when every
 * series of the cell has been confirmed; the counts of rejected and added
 * events are given either way.
 */
export function cellSpikeFile(
  cell: CellPlan,
  results: Readonly<Record<string, DetectedSeries | undefined>>,
  info: {
    revision: number;
    /** `sha256`: of the whole recording file, when it was worked out. */
    source: { file: string; bytes: number | null; version: string | null; sha256?: string | null };
    excluded: SpikeFileExcluded[];
    tool: string;
    commit: string | null;
    /** The tool's version, its date, and the repo's born-on date (scripts/toolVersion.ts); written when given. */
    version?: { version: string | null; versionDate: string | null; born: string | null };
    created: string;
    /** A person's note on the cell; written when not empty. */
    note?: string | null;
    /** Who reviewed, and when (UTC); used only when something was reviewed. */
    reviewer?: string | null;
    reviewedAt?: string | null;
    /**
     * The imaging pairing table's settled rows and its file name. Where a row names this
     * recording and one of the series joined, the file says which imaging recording started
     * with that series and how far that is from t = 0 (timeZero.imaging).
     */
    pairing?: { rows: readonly PairingRow[]; table: string };
  },
): SpikeFileInput {
  if (!cell.zeroConfirmed) throw new Error(`${cell.name}: t = 0 has not been confirmed`);
  if (cell.zero !== 0) throw new Error(`${cell.name}: the series that is t = 0 must be the cell's first`);
  const detected = cell.units.map((u) => {
    const r = results[u.wave];
    if (!r) throw new Error(`${cell.name}: series ${u.series.index} has not been detected`);
    return { unit: u, result: r };
  });
  const conc = smartConc(detected.map(({ unit, result }) => ({
    name: unit.wave, start: unit.start, duration: unit.duration, peakTimes: reviewedEvents(result.events, result.review).map((e) => e.peakTime),
  })));
  const first = detected[0].result;
  const slice = detected.find(({ result }) => result.slice)?.result.slice ?? null;
  const uniform = detected.every(({ result }) => !result.mergedFrom && sameParams(result.params, first.params) && result.presetName === first.presetName);
  const zero = cell.units[0];
  const reviews = detected.map(({ result }) => result.review);
  const rejected = reviews.reduce((n, r) => n + (r?.rejected.length ?? 0), 0);
  const added = reviews.reduce((n, r) => n + (r?.added.length ?? 0), 0);
  const reviewed = reviews.every((r) => r?.confirmed === true);
  const touched = rejected > 0 || added > 0 || reviews.some((r) => r?.confirmed === true);
  if (reviewed && !info.reviewer) throw new Error(`${cell.name}: the review is confirmed but nobody is named as the reviewer`);
  // the average list: Igor's rule on the events that stand in each series, with the person's overrides
  const averageTimes: number[] = [];
  let putIn = 0;
  let takenOut = 0;
  detected.forEach(({ unit, result }, i) => {
    const tags = averageTags(result.events, result.review, result.params.traceDuration_ms * 1e-3, unit.duration);
    for (const [t, tag] of tags) {
      if (tag.inAverage) averageTimes.push(conc.series[i].offset + t);
      if (tag.code > 1) putIn++;
      if (tag.code < 0) takenOut++;
    }
  });
  const traceLengths = [...new Set(detected.map(({ result }) => result.params.traceDuration_ms))];
  const imaging = info.pairing
    ? imagingFor(info.pairing.rows, cell.stem, detected.map(({ unit }, i) => ({ series: unit.series.index, offset_s: conc.series[i].offset })), info.pairing.table)
    : [];
  return {
    cell: cell.name,
    revision: info.revision,
    ...(info.note ? { note: info.note } : {}),
    source: {
      kind: "patchmaster", file: info.source.file, bytes: info.source.bytes, version: info.source.version, precision: "float64", note: null,
      ...(info.source.sha256 ? { sha256: info.source.sha256 } : {}),
    },
    timeZero: {
      series: zero.series.index, wave: zero.wave, patchmasterTime: zero.start, localClock: acquisitionClock(zero.start),
      chosenBy: "confirmed by the user on the Collector page",
      ...(imaging.length ? { imaging } : {}),
    },
    times: conc.times,
    duration_s: conc.duration,
    recorded_s: conc.recDuration,
    gaps: conc.gapStarts.map((g, i) => ({ start_s: g, end_s: conc.gapEnds[i] })),
    series: detected.map(({ unit, result }, i) => ({
      series: unit.series.index, wave: unit.wave, label: unit.series.label, offset_s: conc.series[i].offset,
      duration_s: unit.duration, sampleInterval_s: unit.trace.xInterval, events: conc.series[i].nEvents,
      confirmed: result.review?.confirmed === true,
      // only when the series were not all detected alike
      ...(uniform ? {} : result.mergedFrom ? { preset: result.presetName, runs: result.mergedFrom } : { preset: result.presetName, settings: result.params }),
      record: seriesRecord(result),
    })),
    excluded: info.excluded,
    detection: {
      ...(uniform ? { preset: first.presetName, overrides: first.overrides ?? {}, settings: first.params } : { preset: null, overrides: {}, settings: null }),
      ...(slice ? { slice: { preset: slice.presetName, overrides: slice.overrides, settings: slice.params, from: slice.from, at: slice.at } } : {}),
    },
    review: { reviewed, by: touched ? info.reviewer ?? null : null, at: touched ? info.reviewedAt ?? null : null, rejected, added },
    average: {
      times: averageTimes,
      rule: `no other event within the event trace length (${traceLengths.join(" or ")} ms) either side, in the same series; overridden by hand where a person chose`,
      byHand: { in: putIn, out: takenOut },
    },
    provenance: { tool: info.tool, commit: info.commit, ...(info.version ? { version: info.version.version, versionDate: info.version.versionDate, born: info.version.born } : {}), created: info.created },
  };
}

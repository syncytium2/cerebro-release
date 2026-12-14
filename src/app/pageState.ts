// Whether the detect page holds anything its spike file does not: the "not saved" flag, and the question asked
// before the next cell is opened. Tony, 2026-12-04: opening a saved cell turned the flag on with nothing changed.
import { seriesRecord, type DetectedSeries } from "../core/exportCell.ts";

/**
 * What a save would record of the page's results, as one string: per series its record (settings, events
 * detected, turned down, added, settings checked, detections run), whether it is confirmed, and the average's
 * choices made by hand. Two equal strings save the same file.
 */
export function pageFingerprint(results: Record<string, DetectedSeries>): string {
  const sorted = (xs: readonly number[] | undefined) => [...(xs ?? [])].sort((a, b) => a - b);
  return JSON.stringify(
    Object.keys(results)
      .sort()
      .map((w) => {
        const r = results[w];
        return [w, seriesRecord(r), r.review?.confirmed ?? false, sorted(r.review?.averageIn), sorted(r.review?.averageOut)];
      }),
  );
}

// Work on a whole series, off the page's thread: a 26-minute series at 20 kHz
// is 32 million points. Two jobs: detection (several seconds, reported as it
// goes), and the derivative of the whole series for the derivative display.

import { averageAllWays, maxRiseOf, type AverageInput, type AverageSet, type MaxRiseSettings } from "../core/average.ts";
import { derivativeOf, detectEvents, type DetectParams, type DetectedEvent, type Decision } from "../core/detect.ts";
import { restoreSeries } from "../core/reload.ts";
import { averageTags, reviewedEvents } from "../core/review.ts";
import { eventAtTime } from "../core/runs.ts";

export type DetectRequest =
  | { kind?: "detect"; id: number; y: Float32Array; dx: number; params: DetectParams }
  | { kind: "derivative"; id: number; y: Float32Array; dx: number; preDerivSmooth: number; derivSmooth: number }
  /** The average of events already found, over a window about each, aligned all three ways (the viewer's other series). */
  | { kind: "average"; id: number; y: Float32Array; dx: number; events: AverageInput[]; before_s: number; after_s: number; maxRise?: MaxRiseSettings }
  /**
   * A saved cell's series as it was reviewed (the viewer's ghost): detected again with the file's settings and its
   * review put back (reload.ts restoreSeries), or with no settings, its saved times placed. The events that stand,
   * and the average of those in the file's average list (or Igor's rule).
   */
  | { kind: "ghost"; id: number; y: Float32Array; dx: number; params: DetectParams | null; saved: number[]; average: number[] | null; duration_s: number; before_s: number; after_s: number };

export interface DetectReply {
  id: number;
  /** A report on the way, 0 to 1; the reply that ends the job has none. */
  progress?: number;
  events: DetectedEvent[];
  crossings: number;
  decisions: Record<number, number>;
  /** The derivative job's answer. */
  derivative?: Float32Array | Float64Array;
  /** The average and ghost jobs' averages, each alignment. */
  average?: AverageSet;
  error?: string;
}

const post = (reply: DetectReply, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(reply, transfer);

self.onmessage = (e: MessageEvent<DetectRequest>) => {
  const req = e.data;
  try {
    if (req.kind === "derivative") {
      const d = derivativeOf({ y: req.y, x0: 0, dx: req.dx }, req.preDerivSmooth, req.derivSmooth).y as Float32Array | Float64Array;
      post({ id: req.id, events: [], crossings: 0, decisions: {}, derivative: d }, [d.buffer]);
      return;
    }
    if (req.kind === "average") {
      post({ id: req.id, events: [], crossings: 0, decisions: {}, average: averageAllWays({ y: req.y, x0: 0, dx: req.dx }, req.events, req.before_s, req.after_s, req.maxRise) });
      return;
    }
    if (req.kind === "ghost") {
      const raw = { y: req.y, x0: 0, dx: req.dx };
      let standing: DetectedEvent[];
      let inAverage: DetectedEvent[];
      if (req.params) {
        const detected = detectEvents(raw, req.params).events;
        const restored = restoreSeries(raw, detected, req.saved, req.params, { confirmed: false, duration_s: req.duration_s, average: req.average });
        standing = reviewedEvents(detected, restored.review);
        const tags = averageTags(detected, restored.review, req.params.traceDuration_ms * 1e-3, req.duration_s);
        inAverage = standing.filter((e) => tags.get(e.peakTime)?.inAverage);
      } else {
        standing = req.saved.map((t) => eventAtTime(raw, t));
        const listed = req.average ? new Set(req.average) : null;
        inAverage = listed ? standing.filter((e) => listed.has(e.peakTime)) : standing;
      }
      post({ id: req.id, events: standing, crossings: 0, decisions: {}, average: averageAllWays(raw, inAverage, req.before_s, req.after_s, req.params ? maxRiseOf(req.params) : undefined) });
      return;
    }
    let last = -1;
    const r = detectEvents({ y: req.y, x0: 0, dx: req.dx }, req.params, (f) => {
      // a report per percent is plenty
      const pct = Math.floor(f * 100);
      if (pct !== last) {
        last = pct;
        post({ id: req.id, progress: f, events: [], crossings: 0, decisions: {} });
      }
    });
    const decisions: Record<number, number> = {};
    for (const d of r.decisions as (Decision | null)[]) if (d !== null) decisions[d] = (decisions[d] ?? 0) + 1;
    post({ id: req.id, events: r.events, crossings: r.levels.length, decisions });
  } catch (err) {
    post({ id: req.id, events: [], crossings: 0, decisions: {}, error: err instanceof Error ? err.message : String(err) });
  }
};

import { describe, expect, it } from "vitest";
import type { DetectedEvent } from "./detect.ts";
import { eventAtTime, mergeRuns, mergeSummary, mergedEvents, parseRunsFile, runTimesInSeries, type StoredRun } from "./runs.ts";

describe("merging runs", () => {
  it("makes one list, each event knowing its runs", () => {
    const m = mergeRuns([[1, 2, 3], [2.0001, 3, 4]]);
    expect(m.map((e) => e.time)).toEqual([1, 2, 3, 4]);
    expect(m.map((e) => e.inRun)).toEqual([[true, false], [true, true], [true, true], [false, true]]);
  });

  it("shows the first-listed run's time for a shared event", () => {
    expect(mergeRuns([[2.0002], [2.0001]])[0].time).toBe(2.0002);
  });

  it("keeps two close events of one run apart", () => {
    const m = mergeRuns([[5, 5.0003], [5.0001]]);
    expect(m).toHaveLength(2);
    expect(m[0].inRun).toEqual([true, true]);
    expect(m[1].inRun).toEqual([true, false]);
  });

  it("does not join events farther apart than the tolerance", () => {
    expect(mergeRuns([[1], [1.001]])).toHaveLength(2);
    expect(mergeRuns([[1], [1.001]], 0.002)).toHaveLength(1);
  });

  it("counts what is shared and what each run alone holds", () => {
    const m = mergeRuns([[1, 2, 3], [2, 3, 4, 5], []]);
    expect(mergeSummary(m, 3)).toEqual({ shared: 0, disputed: [3, 4, 0] });
    expect(mergeSummary(mergeRuns([[1, 2, 3], [2, 3, 4, 5]]), 2)).toEqual({ shared: 2, disputed: [1, 2] });
  });
});

describe("a stored run", () => {
  const run: StoredRun = {
    cell: "20990101a", name: "old.pxp",
    series: [{ wave: "s3", start: 1000, duration: 70 }, { wave: "s4", start: 1100, duration: 500 }],
    times: [10, 60, 100.5, 250, 600],
  };

  it("gives each series its own events, timed from that series' start", () => {
    expect(runTimesInSeries(run, "s3")).toEqual([10, 60]);
    expect(runTimesInSeries(run, "s4")).toEqual([0.5, 150, 500]);
    expect(runTimesInSeries(run, "s1")).toBeNull();
  });

  it("is read from a runs file, and a bad file is refused", () => {
    const text = JSON.stringify({ format: "cerebro-runs", version: 1, runs: [run] });
    expect(parseRunsFile(text).runs[0].times).toEqual(run.times);
    expect(() => parseRunsFile(JSON.stringify({ format: "x", version: 1, runs: [] }))).toThrow(/not a runs file/);
    expect(() => parseRunsFile(JSON.stringify({ format: "cerebro-runs", version: 2, runs: [] }))).toThrow(/version/);
    expect(() => parseRunsFile(JSON.stringify({ format: "cerebro-runs", version: 1, runs: [{ ...run, times: [1, null] }] }))).toThrow(/not a number/);
  });
});

describe("events for review", () => {
  // 1 s at 10 kHz, flat at 0 with a downward spike of -50 at 0.5 s
  const y = new Float32Array(10001);
  y[5000] = -50;
  y[5001] = -30;
  const raw = { y, x0: 0, dx: 1e-4 };

  it("places a time-only event on the trace", () => {
    const e = eventAtTime(raw, 0.5003);
    expect(e.peakTime).toBe(0.5003);
    expect(e.peak).toBe(-50);
    expect(e.baseline).toBe(0);
    expect(e.relPeak).toBe(-50);
    expect(e.deriv).toBeNaN();
  });

  it("keeps the port's own measurements where a port run found the event", () => {
    const own = { peakTime: 0.5, peak: -50, relPeak: -49, baseline: -1, deriv: -7 } as DetectedEvent;
    const { events, inRun } = mergedEvents(raw, [
      { name: "igor", times: [0.2, 0.5001] },
      { name: "port", times: [0.5], events: [own] },
    ]);
    expect(events).toHaveLength(2);
    expect(events[1]).toBe(own);
    expect(inRun.get(0.5)).toEqual([true, true]);
    expect(inRun.get(0.2)).toEqual([true, false]);
    expect(events[0].deriv).toBeNaN();
  });
});

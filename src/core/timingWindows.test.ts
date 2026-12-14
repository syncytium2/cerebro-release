import { describe, expect, it } from "vitest";
import { apSpan, closePeriods, cutToApSpan, LONG_WINDOW_20, pairWindows, regionWindows, type PeriodInput } from "./timingWindows.ts";

// Hand-worked cases of the rules as interface2 stated them (2026-12-03). Agreement with interface2's own output is
// timingWindows.oracle.test.ts.

const min = (m: number) => m * 60;
const P = (label: string, a: number, b: number): PeriodInput => ({ label, start: min(a), end: b === Infinity ? Infinity : min(b) });

describe("closePeriods", () => {
  it("closes an open end at the imaging end", () => {
    const p = closePeriods([P("baseline", 0, 20), P("TTX", 20, 45), P("hik", 45, Infinity)], 3100);
    expect(p[2]).toEqual({ label: "hik", start: 2700, end: 3100 });
  });
  it("refuses an open end with no imaging end", () => {
    expect(() => closePeriods([P("baseline", 0, 20), P("TTX", 20, Infinity)])).toThrow(/open end/);
  });
  it("refuses periods that do not start at 0, leave a gap, or run backwards", () => {
    expect(() => closePeriods([P("baseline", 1, 20)])).toThrow(/not 0/);
    expect(() => closePeriods([P("baseline", 0, 20), P("TTX", 21, 40)])).toThrow(/not where period 1 ends/);
    expect(() => closePeriods([P("baseline", 0, 20), P("TTX", 20, 20)])).toThrow(/not after its start/);
  });
});

describe("regionWindows, long_window_20", () => {
  it("takes the last 20 min of baseline, and treatments from start + 2 min for at most 20 min", () => {
    const w = regionWindows(closePeriods([P("baseline", 0, 29), P("senktide", 29, 66), P("HiK", 66, 70)]), LONG_WINDOW_20);
    expect(w.map((x) => [x.start, x.end])).toEqual([[min(9), min(29)], [min(31), min(51)], [min(66), min(70)]]);
    expect(w.map((x) => x.meetsFloor)).toEqual([true, true, null]);
    expect(w.map((x) => x.isHighK)).toEqual([false, false, true]);
  });
  it("keeps a short baseline whole and stops a treatment at its end", () => {
    const w = regionWindows(closePeriods([P("baseline", 0, 17), P("TTX", 17, 32)]));
    expect([w[0].start, w[0].end]).toEqual([0, min(17)]);
    expect([w[1].start, w[1].end]).toEqual([min(19), min(32)]);
    expect(w[1].meetsFloor).toBe(false); // 13 min
    expect(w[1].tooShort).toBe(false);
  });
  it("anchors each treatment to its own start, and flags a window under 4 min", () => {
    const w = regionWindows(closePeriods([P("baseline", 0, 20), P("TTX", 20, 40), P("senktide", 40, 45)]));
    expect([w[2].start, w[2].end]).toEqual([min(42), min(45)]);
    expect(w[2].tooShort).toBe(true);
  });
  it("leaves the period beside the window", () => {
    const w = regionWindows(closePeriods([P("baseline", 0, 29), P("senktide", 29, 66)]));
    expect([w[1].periodStart, w[1].periodEnd]).toEqual([min(29), min(66)]);
  });
});

describe("pairWindows, pairs5", () => {
  it("makes both pairs for baseline, a treatment and a second treatment", () => {
    const r = pairWindows(closePeriods([P("baseline", 0, 20), P("APV+CNQX", 20, 45), P("gabazine", 45, 70), P("hi K", 70, Infinity)], 4500));
    expect(r.windows.map((w) => [w.name, w.pair, w.role, w.start, w.end])).toEqual([
      ["base_last5", 1, "before", 900, 1200],
      ["t1_first5", 1, "after", 1320, 1620],
      ["t1_last5", 2, "before", 2400, 2700],
      ["t2_first5", 2, "after", 2820, 3120],
    ]);
    expect(r.overlap).toBe(false);
    expect(r.hasPair2).toBe(true);
  });
  it("has no pair 2 without a second treatment, or when the third period is high K+", () => {
    expect(pairWindows(closePeriods([P("baseline", 0, 20), P("APV+CNQX", 20, Infinity)], 2400)).windows.map((w) => w.name)).toEqual(["base_last5", "t1_first5"]);
    expect(pairWindows(closePeriods([P("baseline", 0, 20), P("TTX", 20, 45), P("HiK", 45, 50)])).hasPair2).toBe(false);
  });
  it("flags overlap when treat1 is shorter than 12 min, and never starts t1_last5 before the wash-in ends", () => {
    const r = pairWindows(closePeriods([P("baseline", 0, 20), P("APV+CNQX", 20, 26), P("gabazine", 26, 50)]));
    const last = r.windows.find((w) => w.name === "t1_last5")!;
    expect([last.start, last.end]).toEqual([min(22), min(26)]); // end - 5 min = 21 min, before the wash-in ends
    expect(r.overlap).toBe(true);
  });
});

describe("cutToApSpan, loose patch", () => {
  // Tony's example (2026-12-03): one AP at 5 min in baseline, one at 25 min in treat1, then none until 80 min in HiK.
  const span = apSpan([min(5), min(25), min(80)]);
  const [base, t1] = regionWindows(closePeriods([P("baseline", 0, 20), P("treat1", 20, 45), P("hik", 45, 81)]));

  it("starts baseline at the first AP and leaves treat1 whole when the last AP comes later", () => {
    expect(cutToApSpan(base.start, base.end, span)).toMatchObject({ status: "measurable", start: min(5), end: min(20), countEnd: min(20) });
    expect(cutToApSpan(t1.start, t1.end, span)).toMatchObject({ status: "measurable", start: min(22), end: min(42) });
  });

  it("ends a window at the last AP and still counts that AP", () => {
    const w = cutToApSpan(min(22), min(42), apSpan([min(5), min(30)]));
    expect([w.start, w.end]).toEqual([min(22), min(30)]);
    expect(min(30) < w.countEnd).toBe(true);
  });

  it("calls a window inside the span with no AP measurable (0 Hz), and one outside it not measurable", () => {
    expect(cutToApSpan(min(10), min(15), apSpan([min(5), min(20)])).status).toBe("measurable");
    expect(cutToApSpan(min(22), min(42), apSpan([min(5), min(18)])).status).toBe("after last AP");
    expect(cutToApSpan(0, min(20), apSpan([min(30), min(50)])).status).toBe("before first AP");
    expect(cutToApSpan(0, min(20), apSpan([])).status).toBe("no APs");
    expect(cutToApSpan(0, min(20), apSpan([min(3)])).status).toBe("single AP");
  });

  it("leaves no length when the window ends at the first AP or starts at the last", () => {
    expect(cutToApSpan(0, min(20), apSpan([min(20), min(30)])).status).toBe("before first AP");
    expect(cutToApSpan(min(20), min(40), apSpan([min(5), min(20)])).status).toBe("after last AP");
  });
});

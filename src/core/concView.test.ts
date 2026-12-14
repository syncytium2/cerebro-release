import { describe, expect, it } from "vitest";
import { binEvents, cutEvents, cutWindow } from "./concView.ts";
import { wave } from "./igorOps.ts";

describe("cut-out events", () => {
  // 1 s at 20 kHz: a level of 10 with a 3-point dip to -90 at 0.5 s
  const dx = 5e-5;
  const y = new Float32Array(20000).fill(10);
  y[9999] = -40;
  y[10000] = -90;
  y[10001] = -40;
  const w = wave(y, dx);

  it("keeps the reach on either side of the peak, as recorded", () => {
    const [c] = cutEvents(w, [0.5], 0.02);
    expect(c.p0).toBe(9600);
    expect(c.y.length).toBe(801);
    expect(c.y[400]).toBe(-90);
  });

  it("clips at the ends of the series", () => {
    const cuts = cutEvents(w, [0.001, 0.9995], 0.02);
    expect(cuts[0].p0).toBe(0);
    expect(cuts[0].y.length).toBe(421);
    expect(cuts[1].p0 + cuts[1].y.length).toBe(20000);
  });

  it("shows the chosen window with the mean of its first half millisecond taken off", () => {
    const [c] = cutEvents(w, [0.5], 0.02);
    const win = cutWindow(c, w, 0.001, 0.001)!;
    expect(win.y.length).toBe(41); // 1 ms either side at 50 us, both ends included
    expect(win.t0).toBeCloseTo(0.499, 12);
    expect(win.y[0]).toBe(0);
    expect(win.y[20]).toBe(-100);
    expect(win.min).toBe(-100);
    expect(win.max).toBe(0);
  });

  it("is the same whether the window is asked for narrow or the cut was made wide", () => {
    const narrow = cutWindow(cutEvents(w, [0.5], 0.001)[0], w, 0.001, 0.001)!;
    const wide = cutWindow(cutEvents(w, [0.5], 0.02)[0], w, 0.001, 0.001)!;
    expect(Array.from(narrow.y)).toEqual(Array.from(wide.y));
    expect(narrow.t0).toBe(wide.t0);
  });

  it("takes the baseline from the window's own start, so a wider window changes it", () => {
    const sloped = new Float32Array(20000);
    for (let i = 0; i < sloped.length; i++) sloped[i] = i; // rises one unit per point
    const ws = wave(sloped, dx);
    const [c] = cutEvents(ws, [0.5], 0.02);
    // baseline is the mean of points a .. a+10 (0.5 ms is 10 intervals): a + 5
    expect(cutWindow(c, ws, 0.001, 0.001)!.y[0]).toBe(-5);
    expect(cutWindow(c, ws, 0.005, 0.001)!.y[0]).toBe(-5);
    expect(cutWindow(c, ws, 0.005, 0.001)!.y[100]).toBe(95);
  });
});

describe("events in bins", () => {
  it("counts from t = 0 in bins closed on the left, as Igor's Histogram does", () => {
    const b = binEvents([0, 59.9, 60, 119.999, 250], 300, 60, [], []);
    expect(b.counts).toEqual([2, 2, 0, 0, 1]);
    expect(b.gap).toEqual(["none", "none", "none", "none", "none"]);
    expect(b.recorded_s).toEqual([60, 60, 60, 60, 60]);
  });

  it("rounds the number of bins up and knows the last bin is short", () => {
    const b = binEvents([290], 290.5, 120, [], []);
    expect(b.counts).toEqual([0, 0, 1]);
    expect(b.recorded_s[2]).toBeCloseTo(50.5, 9);
    expect(b.gap[2]).toBe("none");
  });

  it("marks the bins a gap touches, and the ones wholly inside it", () => {
    // recorded 0-100 and 400-600; gap 100-400
    const b = binEvents([10, 450], 600, 60, [100], [400]);
    expect(b.gap).toEqual(["none", "part", "all", "all", "all", "all", "part", "none", "none", "none"]);
    expect(b.recorded_s[1]).toBeCloseTo(40, 9);
    expect(b.recorded_s[6]).toBeCloseTo(20, 9);
    expect(b.recorded_s[2]).toBe(0);
  });

  it("ignores gaps shorter than the gap size asked for", () => {
    const b = binEvents([], 120, 60, [59.9], [60.1], 1);
    expect(b.gap).toEqual(["none", "none"]);
    expect(binEvents([], 120, 60, [59.9], [60.1]).gap).toEqual(["part", "part"]);
  });

  it("refuses a bin size that is not positive", () => {
    expect(() => binEvents([], 10, 0, [], [])).toThrow(/bin size/);
  });
});

// The Igor built-ins on small hand-checkable inputs. The oracle suite
// (igorOps.oracle.test.ts) shows the same code agrees with Igor on real data.

import { describe, expect, it } from "vitest";
import { area, differentiate, findLevel, findLevels, smoothBox, wave, waveStats, x2pnt } from "./igorOps.ts";

const w = (ys: number[], dx = 1, x0 = 0) => wave(Float64Array.from(ys), dx, x0);

describe("smoothBox (Smooth /B)", () => {
  it("averages a centred box", () => {
    expect([...smoothBox(w([0, 0, 3, 0, 0]), 3).y]).toEqual([0, 1, 1, 1, 0]);
  });
  it("bounces at the ends: w[-1] is w[1], w[last+1] is w[last-1]", () => {
    // i=0: (w[1] + w[0] + w[1]) / 3 ; i=last: (w[3] + w[4] + w[3]) / 3
    expect([...smoothBox(w([1, 2, 3, 4, 5]), 3).y]).toEqual([5 / 3, 2, 3, 4, 13 / 3]);
  });
  it("raises an even box to the next odd width", () => {
    expect([...smoothBox(w([0, 0, 4, 0, 0]), 2).y]).toEqual([...smoothBox(w([0, 0, 4, 0, 0]), 3).y]);
  });
  it("does nothing below 2 points", () => {
    expect([...smoothBox(w([1, 5, 2]), 1).y]).toEqual([1, 5, 2]);
  });
  it("skips NaNs", () => {
    expect(smoothBox(w([1, NaN, 3]), 3).y[1]).toBe(2);
  });
  it("keeps float32 waves float32", () => {
    expect(smoothBox(wave(new Float32Array([0.1, 0.2, 0.3]), 1), 3).y).toBeInstanceOf(Float32Array);
  });
});

describe("differentiate", () => {
  it("central differences inside, one-sided at the ends", () => {
    expect([...differentiate(w([0, 1, 4, 9, 16], 0.5)).y]).toEqual([2, 4, 8, 12, 14]);
  });
});

describe("findLevel / findLevels", () => {
  const tri = w([0, 2, 4, 2, 0], 0.1);
  it("interpolates the crossing", () => {
    expect(findLevel(tri, 3).x).toBeCloseTo(0.15, 12);
  });
  it("searches backwards when the range is reversed", () => {
    const r = findLevel(tri, 3, { startX: 0.4, endX: 0 });
    expect(r.found).toBe(true);
    expect(r.x).toBeCloseTo(0.25, 12);
    expect(r.rising).toBe(false); // judged start -> end of the wave
  });
  it("honours /EDGE", () => {
    expect(findLevel(tri, 3, { edge: 2 }).x).toBeCloseTo(0.25, 12);
  });
  it("reports not found", () => {
    expect(findLevel(tri, 10).found).toBe(false);
  });
  it("finds every crossing", () => {
    expect([...findLevels(tri, 1)].map((x) => +x.toFixed(12))).toEqual([0.05, 0.35]);
  });
});

describe("waveStats /R=(x1,x2)", () => {
  const v = w([5, 1, 7, 1, 3], 0.1, 1);
  it("rounds each end to the nearest point, inclusive", () => {
    expect(x2pnt(v, 1.14)).toBe(1);
    expect(x2pnt(v, 1.16)).toBe(2);
    const s = waveStats(v, 1.06, 1.34); // points 1..3
    expect(s.n).toBe(3);
    expect(s.max).toBe(7);
    expect(s.maxLoc).toBeCloseTo(1.2, 12);
  });
  it("reports the first of equal extremes", () => {
    expect(waveStats(v).minLoc).toBeCloseTo(1.1, 12);
  });
  it("accepts a reversed range", () => {
    expect(waveStats(v, 1.3, 1.1).n).toBe(3);
  });
});

describe("area", () => {
  const ramp = w([0, 1, 2, 3, 4], 1); // y = x
  it("integrates by trapezoids", () => {
    expect(area(ramp, 0, 4)).toBeCloseTo(8, 12);
  });
  it("interpolates partial intervals at both ends", () => {
    expect(area(ramp, 0.5, 2.5)).toBeCloseTo((2.5 ** 2 - 0.5 ** 2) / 2, 12);
    expect(area(ramp, 1.2, 1.7)).toBeCloseTo((1.7 ** 2 - 1.2 ** 2) / 2, 12);
  });
  it("changes sign when the limits are reversed", () => {
    expect(area(ramp, 3, 1)).toBeCloseTo(-4, 12);
  });
  it("clips limits to the wave", () => {
    expect(area(ramp, -10, 10)).toBeCloseTo(8, 12);
  });
});

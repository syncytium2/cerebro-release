import { describe, expect, it } from "vitest";
import { timeTicks } from "./timeAxis.ts";

describe("timeTicks", () => {
  it("counts a ten-second view in seconds", () => {
    const a = timeTicks(0, 10, 12);
    expect(a.step).toBe(1);
    expect(a.unit).toBe("s");
    expect(a.ticks.map((t) => t.label)).toEqual(["0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "10"]);
  });

  it("uses the steps a person counts in: 5, 10, 15, 20, 30 s", () => {
    expect(timeTicks(0, 60, 12).step).toBe(5);
    expect(timeTicks(0, 100, 12).step).toBe(10);
    expect(timeTicks(0, 170, 12).step).toBe(15);
    expect(timeTicks(0, 230, 12).step).toBe(20);
    expect(timeTicks(0, 350, 12).step).toBe(30);
  });

  it("counts in minutes once the step is a minute or more", () => {
    const a = timeTicks(0, 700, 12);
    expect(a.step).toBe(60);
    expect(a.unit).toBe("min");
    expect(a.ticks.map((t) => t.label)).toEqual(["0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11"]);
    const whole = timeTicks(0, 3175.8, 12);
    expect(whole.step).toBe(300);
    expect(whole.ticks.map((t) => t.label)).toEqual(["0", "5", "10", "15", "20", "25", "30", "35", "40", "45", "50"]);
  });

  it("starts at the first whole step in view and keeps the decimals the step needs", () => {
    const a = timeTicks(1045.183, 1045.203, 6);
    expect(a.step).toBe(0.005);
    expect(a.ticks.map((t) => t.label)).toEqual(["1045.185", "1045.190", "1045.195", "1045.200"]);
  });

  it("gives nothing for an empty view", () => {
    expect(timeTicks(5, 5, 10).ticks).toEqual([]);
  });
});

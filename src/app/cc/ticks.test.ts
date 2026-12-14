import { describe, expect, it } from "vitest";
import { niceStep, niceTicks, tickLabel } from "./ticks.ts";

describe("y ticks", () => {
  it("steps by 1, 2 or 5 × 10ⁿ", () => {
    expect(niceStep(100)).toBe(20);
    expect(niceStep(180)).toBe(50);
    expect(niceStep(3.7)).toBe(0.5);
    expect(niceStep(0.04)).toBeCloseTo(0.01, 12);
  });
  it("lands on round values inside the range, with an exact zero", () => {
    expect(niceTicks(-93.5, 69.4)).toEqual([-80, -60, -40, -20, 0, 20, 40, 60]);
    expect(niceTicks(-93.5, 69.4, 3)).toEqual([-50, 0, 50]);
    expect(niceTicks(-115, 215)).toEqual([-100, -50, 0, 50, 100, 150, 200]);
    expect(niceTicks(-0.05, 0.06)).toContain(0);
  });
  it("labels with only the decimals the step needs", () => {
    expect(tickLabel(-80, 20)).toBe("-80");
    expect(tickLabel(0.02, 0.01)).toBe("0.02");
    expect(tickLabel(2.5, 0.5)).toBe("2.5");
  });
});

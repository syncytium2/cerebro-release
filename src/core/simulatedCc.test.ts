import { describe, expect, it } from "vitest";
import { FAST_SPIKING, PYRAMIDAL, simulateStep, simulatedCc, spikeTimes } from "./simulatedCc.ts";

// The numbers are gaba_excites' own for the same cells (node scripts/fi.ts --model rs|fs --rs 0 --step-start 100
// --step-dur 500, at fb534d0), which holds its port to NEURON. This checks the port here against that one.
describe("the simulated current-clamp cells", () => {
  const count = (cell: typeof PYRAMIDAL, amp: number) => spikeTimes(simulateStep(cell, amp), 0.05).length;
  it("the pyramidal cell rests, sags and fires as gaba_excites' does", () => {
    const rest = simulateStep(PYRAMIDAL, -100);
    expect(rest[0]).toBeCloseTo(-70.57, 2);
    expect(rest[11000]).toBeCloseTo(-73.83, 2); // 550 ms: the step's steady state
    expect([560, 580, 600, 800].map((a) => count(PYRAMIDAL, a))).toEqual([0, 1, 1, 8]);
  });
  it("the fast-spiking cell does too, and does not adapt", () => {
    const rest = simulateStep(FAST_SPIKING, -100);
    expect(rest[0]).toBeCloseTo(-70.0, 2);
    expect(rest[11000]).toBeCloseTo(-74.73, 2);
    expect([380, 390, 500].map((a) => count(FAST_SPIKING, a))).toEqual([0, 5, 24]);
  });
  it("is written as sweeps in mV and pA at 20 kHz, the same for the same seed", () => {
    const tool = { name: "test", version: "v0", versionDate: "", born: "", line: "" } as never;
    const a = simulatedCc(PYRAMIDAL, tool, { seed: 3 });
    const b = simulatedCc(PYRAMIDAL, tool, { seed: 3 });
    expect(a.samples).toEqual(b.samples);
    expect(a.manifest.sweeps.length).toBe(PYRAMIDAL.amps.length);
    const s = a.manifest.sweeps[0];
    const r = s.response!;
    expect([r.rate, r.n, r.unit, r.conversion]).toEqual([20000, 20000, "volts", 1e-3]);
    expect(s.flags).toEqual([]);
    const from = a.manifest.sweeps[18].response!.at ?? 0;
    const peak = Math.max(...a.samples.subarray(from, from + 20000));
    expect(peak).toBeGreaterThan(40);
    expect(peak).toBeLessThan(50); // a real overshoot, below ENa
  });
});

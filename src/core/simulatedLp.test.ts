// The simulated loose-patch recording reads as a PatchMaster bundle, and detection with the saved 20 kHz settings
// finds the events that were put in, where they were put, and the artifacts, which are for a person to turn down.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { bufferSource } from "./bytes.ts";
import { detectEvents, type DetectParams } from "./detect.ts";
import { openHeka, readTraceAsIgorWave } from "./heka.ts";
import { readStimTree } from "./hekaStim.ts";
import { ARTIFACTS, DRIFT, GLITCHES, simulatedLp } from "./simulatedLp.ts";

const params = (JSON.parse(readFileSync(new URL("../../presets/lp-20khz.json", import.meta.url), "utf8")) as { params: DetectParams }).params;

describe("a simulated loose-patch recording", () => {
  const sim = simulatedLp({ seriesSeconds: [30, 20], seed: 7 });

  it("is the same bytes for the same seed, and other bytes for another", () => {
    expect(simulatedLp({ seriesSeconds: [30, 20], seed: 7 }).bytes).toEqual(sim.bytes);
    expect(simulatedLp({ seriesSeconds: [30, 20], seed: 8 }).truth[0].events).not.toEqual(sim.truth[0].events);
  });

  it("reads as a bundle: two series of one sweep and one trace, with a stimulus tree", async () => {
    const file = await openHeka(bufferSource(sim.bytes));
    expect(file.signature).toBe("DAT2");
    const series = file.groups[0].series;
    expect(series.map((s) => s.label)).toEqual(["LP simulated", "LP simulated"]);
    expect(series.map((s) => s.sweeps[0].traces[0].dataPoints)).toEqual([600000, 400000]);
    expect(series[0].sweeps[0].traces[0]).toMatchObject({ xInterval: 5e-5, yUnit: "A", recordingMode: "OnCell", dataFormat: "int16" });
    expect(series[1].time - series[0].time).toBeCloseTo(42, 6);
    const stim = await readStimTree(file);
    expect(stim?.stimulations.map((s) => s.channels[0].amplMode)).toEqual(["VC", "VC"]);
  });

  it("holds artifacts in each series, most of them glitches of every kind, none near an event, named apart from the events", () => {
    const truth = simulatedLp().truth;
    for (const t of truth) {
      const kinds = new Set(t.artifacts.map((x) => x.kind));
      for (const g of GLITCHES) expect(kinds.has(g), g).toBe(true);
      expect(t.artifacts.filter((x) => GLITCHES.includes(x.kind)).length).toBeGreaterThan(t.artifacts.length / 2);
      expect(t.artifacts.length).toBeLessThan(t.events.length / 5);
      for (const x of t.artifacts) for (const e of t.events) expect(Math.abs(e.time_s - x.time_s)).toBeGreaterThanOrEqual(0.06);
    }
    // the four general kinds are all in the recording, two in each series
    expect(new Set(truth.flatMap((t) => t.artifacts.map((x) => x.kind)))).toEqual(new Set(Object.keys(ARTIFACTS)));
  });

  it("no artifact has the action current's shape: a glitch is over in a sample or two; the others last long, go outward first, or ring", () => {
    const at = (k: keyof typeof ARTIFACTS, ms: number, size = 0.5) => ARTIFACTS[k](ms / 1000, size) * 1e12;
    for (const g of ["glitch", "large glitch", "glitch after an upward point"] as const) {
      expect(at(g, 0), g).toBeLessThan(-100);
      expect(at(g, 0.05), g).toBe(0); // back on baseline at the next sample
    }
    expect(at("large glitch", 0, 1)).toBeLessThan(-600);
    expect(at("two-sample glitch", 0.05)).toBeLessThan(-80);
    expect(at("two-sample glitch", 0.1)).toBe(0);
    expect(at("glitch after an upward point", -0.05)).toBeGreaterThan(30);
    expect(at("upward glitch", 0)).toBeGreaterThan(140);
    expect(at("glitch pair", 3)).toBeLessThan(-100);
    expect(at("glitch pair", 1)).toBe(0);
    expect(at("slow bump", 1.5)).toBeLessThan(-30); // an action current is back at baseline, or above it, by 0.6 ms
    expect(at("slow bump", 1.5)).toBeGreaterThan(at("slow bump", 0.7));
    expect(at("step", 3)).toBeLessThan(-40);
    expect(at("outward first", -0.6)).toBeGreaterThan(100);
    expect(at("outward first", 0)).toBeLessThan(-50);
    expect(at("ringing", 1000 / 900)).toBeLessThan(-80); // a second inward swing one period on
    expect(at("ringing", 500 / 900)).toBeGreaterThan(80);
  });

  it("in the second series, and only there, the events get smaller, wider and further apart from start to end", () => {
    const [first, second] = simulatedLp().truth;
    expect(first.events.every((e) => e.widening === 1)).toBe(true);
    const n = second.events.length;
    const mean = (a: number[]) => a.reduce((p, q) => p + q, 0) / a.length;
    const early = second.events.slice(0, Math.floor(n / 4));
    const late = second.events.slice(-Math.floor(n / 4));
    expect(mean(late.map((e) => e.amplitude_A))).toBeLessThan(0.75 * mean(early.map((e) => e.amplitude_A)));
    expect(mean(late.map((e) => e.widening))).toBeGreaterThan(1.4 * mean(early.map((e) => e.widening)));
    for (let i = 1; i < n; i++) expect(second.events[i].widening).toBeGreaterThanOrEqual(second.events[i - 1].widening);
    expect(second.events[n - 1].widening).toBeLessThanOrEqual(DRIFT.width);
    // and further apart: the median interval of the last third is well over that of the first third; not so in series 1
    const median = (a: number[]) => [...a].sort((p, q) => p - q)[Math.floor(a.length / 2)];
    const gaps = (ev: { time_s: number }[]) => ev.slice(1).map((e, i) => e.time_s - ev[i].time_s);
    const thirds = (ev: { time_s: number }[]) => [median(gaps(ev.slice(0, Math.floor(ev.length / 3)))), median(gaps(ev.slice(-Math.floor(ev.length / 3))))];
    const [g1, g2] = thirds(second.events);
    expect(g2).toBeGreaterThan(1.6 * g1);
    const [f1, f2] = thirds(first.events);
    expect(f2).toBeLessThan(1.4 * f1);
  });

  it("gives back its events to detection with the saved 20 kHz settings", async () => {
    const file = await openHeka(bufferSource(sim.bytes));
    for (const [k, s] of file.groups[0].series.entries()) {
      const wave = await readTraceAsIgorWave(file, s.sweeps[0].traces[0]);
      const found = detectEvents(wave, params).events.map((e) => e.peakTime);
      const put = sim.truth[k].events.map((e) => e.time_s);
      const artifacts = sim.truth[k].artifacts.map((x) => x.time_s);
      expect(put.length).toBeGreaterThan(10);
      // every event put in is found where it was put; whatever else is found is at an artifact; and artifacts are found
      for (const t of put) expect(found.some((f) => Math.abs(f - t) < 0.0003), `event at ${t}`).toBe(true);
      const other = found.filter((f) => !put.some((t) => Math.abs(f - t) < 0.0003));
      for (const f of other) expect(artifacts.some((t) => f - t > -0.002 && f - t < 0.03), `a detection at ${f}`).toBe(true);
      expect(other.length).toBeGreaterThanOrEqual(3);
    }
  });
});

import { describe, expect, it } from "vitest";
import { addEventAt } from "./addEvent.ts";
import { detectEvents, type DetectedEvent, type DetectParams } from "./detect.ts";
import { wave } from "./igorOps.ts";

// Hand-checkable cases, worked from addEvent
// (AGG_vcEvents/3_detection/1_AGG_derivDetectOuterProcs.ipf:263). There is no
// Igor output for a hand-added event to compare with: see docs/parity.md.

const DX = 1e-4; // 10 kHz
const pA = 1e-12;

// An inward event, in pA from its first point. Central differences give
//   point 1: (-30 - 0)/2 = -15      point 2: (-80 + 10)/2 = -35   <- steepest
//   point 3: (-95 + 30)/2 = -32.5   point 4: (-100 + 80)/2 = -10
// so the derivative peak is at point 2 (-35 pA per 0.1 ms = -3.5e-7 A/s) and the
// signal peak, -100 pA, at point 5.
const SHAPE = [0, -10, -30, -80, -95, -100, -80, -60, -40, -20, 0];

function trace(eventStarts: number[], seconds = 1): Float32Array {
  const y = new Float32Array(Math.round(seconds / DX));
  for (const p0 of eventStarts) SHAPE.forEach((v, i) => { y[p0 + i] = v * pA; });
  return y;
}

// No smoothing anywhere, so the numbers above are the numbers measured.
const PARAMS: DetectParams = {
  preDerivSmooth: 0, derivSmooth: 0, derivThreshold_pA_ms: 200, derivMinWidth_ms: 0.5, windowSearch_ms: 2,
  sign: -1, peakThreshold_pA: 25, peakSmooth: 0, areaThreshold_pA_ms: 0,
  baseOffset_ms: 2, baseDuration_ms: 5, traceDuration_ms: 25, traceOffset_ms: 10,
};

const at = (p: number) => p * DX;
const stub = (derivTime: number, peakTime: number) => ({ derivTime, peakTime }) as DetectedEvent;

describe("addEventAt", () => {
  it("measures the event from the derivative peak before the time pointed at", () => {
    const raw = wave(trace([5000]), DX);
    const r = addEventAt(raw, at(5005), PARAMS, []);
    expect(r.added).toBe(true);
    if (!r.added) return;
    expect(r.event.derivTime).toBeCloseTo(at(5002), 9);
    expect(r.event.deriv).toBeCloseTo(-3.5e-7, 12);
    expect(r.event.peakTime).toBeCloseTo(at(5005), 9);
    expect(r.event.peak).toBeCloseTo(-100 * pA, 17);
    expect(r.event.baseline).toBe(0);
    expect(r.event.relPeak).toBeCloseTo(-100 * pA, 17);
    expect(r.index).toBe(0);
    expect(r.events).toEqual([r.event]);
  });

  it("measures what detection measures for the same event", () => {
    const raw = wave(trace([5000]), DX);
    const detected = detectEvents(raw, PARAMS).events;
    expect(detected).toHaveLength(1);
    const r = addEventAt(raw, at(5005), PARAMS, []);
    expect(r.added).toBe(true);
    if (!r.added) return;
    // The derivative is read differently: detection takes the sample at the
    // minimum, addEvent reads deriv(dPeak_time) as Igor does, and 0.5002 s is
    // not exactly on a sample in floating point, so the read interpolates by a
    // hair (5e-13 relative here). Everything else is identical.
    expect(r.event.deriv).toBeCloseTo(detected[0].deriv, 15);
    expect({ ...r.event, deriv: 0 }).toEqual({ ...detected[0], deriv: 0 });
  });

  it("adds an event that the peak and area thresholds would turn down", () => {
    const raw = wave(trace([5000]), DX);
    const strict = { ...PARAMS, peakThreshold_pA: 500, areaThreshold_pA_ms: 1e6 };
    expect(detectEvents(raw, strict).events).toHaveLength(0);
    expect(addEventAt(raw, at(5005), strict, []).added).toBe(true);
  });

  it("keeps the derivative peak it found and does not move on to a later, steeper one", () => {
    // a second event 1 ms later and three times the size: detection's forward
    // search from point 5002 would land on its derivative peak at point 5012
    const y = trace([5000]);
    SHAPE.forEach((v, i) => { y[5010 + i] = 3 * v * pA; });
    const r = addEventAt(wave(y, DX), at(5005), PARAMS, []);
    expect(r.added && r.event.derivTime).toBeCloseTo(at(5002), 9);
  });

  it("looks only in the window search before the time, not after it", () => {
    // pointing 3 ms after the event: its derivative peak is out of the 2 ms window
    const raw = wave(trace([5000]), DX);
    const r = addEventAt(raw, at(5032), PARAMS, []);
    expect(r.added && r.event.derivTime).not.toBeCloseTo(at(5002), 9);
  });

  it("inserts in peak-time order and leaves the input list alone", () => {
    const raw = wave(trace([5000]), DX);
    const existing = [stub(0.2, 0.2003), stub(0.8, 0.8003)];
    const r = addEventAt(raw, at(5005), PARAMS, existing);
    expect(r.added).toBe(true);
    if (!r.added) return;
    expect(r.index).toBe(1);
    expect(r.events.map((e) => e.peakTime)).toEqual([0.2003, r.event.peakTime, 0.8003]);
    expect(existing).toHaveLength(2);
  });

  it("refuses an event within one window search of the one after it", () => {
    const raw = wave(trace([5000]), DX);
    const r = addEventAt(raw, at(5005), PARAMS, [stub(at(5002) + 0.0015, at(5005) + 0.0015)]);
    expect(r.added).toBe(false);
    if (r.added) return;
    expect(r.reason).toBe("neighbour");
    expect(r.event?.derivTime).toBeCloseTo(at(5002), 9);
  });

  it("refuses an event within one window search of the one before it", () => {
    const raw = wave(trace([5000]), DX);
    const r = addEventAt(raw, at(5005), PARAMS, [stub(at(5002) - 0.0015, at(5005) - 0.0015)]);
    expect(r.added).toBe(false);
  });

  it("refuses an event that is already in the list", () => {
    const raw = wave(trace([5000]), DX);
    const first = addEventAt(raw, at(5005), PARAMS, []);
    expect(first.added).toBe(true);
    if (!first.added) return;
    expect(addEventAt(raw, at(5005), PARAMS, first.events).added).toBe(false);
  });

  it("accepts a neighbour just over one window search away", () => {
    const raw = wave(trace([5000]), DX);
    const r = addEventAt(raw, at(5005), PARAMS, [stub(at(5002) + 0.0025, at(5005) + 0.0025)]);
    expect(r.added).toBe(true);
  });

  it("treats the start of the trace as an event when the new one would be first in a list", () => {
    // derivative peak at 1.2 ms: within the 2 ms window search of time 0
    const raw = wave(trace([10]), DX);
    const withOthers = addEventAt(raw, at(15), PARAMS, [stub(0.5, 0.5003)]);
    expect(withOthers.added).toBe(false);
    // Igor makes that check only when the list already holds events
    expect(addEventAt(raw, at(15), PARAMS, []).added).toBe(true);
  });

  it("refuses a time too close to the end of the series", () => {
    const raw = wave(trace([9985]), DX); // event in the last 1.5 ms of 1 s
    const r = addEventAt(raw, at(9990), PARAMS, []);
    expect(r.added).toBe(false);
    if (r.added) return;
    expect(r.reason).toBe(1);
    expect(r.event).toBeNull();
  });

  it("gives the same answer with the detection run's derivative and smoothed trace passed in", () => {
    const raw = wave(trace([5000]), DX);
    const smoothing = { ...PARAMS, preDerivSmooth: 3, derivSmooth: 3, peakSmooth: 3 };
    const run = detectEvents(raw, smoothing);
    const a = addEventAt(raw, at(5005), smoothing, []);
    const b = addEventAt(raw, at(5005), smoothing, [], { derivative: run.derivative, smoothed: run.smoothed });
    expect(a.added).toBe(true);
    expect(b).toEqual(a);
  });
});

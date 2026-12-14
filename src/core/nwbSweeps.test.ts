// How the NWB reader and the checks after it treat the oddities of public files (docs/2026-11-14-dandi-nwb-quirks.md),
// on small HDF5 trees made up here. Each case is one seen in a DANDI set, or one the take-home may bring.

import { describe, expect, it } from "vitest";
import { cellFromNwb, type H5Node } from "./nwbSweeps.ts";
import { flagsFor, isCurrentClamp, type CcSeries } from "./ccSweeps.ts";
import { PRESETS, analyseCell, importChecks, importNotes, inUnits, sweepWaves } from "./apQc.ts";

const TOOL = { name: "test", version: null, versionDate: null, born: null, commit: null, line: "test" };

interface S {
  type: string;
  unit: string;
  conversion?: number;
  data: Float32Array | number[];
  rate?: number | null;
  t0?: unknown;
  sweep?: number | bigint | null;
  electrode?: string;
}

// a group: get() walks a path of names
function tree(children: Record<string, H5Node>, attrs: Record<string, unknown> = {}): H5Node {
  const n: H5Node = {
    keys: () => Object.keys(children),
    get: (p: string) => {
      const [head, ...rest] = p.split("/");
      const c = children[head];
      if (!c) return null;
      return rest.length ? c.get?.(rest.join("/")) ?? null : c;
    },
    attrs: Object.fromEntries(Object.entries(attrs).map(([k, v]) => [k, { value: v }])),
  };
  return n;
}
const leaf = (value: unknown, attrs: Record<string, unknown> = {}): H5Node => ({ value, dtype: "<f", attrs: Object.fromEntries(Object.entries(attrs).map(([k, v]) => [k, { value: v }])) });

function series(s: S): H5Node {
  const kids: Record<string, H5Node> = {
    data: leaf(s.data instanceof Float32Array ? s.data : Float32Array.from(s.data), { unit: s.unit, conversion: s.conversion ?? 1, offset: 0 }),
  };
  if (s.rate !== null) kids.starting_time = leaf(s.t0 ?? 0, s.rate === undefined ? { rate: 10000 } : { rate: s.rate });
  if (s.electrode) kids.electrode = tree({});
  return tree(kids, { neurodata_type: s.type, ...(s.sweep === null || s.sweep === undefined ? {} : { sweep_number: s.sweep }) });
}

function file(acq: Record<string, S>, stim: Record<string, S>, extra: Record<string, H5Node> = {}): H5Node {
  const links: Record<string, string> = {};
  for (const [k, s] of Object.entries(acq)) if (s.electrode) links[`/acquisition/${k}/electrode`] = `/general/intracellular_ephys/${s.electrode}`;
  for (const [k, s] of Object.entries(stim)) if (s.electrode) links[`/stimulus/presentation/${k}/electrode`] = `/general/intracellular_ephys/${s.electrode}`;
  const root = tree({
    acquisition: tree({ ...Object.fromEntries(Object.entries(acq).map(([k, s]) => [k, series(s)])), ...extra }),
    stimulus: tree({ presentation: tree(Object.fromEntries(Object.entries(stim).map(([k, s]) => [k, series(s)]))) }),
  });
  root.get_link = (p: string) => links[p] ?? "";
  return root;
}

const V = (mV: number[], o: Partial<S> = {}): S => ({ type: "CurrentClampSeries", unit: "volts", conversion: 1e-3, data: mV, ...o });
const I = (pA: number[], o: Partial<S> = {}): S => ({ type: "CurrentClampStimulusSeries", unit: "amperes", conversion: 1e-12, data: pA, ...o });

describe("pairing", () => {
  it("pairs by sweep_number, never by position, and lists the stimuli left over", () => {
    // names out of step and one stimulus more than responses, as in the Clampex files of 000292/000293
    const cell = cellFromNwb(file(
      { index_00: V([-70, -70], { sweep: 0 }), index_01: V([-71, -71], { sweep: 1 }) },
      { index_01: I([0, 0], { sweep: 0 }), index_03: I([10, 10], { sweep: 1 }), index_05: I([20, 20], { sweep: 2 }) },
    ), "a.nwb", "0", TOOL);
    expect(cell.sweeps.map((s) => [s.meta.response!.name, s.meta.stimulus!.name])).toEqual([["index_00", "index_01"], ["index_01", "index_03"]]);
    expect(cell.manifest.notes).toEqual(["1 stimulus series are paired with no response, so are not shown: index_05"]);
    expect(importChecks(cell, "file")[0]).toMatch(/^the file: 1 stimulus series are paired with no response/);
  });

  it("with two stimuli on one sweep number, takes the one on the response's electrode", () => {
    const cell = cellFromNwb(file(
      { AD0: V([-70], { sweep: 3, electrode: "e0" }), AD1: V([-65], { sweep: 3, electrode: "e1" }) },
      { DA0: I([0], { sweep: 3, electrode: "e0" }), DA1: I([5], { sweep: 3, electrode: "e1" }) },
    ), "a.nwb", "0", TOOL);
    expect(cell.sweeps.map((s) => s.meta.stimulus?.name)).toEqual(["DA0", "DA1"]);
    expect(cell.sweeps.every((s) => s.meta.flags.length === 0)).toBe(true);
    expect(cell.sweeps[1].meta.response!.electrode).toBe("e1");
  });

  it("does not pair two stimuli of one sweep number that no electrode tells apart, and says so", () => {
    const cell = cellFromNwb(file({ r: V([-70], { sweep: 1 }) }, { a: I([0], { sweep: 1 }), b: I([0], { sweep: 1 }) }), "a.nwb", "0", TOOL);
    expect(cell.sweeps[0].stimulus).toBeNull();
    expect(cell.sweeps[0].meta.flags).toContain("2 stimuli share this sweep number; none paired");
  });

  it("flags a stimulus shorter than its response, and draws and measures what is there", () => {
    const cell = cellFromNwb(file({ r: V([-70, -70, -70, -70], { sweep: 0 }) }, { s: I([0, 0], { sweep: 0 }) }), "a.nwb", "0", TOOL);
    expect(cell.sweeps[0].meta.flags).toContain("stimulus has 2 samples, response 4");
    expect(sweepWaves(cell, 0, "file")!.stim!.length).toBe(2);
  });
});

describe("what is not a series, not current clamp, or not timed", () => {
  it("keeps non-series entries out and names them", () => {
    const cell = cellFromNwb(file({ r: V([-70], { sweep: 0 }) }, { s: I([0], { sweep: 0 }) }, { notes: tree({}) }), "a.nwb", "0", TOOL);
    expect(cell.sweeps).toHaveLength(1);
    expect(cell.manifest.notes).toEqual(["1 entries are not series, so are not shown: acquisition/notes"]);
  });

  it("lists voltage-clamp, TTL and stimulus-as-response series but never measures them as a voltage (001510, 001893)", () => {
    const cell = cellFromNwb(file({
      vc: { type: "VoltageClampSeries", unit: "amperes", conversion: 1e-12, data: [5, 5], sweep: 0 },
      ttl: { type: "TimeSeries", unit: "volts", data: [0, 5] },
      cmd: { type: "CurrentClampStimulusSeries", unit: "amperes", data: [0, 1e-10] },
      cc: V([-70, -70], { sweep: 1 }),
    }, { vcs: { type: "VoltageClampStimulusSeries", unit: "volts", conversion: 1e-3, data: [-70, -70], sweep: 0 }, ccs: I([0, 0], { sweep: 1 }) }), "a.nwb", "0", TOOL);
    const byName = Object.fromEntries(cell.sweeps.map((s, i) => [s.meta.response!.name, i]));
    expect(cell.sweeps.filter((s) => isCurrentClamp(s.meta.response)).map((s) => s.meta.response!.name)).toEqual(["cc"]);
    for (const n of ["vc", "ttl", "cmd"]) expect(sweepWaves(cell, byName[n], "file")).toBeNull();
    expect(sweepWaves(cell, byName.cc, "file")).not.toBeNull();
    // a TTL has no command, so no "no stimulus" flag; a stimulus stored as a response is flagged
    expect(cell.sweeps[byName.ttl].meta.flags).toEqual([]);
    expect(cell.sweeps[byName.cmd].meta.flags).toEqual(["a CurrentClampStimulusSeries is stored under acquisition, where the responses go"]);
    expect(importNotes(cell)[0]).toBe("1 VoltageClampSeries, 1 CurrentClampStimulusSeries, 1 TimeSeries of 4 series are not current clamp: listed, not drawn or measured");
  });

  it("an I=0 sweep has no stimulus by design and is not flagged for it", () => {
    const cell = cellFromNwb(file({ z: V([-70], { type: "IZeroClampSeries", sweep: 0 }) }, {}), "a.nwb", "0", TOOL);
    expect(cell.sweeps[0].meta.flags).toEqual([]);
  });

  it("reads starting_time stored as an array of one (001893), writes a NaN one as null and flags it, and flags a missing rate", () => {
    const cell = cellFromNwb(file(
      { a: V([-70], { sweep: 0, t0: new Float64Array([0.89]) }), b: V([-70], { sweep: 1, t0: NaN }), c: V([-70], { sweep: 2, rate: null }) },
      { sa: I([0], { sweep: 0, t0: new Float64Array([0.89]) }), sb: I([0], { sweep: 1 }), sc: I([0], { sweep: 2, rate: null }) },
    ), "a.nwb", "0", TOOL);
    expect(cell.sweeps[0].meta.response!.startingTime).toBe(0.89);
    expect(cell.sweeps[0].meta.flags).toEqual([]);
    expect(cell.sweeps[1].meta.response!.startingTime).toBeNull();
    expect(cell.sweeps[1].meta.flags).toEqual(["response starting_time is NaN"]);
    expect(cell.sweeps[2].meta.flags).toContain("response has no sampling rate (starting_time has no rate)");
    expect(sweepWaves(cell, 2, "file")).toBeNull();
    expect(JSON.parse(JSON.stringify(cell.manifest)).sweeps[1].response.startingTime).toBeNull();
  });

  it("reads a sweep_number stored as a 64-bit integer", () => {
    const cell = cellFromNwb(file({ r: V([-70], { sweep: 7n }) }, { s: I([0], { sweep: 7n }) }), "a.nwb", "0", TOOL);
    expect(cell.sweeps[0].meta.response!.sweepNumber).toBe(7);
    expect(cell.sweeps[0].meta.stimulus!.name).toBe("s");
  });
});

describe("units that contradict the values", () => {
  const base: CcSeries = {
    name: "r", type: "CurrentClampSeries", unit: "volts", conversion: 1, offset: 0, rate: 10000, startingTime: 0, n: 3,
    dtype: "float32", sweepNumber: 0, stimulusDescription: "", description: "", at: 0,
  };
  const stim: CcSeries = { ...base, name: "s", type: "CurrentClampStimulusSeries", unit: "amperes" };

  it("takes a conversion stored as float32 as the scale it is (001893: 0.0010000000474974513)", () => {
    expect(flagsFor({ ...base, conversion: Math.fround(1e-3) }, { ...stim, conversion: Math.fround(1e-12) })).toEqual([]);
    expect(flagsFor({ ...base, conversion: 1e-12 }, stim)).toEqual(["response conversion 1e-12 does not scale a stored voltage to volts"]);
  });

  it("flags mV labelled volts with conversion 1, and pA labelled amperes with conversion 1 (001261)", () => {
    const mV = new Float32Array([-70, -69, 30]);
    const V_ = new Float32Array([-0.07, -0.069, 0.03]);
    const pA = new Float32Array([0, 100, 100]);
    const A = new Float32Array([0, 1e-10, 1e-10]);
    expect(flagsFor(base, stim, V_, A)).toEqual([]);
    expect(flagsFor(base, stim, mV, A)).toEqual(["by the file's unit and conversion the voltage sits beyond 1 V (median size); no cell does: it looks like mV labelled volts"]);
    expect(flagsFor(base, stim, V_, pA)).toEqual(["by the file's unit and conversion the stimulus reaches beyond 1 µA; no patch stimulus does: it looks like pA labelled amperes"]);
  });

  it("lets a person read the voltage by the file and the current as stored pA, or the other way round", () => {
    const raw = new Float32Array([100]);
    expect(inUnits(stim, raw, "file V, stored pA", "A")[0] * 1e12).toBeCloseTo(100, 4);
    expect(inUnits(base, new Float32Array([-0.07]), "file V, stored pA", "V")[0]).toBeCloseTo(-0.07, 7);
    expect(inUnits(base, new Float32Array([-70]), "stored mV, file A", "V")[0]).toBeCloseTo(-0.07, 7);
    expect(inUnits(stim, new Float32Array([1e-10]), "stored mV, file A", "A")[0] * 1e12).toBeCloseTo(100, 4);
  });
});

describe("large peaks and gaps", () => {
  it("flags a voltage above +60 mV on opening, and one beyond ±200 mV as such", () => {
    const at = (peak: number) => cellFromNwb(file({ r: V([-70, -70, peak], { sweep: 0 }) }, { s: I([0, 0, 0], { sweep: 0 }) }), "a.nwb", "0", TOOL);
    expect(importChecks(at(40), "file")).toEqual([]);
    expect(importChecks(at(75), "file")).toEqual(["the voltage peaks at 75.0 mV, above +60 mV: check the voltage gain or unit"]);
    expect(importChecks(at(250), "file")[0]).toMatch(/^the voltage reaches 250 mV, beyond ±200 mV/);
  });

  it("counts NaN samples as a note, not a flag, and keeps them out of the checks (001893 pads with NaN)", () => {
    const cell = cellFromNwb(file({ r: V([-70, -70, NaN, NaN], { sweep: 0 }) }, { s: I([0, 0, 0, 0], { sweep: 0 }) }), "a.nwb", "0", TOOL);
    expect(cell.sweeps[0].meta.flags).toEqual([]);
    expect(importChecks(cell, "file")).toEqual([]);
    expect(importNotes(cell)).toEqual(["1 current-clamp sweeps hold 2 samples that are NaN or infinite (not recorded): drawn as gaps; a measure whose window reaches them is empty"]);
  });
});

describe("a crossing that is not an AP", () => {
  it("flags a slow rise through 0 mV from a cell sitting near 0 mV (001893), never reporting it as a clean AP", () => {
    // 0.3 s at 10 kHz: −5 mV, then a 50 pA step from 0.1 s on which Vm creeps up to +5 mV
    const n = 3000;
    const v = Array.from({ length: n }, (_, i) => (i < 1000 ? -5 : -5 + Math.min(10, (i - 1000) * 0.01)));
    const a = Array.from({ length: n }, (_, i) => (i >= 1000 && i < 2500 ? 50 : 0));
    const cell = cellFromNwb(file({ r: V(v, { sweep: 0 }) }, { s: I(a, { sweep: 0 }) }), "a.nwb", "0", TOOL);
    const res = analyseCell(cell, PRESETS["Lab, other cells (2 V/s)"], "file");
    expect(res.rheobaseIndex).toBe(0);
    expect(res.checks.join("\n")).toMatch(/rises at most .* V\/s, below 10 V\/s: not an AP/);
    expect(res.checks.join("\n")).toMatch(/the rheobase sweep sits at -5.0 mV before its step/);
  });
});

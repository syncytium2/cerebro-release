import { describe, expect, it } from "vitest";
import { CC_FORMAT, commentsOf, protocolOf, readCcSweeps, scaled, type CcManifest, type CcSeries } from "./ccSweeps.ts";

const series = (over: Partial<CcSeries>): CcSeries => ({
  name: "s",
  type: "CurrentClampSeries",
  unit: "volts",
  conversion: 1e-3,
  offset: 0,
  rate: 10000,
  startingTime: 0,
  n: 3,
  dtype: "float32",
  sweepNumber: 0,
  stimulusDescription: "",
  description: { protocol: "step", comments: ["L5"] },
  at: 0,
  ...over,
});

function manifest(sweeps: CcManifest["sweeps"], count: number): CcManifest {
  return {
    format: CC_FORMAT,
    tool: { name: "test", version: "v1", versionDate: "2026-11-14", born: "2026-09-18", commit: "x", line: "test" },
    source: { file: "a.nwb", sha256: "0" },
    name: "a",
    subject: {},
    sessionDescription: "",
    experimentDescription: "",
    samples: { file: "a.cc.f32", dtype: "float32", endian: "little", count },
    sweeps,
  };
}

describe("readCcSweeps", () => {
  const buf = new Float32Array([-70, -69, -50, 0, 100, 100]).buffer;
  const m = manifest(
    [{ response: series({ at: 0 }), stimulus: series({ type: "CurrentClampStimulusSeries", unit: "amperes", conversion: 1e-12, at: 3 }), flags: [] }],
    6,
  );

  it("gives each sweep its own samples, as stored", () => {
    const cell = readCcSweeps(m, buf);
    expect(Array.from(cell.sweeps[0].response!)).toEqual([-70, -69, -50]);
    expect(Array.from(cell.sweeps[0].stimulus!)).toEqual([0, 100, 100]);
    expect(cell.sweeps[0].response).toBeInstanceOf(Float32Array);
  });

  it("refuses samples of the wrong length, a series past the end, and another format", () => {
    expect(() => readCcSweeps(m, new Float32Array(5).buffer)).toThrow(/bytes/);
    const past = manifest([{ response: series({ at: 4 }), stimulus: null, flags: [] }], 6);
    expect(() => readCcSweeps(past, buf)).toThrow(/runs past/);
    expect(() => readCcSweeps({ ...m, format: "other" }, buf)).toThrow(/format/);
  });

  it("keeps a missing stimulus as null and the flags as written", () => {
    const one = manifest([{ response: series({}), stimulus: null, flags: ["no stimulus with this sweep number"] }], 3);
    const cell = readCcSweeps(one, new Float32Array(3).buffer);
    expect(cell.sweeps[0].stimulus).toBeNull();
    expect(cell.sweeps[0].meta.flags).toEqual(["no stimulus with this sweep number"]);
  });
});

describe("scaled, protocolOf, commentsOf", () => {
  it("applies the file's conversion and offset only when asked", () => {
    const s = series({ conversion: 1e-3, offset: 0.5 });
    expect(Array.from(scaled(s, new Float32Array([1000, -1000])))).toEqual([1.5, -0.5]);
  });
  it("reads protocol and comments from a JSON description, and nothing from text", () => {
    expect(protocolOf(series({}))).toBe("step");
    expect(commentsOf(series({}))).toEqual(["L5"]);
    expect(protocolOf(series({ description: "plain text" }))).toBeNull();
    expect(commentsOf(series({ description: "plain text" }))).toEqual([]);
  });
});

import { describe, expect, it } from "vitest";
import { envelopeRange, minMaxEnvelope } from "./envelope.ts";
import { imagingToFileClock, matchKlab, readKlab, roiRange, type CellAsSaved } from "./klab.ts";
import { syntheticKlab, type SyntheticKlabInput } from "./klabSynthetic.ts";

const spikeFile: SyntheticKlabInput = {
  cell: "20250101a", revision: 2, sha256: "ab".repeat(32), times: [5, 20.5, 21, 150, 151.25], duration_s: 400,
  gaps: [{ start_s: 100, end_s: 110 }], timeZero: { series: 1 }, review: { reviewed: true },
};
const asSaved: CellAsSaved = { cell: "20250101a", sha256: "ab".repeat(32), n: 5, zeroSeries: 1, imaging: [], gaps: [{ start_s: 100, end_s: 110 }] };
const copy = (o: unknown) => JSON.parse(JSON.stringify(o)) as Record<string, any>;

describe("the lab imaging file (klab version 3)", () => {
  it("reads back what was written, bit for bit", () => {
    const k = readKlab(copy(syntheticKlab(spikeFile, "20250101_001")));
    expect(k.sliceId).toBe("20250101_001");
    expect(k.nFrames).toBe(4000);
    expect(k.rois).toEqual(["roi1", "roi2", "roi5"]);
    expect(k.target).toBe(0);
    expect(k.time[0]).toBe(0.0108);
    expect(k.dff.length).toBe(4000 * 3);
    expect(k.spikes?.source).toMatchObject({ cell: "20250101a", revision: 2, offset_s: 0, triggered_series: 1, reviewed: true });
    expect(k.regions.map((r) => r.name)).toEqual(["baseline", "treatment"]);
    expect(k.cleaning.map((c) => c.method)).toEqual(["blank", "onset-only", "roi-dropped"]);
    expect(k.warnings).toEqual([]);
    // the blanked frames are empty in every ROI, and the calcium follows the events
    const blank = k.cleaning[0];
    const inBlank = k.time.findIndex((t) => t > blank.start_s! + 0.2);
    expect(Number.isNaN(k.dff[inBlank])).toBe(true);
    expect(Number.isNaN(k.dff[2 * k.nFrames + inBlank])).toBe(true);
    const after = k.time.findIndex((t) => t > 21.05);
    expect(k.dff[after]).toBeGreaterThan(0.07);
    expect(roiRange(k, 0, 0, 40)![1]).toBeLessThan(0.02);
  });

  it("refuses a file that is not version 3, or does not prove itself", () => {
    const good = copy(syntheticKlab(spikeFile, "s"));
    expect(() => readKlab({ ...good, version: 2 })).toThrow(/only version 3/);
    expect(() => readKlab({ ...good, format: "other" })).toThrow(/format/);
    expect(() => readKlab({ ...good, exclusions: [] })).toThrow(/exclusions/);
    const altered = copy(good);
    altered.traces.dff_production.b64 = "AAAA" + altered.traces.dff_production.b64.slice(4);
    expect(() => readKlab(altered)).toThrow(/does not match its hash/);
    const rowMajor = copy(good);
    rowMajor.traces.dff_production.order = "row-major";
    expect(() => readKlab(rowMajor)).toThrow(/column-major/);
    const wrongShape = copy(good);
    wrongShape.n_frames = 3999;
    expect(() => readKlab(wrongShape)).toThrow(/shape/);
    const bridged = copy(good);
    bridged.cleaning[0].method = "linear-bridge";
    expect(() => readKlab(bridged)).toThrow(/linear-bridge/);
    const otherClock = copy(good);
    otherClock.spikes.clock = "patch";
    expect(() => readKlab(otherClock)).toThrow(/clock/);
    const target = copy(good);
    target.target_roi = 4;
    expect(() => readKlab(target)).toThrow(/target_roi/);
  });

  it("says so when a frame is empty outside every blanked span, and when an array has no hash", () => {
    const j = copy(syntheticKlab(spikeFile, "s"));
    j.cleaning = j.cleaning.filter((c: { method: string }) => c.method !== "blank");
    delete j.time.sha256;
    const k = readKlab(j);
    expect(k.warnings.some((w) => /empty \(NaN\) outside every blanked span/.test(w))).toBe(true);
    expect(k.warnings.some((w) => /time carries no hash/.test(w))).toBe(true);
  });

  it("draws only against the cell and the events it was exported with", () => {
    const k = readKlab(copy(syntheticKlab(spikeFile, "20250101_001")));
    // this cell names no pairing; the imaging file says it started with t = 0: drawn, and said
    const plain = matchKlab(k, asSaved);
    expect(plain.refusals).toEqual([]);
    expect(plain.notes.join(" ")).toMatch(/names no pairing/);
    expect(plain.offset_s).toBe(0);
    // another cell
    expect(matchKlab(k, { ...asSaved, cell: "20250101b" }).refusals.join(" ")).toMatch(/spike file of 20250101a; this is 20250101b/);
    // the same cell with other events (a review since, or another revision)
    expect(matchKlab(k, { ...asSaved, sha256: "cd".repeat(32), n: 6 }).refusals.join(" ")).toMatch(/revision 2 \(5 events\). The events here are not those \(6 events\)/);
    // the cell's own pairing says another series, or another offset
    const paired = { recording: "20250101_001", triggeredSeries: 1, offset_s: 0 };
    expect(matchKlab(k, { ...asSaved, imaging: [paired] })).toMatchObject({ refusals: [], notes: [] });
    expect(matchKlab(k, { ...asSaved, imaging: [{ ...paired, triggeredSeries: 3 }] }).refusals.join(" ")).toMatch(/series 1; this cell's pairing says series 3/);
    expect(matchKlab(k, { ...asSaved, imaging: [{ ...paired, offset_s: 12.5 }] }).refusals.join(" ")).toMatch(/shifted by 0 s; this cell's pairing gives 12.5 s/);
    // no pairing, and the imaging file's series is not this cell's t = 0
    expect(matchKlab(k, { ...asSaved, zeroSeries: 2 }).refusals.join(" ")).toMatch(/names no pairing/);
    // other gaps do not move the picture: said, not refused
    expect(matchKlab(k, { ...asSaved, gaps: [] })).toMatchObject({ refusals: [] });
    expect(matchKlab(k, { ...asSaved, gaps: [] }).notes.join(" ")).toMatch(/lists 1 gap .* this cell has 0/);
    // exported with no spike file
    const none = copy(syntheticKlab(spikeFile, "s"));
    none.spikes = null;
    expect(matchKlab(readKlab(none), asSaved).refusals.join(" ")).toMatch(/no spike file/);
  });

  it("places an imaging recording that started after t = 0 by the offset, cerebro's sign", () => {
    const later: SyntheticKlabInput = { ...spikeFile, timeZero: { series: 1, imaging: [{ recording: "20250101_002", triggeredSeries: 2, offset_s: 110 }] } };
    const k = readKlab(copy(syntheticKlab(later, "20250101_002")));
    expect(k.spikes?.source).toMatchObject({ offset_s: 110, triggered_series: 2 });
    const m = matchKlab(k, { ...asSaved, imaging: [{ recording: "20250101_002", triggeredSeries: 2, offset_s: 110 }] });
    expect(m).toMatchObject({ refusals: [], offset_s: 110 });
    // the event at 150 s on the cell's axis is 40 s into the imaging: the calcium steps up there
    expect(imagingToFileClock(40, m.offset_s)).toBe(150);
    const i = k.time.findIndex((t) => t > 40.05);
    expect(k.dff[i]).toBeGreaterThan(0.03);
    expect(k.dff[i - 3]).toBeLessThan(0.02);
    // the gap at 100 to 110 s ends where the imaging starts, so it is not one of the gaps during the imaging
    expect(m.notes).toEqual([]);
  });
});

describe("the low and high of a trace in each stretch", () => {
  it("keeps a one-sample event at its full height", () => {
    const y = new Float32Array(1000);
    y[437] = -80e-12;
    y[438] = 20e-12;
    const e = minMaxEnvelope(y, 0.5, 5e-5, 100);
    expect(e.min.length).toBe(10);
    expect(e.dt).toBeCloseTo(0.005, 12);
    expect(e.min[4]).toBe(Math.fround(-80e-12));
    expect(e.max[4]).toBe(Math.fround(20e-12));
    expect(e.min[3]).toBe(0);
    expect(envelopeRange(e, 0.5, 0.519)).toEqual([0, 0]);
    expect(envelopeRange(e, 0.5, 0.55)![0]).toBe(Math.fround(-80e-12));
    expect(envelopeRange(e, 2, 3)).toBeNull();
  });
  it("takes a last stretch that is short, and skips samples that are not numbers", () => {
    const e = minMaxEnvelope(Float32Array.from([1, 2, NaN, 4, 5]), 0, 1, 2);
    expect([...e.min]).toEqual([1, 4, 5]);
    expect([...e.max]).toEqual([2, 4, 5]);
    expect(() => minMaxEnvelope([1], 0, 1, 0)).toThrow();
  });
});

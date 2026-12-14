import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildSpikeFile, nextRevision, parseSpikeFile, seriesDropped, serializeSpikeFile, spikeFileName, timesSha256, type SpikeFileInput } from "./spikeFile.ts";

// A made-up cell: no lab data. The times are chosen to be awkward as decimals,
// so a reader that rounds anywhere fails the hash.
export const SYNTHETIC: SpikeFileInput = {
  cell: "20990101a",
  revision: 1,
  source: { kind: "patchmaster", file: "20990101a.dat", bytes: 123456, version: "synthetic", precision: "float64", note: null },
  timeZero: {
    series: 2, wave: "20990101ag1s2sw1t1", patchmasterTime: 5432789907.3182,
    localClock: "2099-01-01T12:18:27.318", chosenBy: "synthetic example: series 1 was a movement restart",
  },
  times: [0.1 + 0.2, 1 / 3, 59.719400000000004, 872.7578000000001, 1371.1700500488282, 2828.7945003250125, 4199.899999],
  duration_s: 4300.25,
  recorded_s: 4200.25,
  gaps: [{ start_s: 1500.125, end_s: 1600.125 }],
  series: [
    { series: 2, wave: "20990101ag1s2sw1t1", label: "LP 60min", offset_s: 0, duration_s: 1500.125, sampleInterval_s: 0.00005, events: 5 },
    { series: 3, wave: "20990101ag1s3sw1t1", label: "LP 60min", offset_s: 1600.125, duration_s: 2700.125, sampleInterval_s: 0.00005, events: 2 },
  ],
  excluded: [{ series: 1, wave: "20990101ag1s1sw1t1", label: "LP 60min", reason: "before t = 0: imaging was restarted" }],
  detection: {
    preset: "lp3.ibt", overrides: { peakThreshold_pA: 20 },
    settings: {
      preDerivSmooth: 20, derivSmooth: 1, derivThreshold_pA_ms: 20, derivMinWidth_ms: 0.5, windowSearch_ms: 2, sign: -1,
      peakThreshold_pA: 20, peakSmooth: 3, areaThreshold_pA_ms: 0, baseOffset_ms: 2, baseDuration_ms: 5,
      traceDuration_ms: 20, traceOffset_ms: 5,
    },
  },
  review: { reviewed: true, by: "td", at: "2099-01-02T15:00:00.000Z", rejected: 3, added: 1 },
  provenance: { tool: "cerebro spikeFile.test.ts", commit: null, created: "2099-01-02T15:00:00.000Z" },
};

const FIXTURE = join(import.meta.dirname, "..", "..", "fixtures", "spike-file", spikeFileName("20990101a", 1));

describe("spike file", () => {
  it("round-trips every time to the same double", async () => {
    const f = await buildSpikeFile(SYNTHETIC);
    const back = await parseSpikeFile(serializeSpikeFile(f));
    expect(back.times).toEqual(Array.from(SYNTHETIC.times));
    expect(back.times[0]).toBe(0.30000000000000004);
    expect(back).toEqual(f);
  });

  it("hashes the times as little-endian float64", async () => {
    // SHA-256 of no bytes, and of the 8 bytes of 1.0 (00 00 00 00 00 00 F0 3F), worked out with Python's hashlib
    expect(await timesSha256([1])).toBe("6c3c396ed6b5c36dcae172271f462051b1266b851e92df3deea8ac65478fd712");
    expect(await timesSha256([])).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
  });

  it("refuses a file whose times were altered, truncated or rounded", async () => {
    const text = serializeSpikeFile(await buildSpikeFile(SYNTHETIC));
    await expect(parseSpikeFile(text.replace("2828.7945003250125", "2828.79"))).rejects.toThrow(/hash/);
    const cut = JSON.parse(text);
    cut.times.pop();
    await expect(parseSpikeFile(JSON.stringify(cut))).rejects.toThrow(/n says/);
    await expect(parseSpikeFile(text.replace('"version": 1', '"version": 2'))).rejects.toThrow(/version/);
  });

  it("refuses to build from inconsistent input", async () => {
    await expect(buildSpikeFile({ ...SYNTHETIC, times: [1, NaN] })).rejects.toThrow(/finite/);
    await expect(buildSpikeFile({ ...SYNTHETIC, times: [1] })).rejects.toThrow(/account for/);
  });

  it("writes an empty cell as an explicit empty list", async () => {
    const f = await buildSpikeFile({ ...SYNTHETIC, times: [], series: SYNTHETIC.series.map((s) => ({ ...s, events: 0 })) });
    const text = serializeSpikeFile(f);
    expect(text).toContain('"times": []');
    expect((await parseSpikeFile(text)).n).toBe(0);
  });

  it("numbers revisions per cell", () => {
    const names = ["20990101a.r1.spikes.json", "20990101a.r3.spikes.json", "20990101as4.r7.spikes.json", "notes.txt"];
    expect(nextRevision("20990101a", names)).toBe(4);
    expect(nextRevision("20990101as4", names)).toBe(8);
    expect(nextRevision("20990102b", names)).toBe(1);
    expect(spikeFileName("20990101a", 4)).toBe("20990101a.r4.spikes.json");
  });

  it("matches the committed sample file that other tools test their readers on", async () => {
    expect(existsSync(FIXTURE), "fixtures/spike-file sample is missing").toBe(true);
    expect(readFileSync(FIXTURE, "utf8").replace(/\r\n/g, "\n")).toBe(serializeSpikeFile(await buildSpikeFile(SYNTHETIC)));
  });
});

describe("spike file edge cases", () => {
  it("stores a time of -0 as 0, so the file still matches its hash", async () => {
    const f = await buildSpikeFile({ ...SYNTHETIC, times: [-0, 1], series: [{ ...SYNTHETIC.series[0], events: 2 }] });
    expect(Object.is(f.times[0], 0)).toBe(true);
    expect((await parseSpikeFile(serializeSpikeFile(f))).n).toBe(2);
  });
});

describe("seriesDropped: what a new revision would take out of the newest file", () => {
  const held = {
    series: [{ series: 1 }, { series: 2 }],
    timeZero: { imaging: [{ recording: "20990101_290", triggeredSeries: 1 }] },
  };
  it("names the series and the imaging a save of another cell's series would drop", () => {
    expect(seriesDropped(held, [3])).toEqual({ series: [1, 2], imaging: ["20990101_290"] });
  });
  it("is empty when the new file holds every series the old one did", () => {
    expect(seriesDropped(held, [1, 2])).toEqual({ series: [], imaging: [] });
    expect(seriesDropped(held, [1, 2, 3])).toEqual({ series: [], imaging: [] });
  });
  it("reports a series left out of the same cell, for a person to confirm", () => {
    expect(seriesDropped(held, [1])).toEqual({ series: [2], imaging: [] });
  });
  it("reports nothing for a file that does not list its series", () => {
    expect(seriesDropped({ series: [] }, [3])).toEqual({ series: [], imaging: [] });
    expect(seriesDropped({}, [3])).toEqual({ series: [], imaging: [] });
  });
});

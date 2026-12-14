import { describe, expect, it } from "vitest";
import type { ApRecord } from "../../core/apInspect.ts";
import { apKeyOf, csv, derivation, get, markdown, merge, parseCsv, rowKey, sentence, tsv, upsert, withFields } from "./apList.ts";

const rec = (o: Record<string, string>): ApRecord => ({
  fields: Object.entries({
    threshold_mV: "-38.204",
    threshold_time_s: "0.532110",
    method: "d2",
    method_name: "2nd derivative cutoff",
    "param: cutoff": "10000 V/s²",
    "param: box2way smoothing": "7 samples (0.350 ms at 20000 Hz), after each derivative",
    file: "sub-1_icephys.nwb",
    file_sha256: "a".repeat(64),
    record: "sub-1",
    sweep: "12",
    sweep_number: "40",
    series: "CurrentClampSeries040",
    ap_index: "1",
    aps_in_sweep: "3",
    peak_time_s: "0.533",
    peak_mV: "31.5",
    step_pA: "100.0",
    sampling_rate_Hz: "20000",
    reading: "the file's own units and conversion",
    response_unit_as_stored: "volts, conversion 1, offset 0, <f4",
    stimulus_unit_as_stored: "amperes, conversion 1e-12, offset 0, <f4",
    flags: "",
    against_igor: "not a method in the lab's Igor code",
    cerebro: "cerebro v105, 2026-11-14 (born 2026-09-18)",
    read_at: "2026-11-14T20:00:00.000Z",
    ...o,
  }),
});

describe("the AP list", () => {
  it("keys rows by the file's SHA-256, not its name", () => {
    const a = rec({});
    const b = rec({ file: "renamed.nwb" });
    expect(rowKey(a)).toBe(rowKey(b));
    expect(rowKey(a)).not.toBe(rowKey(rec({ file_sha256: "b".repeat(64) })));
    expect(apKeyOf(a)).toBe(apKeyOf(rec({ method: "d1" })));
  });

  it("keeps the records of one file apart: a PatchMaster bundle gives one per current-clamp series", () => {
    const s3 = rec({ file: "20210826d.dat", record: "20210826d s5 0 to 50pA", sweep: "3" });
    const s8 = rec({ file: "20210826d.dat", record: "20210826d s8 0 to 50pA", sweep: "3" });
    expect(rowKey(s3)).not.toBe(rowKey(s8));
    expect(apKeyOf(s3)).not.toBe(apKeyOf(s8));
  });

  it("replaces a second reading of the same AP and method, and merges by the later reading", () => {
    const a = rec({});
    const a2 = rec({ threshold_mV: "-40", read_at: "2026-11-14T21:00:00.000Z" });
    expect(upsert([a], a2)).toEqual([a2]);
    expect(upsert([a], rec({ method: "d1" }))).toHaveLength(2);
    expect(merge([a2], [a])).toEqual([a2]);
    expect(merge([a], [a2])).toEqual([a2]);
  });

  it("puts added fields after the method's parameters", () => {
    const r = withFields(rec({}), [["methods_spread_mV", "2.400"]]);
    const keys = r.fields.map(([k]) => k);
    expect(keys.indexOf("methods_spread_mV")).toBe(keys.indexOf("param: box2way smoothing") + 1);
    expect(withFields(r, [["methods_spread_mV", "1"]]).fields.filter(([k]) => k === "methods_spread_mV")).toEqual([["methods_spread_mV", "1"]]);
  });

  it("states one AP as a sentence with its method, parameters, file, rate and units", () => {
    const t = sentence(withFields(rec({}), [["methods_spread_mV", "2.4"], ["methods_compared", "d1 -37.10, d2 -38.20"]]));
    expect(t).toMatch(/^Threshold −38\.20 mV by 2nd derivative cutoff \(cutoff 10000 V\/s²; box2way smoothing 7 samples/);
    expect(t).toContain("at t = 0.532110 s");
    expect(t).toContain("AP 1 of 3 in sweep_number 40");
    expect(t).toContain("100 pA step");
    expect(t).toContain("SHA-256 aaaaaaaaaaaa");
    expect(t).toContain("sampled at 20000 Hz, Vm stored as volts, conversion 1");
    expect(t).toContain("methods spread 2.4 mV");
  });

  it("writes a Markdown table and a derivation that names each method's parameters once", () => {
    const rs = [rec({}), rec({ ap_index: "2", threshold_mV: "-36.1" }), rec({ method: "d1", method_name: "1st derivative cutoff", "param: cutoff": "2 V/s" })];
    const md = markdown(rs).split("\n");
    expect(md[0]).toMatch(/^\| file \| SHA-256/);
    expect(md[1]).toMatch(/^\|---\|/);
    expect(md).toHaveLength(2 + 3 + 3);
    const d = derivation(rs, "cerebro v105", "2026-11-14");
    expect(d).toContain("M1. 2nd derivative cutoff (d2), 2 APs");
    expect(d).toContain("M2. 1st derivative cutoff (d1), 1 AP:");
    expect(d).toContain("    cutoff: 10000 V/s²");
    expect(d).toContain(`sub-1_icephys.nwb (SHA-256 ${"a".repeat(64)}): sampling rate 20000 Hz; Vm as stored: volts`);
    expect(d.trim().split("\n").at(-1)).toMatch(/^sub-1_icephys\.nwb\t40\t12\t1\/3\t\t100\.0\tM2\t-38\.204/);
  });

  it("reads back the CSV it writes, quotes, commas and provenance lines included", () => {
    const rs = [rec({ flags: 'peak 154.9 mV is above +60 mV, "check"' }), rec({ ap_index: "2" })];
    const back = parseCsv(csv(rs, ["one, provenance line"]));
    expect(back.map((r) => get(r, "flags"))).toEqual(['peak 154.9 mV is above +60 mV, "check"', ""]);
    expect(back.map(rowKey)).toEqual(rs.map(rowKey));
    expect(tsv(back)).toBe(tsv(rs));
    expect(() => parseCsv("a,b\n1,2\n")).toThrow(/not a list of APs/);
  });
});

// The window port against interface2's shipped windows.
//
// data/oracle/timing-windows/ (gitignored), copied 2026-12-03 from Dropbox data/:
// - senk_ttx_regions.csv: exports/bugarach/2026-09-23_revised_2v_long_senktide_ttx_STEPS_AND_PINS_EXCLUDED/regions.csv
//   (66 recordings, long_window_20).
// - apv_di_regions.csv, apv_male_regions.csv: f0_rebuild_20261202/exports/bugarach_eval/pilot-20260917_..._di_thr4x_
//   rigid_blanked_20261202_v2/regions.csv and pilot-20261020_..._male_... (long_window_20).
// - pairs5_windows.csv: the distinct (slice, window) rows of 2R/{di,male}_cohort_tracked_v2_20261202_PAIRS5_r3_
//   BLANKED_DEADROI/3x_sigma_est/*COMBINED_pairs5*_clean.csv, interface2 88aede2b.
//
// In regions.csv start_sec/end_sec are the periods (db4, the last open end already closed at the imaging end) and
// analysis_start_sec/analysis_end_sec the windows: the 20-min rule's input and output. pairs5 has no period columns,
// so its periods are taken from the region files of the same slices.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ORACLE_ROOT } from "../testing/oracle.ts";
import { closePeriods, pairWindows, regionWindows, type Period } from "./timingWindows.ts";

const DIR = join(ORACLE_ROOT, "timing-windows");
const have = (f: string) => existsSync(join(DIR, f));

function readCsv(f: string): Record<string, string>[] {
  const [head, ...lines] = readFileSync(join(DIR, f), "utf8").split(/\r?\n/).filter((l) => l.length > 0);
  const cols = head.split(",");
  return lines.map((l) => Object.fromEntries(l.split(",").map((v, i) => [cols[i], v])));
}

interface RegionRow { label: string; idx: number; start: number; end: number; aStart: number; aEnd: number }

function regionsBySlice(f: string): Map<string, RegionRow[]> {
  const m = new Map<string, RegionRow[]>();
  for (const r of readCsv(f)) {
    const row = { label: r.label, idx: Number(r.region_idx), start: Number(r.start_sec), end: Number(r.end_sec), aStart: Number(r.analysis_start_sec), aEnd: Number(r.analysis_end_sec) };
    if (!m.has(r.slice_id)) m.set(r.slice_id, []);
    m.get(r.slice_id)!.push(row);
  }
  for (const rows of m.values()) rows.sort((a, b) => a.idx - b.idx);
  return m;
}

const periodsOf = (rows: RegionRow[]): Period[] => closePeriods(rows.map((r) => ({ label: r.label, start: r.start, end: r.end })));

// The CSVs print seconds to at most 4 decimals (db4 minutes such as 69.9985 x 60).
const CLOSE = 1e-6;

const REGION_FILES = ["senk_ttx_regions.csv", "apv_di_regions.csv", "apv_male_regions.csv"];

describe.skipIf(!REGION_FILES.every(have))("long_window_20 vs interface2's regions.csv", () => {
  for (const f of REGION_FILES) {
    it(`gives every window of ${f}`, () => {
      const slices = regionsBySlice(f);
      let n = 0;
      const wrong: string[] = [];
      for (const [slice, rows] of slices) {
        const w = regionWindows(periodsOf(rows));
        rows.forEach((r, i) => {
          n++;
          if (Math.abs(w[i].start - r.aStart) > CLOSE || Math.abs(w[i].end - r.aEnd) > CLOSE) {
            wrong.push(`${slice} ${r.label}: cerebro ${w[i].start}-${w[i].end}, interface2 ${r.aStart}-${r.aEnd}`);
          }
        });
      }
      expect(wrong).toEqual([]);
      expect(n).toBeGreaterThan(0);
    });
  }
  it("covers the 66 senktide/TTX recordings", () => {
    expect(regionsBySlice("senk_ttx_regions.csv").size).toBe(66);
  });
});

describe.skipIf(!have("pairs5_windows.csv") || !have("apv_di_regions.csv") || !have("apv_male_regions.csv"))("pairs5 vs interface2's pairs5 exports", () => {
  it("gives every window of the 13 slices exported (DI 7, male 6)", () => {
    const periods = new Map([...regionsBySlice("apv_di_regions.csv"), ...regionsBySlice("apv_male_regions.csv")]);
    const rows = readCsv("pairs5_windows.csv");
    const slices = new Set(rows.map((r) => r.slice_id));
    expect(slices.size).toBe(13);
    const wrong: string[] = [];
    for (const slice of slices) {
      const got = pairWindows(periodsOf(periods.get(slice)!));
      const want = rows.filter((r) => r.slice_id === slice);
      if (got.windows.length !== want.length) wrong.push(`${slice}: cerebro ${got.windows.length} windows, interface2 ${want.length}`);
      for (const r of want) {
        const w = got.windows.find((x) => x.name === r.window_id);
        if (!w || w.pair !== Number(r.pair_id) || w.role !== r.pair_role || Math.abs(w.start - Number(r.win_start_sec)) > CLOSE || Math.abs(w.end - Number(r.win_end_sec)) > CLOSE) {
          wrong.push(`${slice} ${r.window_id}: cerebro ${w ? `${w.pair} ${w.role} ${w.start}-${w.end}` : "none"}, interface2 ${r.pair_id} ${r.pair_role} ${r.win_start_sec}-${r.win_end_sec}`);
        }
      }
      if (got.overlap) wrong.push(`${slice}: overlap`);
    }
    expect(wrong).toEqual([]);
  });
});

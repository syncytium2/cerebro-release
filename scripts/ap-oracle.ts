// Compare cerebro's AP measures with Igor's APpropV2_2 output on the lab's own experiments.
//
//   node scripts/ap-oracle.ts CASES_DIR [--verbose]
//
// The cases come from tools/pxp_ap_oracle.py: each run of an AP macro, its sweeps (float32 as Igor stored them) and
// the table Igor wrote. For each sweep, cerebro measures the first AP with the run's own settings (method, cutoff,
// delay, smoothing, and the window about the level crossing: 5 ms before and 10 after in the old code, 10 and 20
// since June 2024) and the result is set beside Igor's row for the same AP.
//
// Two sets of cases (docs/parity.md):
// - data/oracle/ap/cases: `ap2ndDer(10000,0.5,7)`, the current code, 2nd derivative. Its minThreshold column (the
//   minimum of the box2way-smoothed dV/dt from the step onset + 0.5 ms to the dV/dt peak) checks the very wave the
//   current 1st-derivative method searches.
// - data/oracle/ap-d1/cases: `ap()`, the 1st-derivative macro the lab used until June 2024 (code "old"): dV/dt not
//   smoothed, the search from the dV/dt peak back to x = 0. Its table has no threshold time, so Igor's is taken from
//   what the run printed ("ap thresh info": threshold_time - APloc, 6 significant digits) and the table's exact
//   peak time.

import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { differentiate, wave, waveStats } from "../src/core/igorOps.ts";
import { PRESETS, box2way, firstAp, type ApQcSettings, type Method } from "../src/core/apQc.ts";

interface Manifest {
  experiment: string;
  call: string;
  method: Method | null;
  /** "old": the ap() macro's code (before 71f9a78, 2024-06-11); "current" or absent: 26e000e onwards. */
  code?: "old" | "current";
  cutoff: number;
  delay_s: number;
  dsmooth: number;
  front_ms?: number;
  back_ms?: number;
  /** For "old": per wave, each AP's printed [threshold, threshold_time, threshold_time - APloc]. */
  printed?: Record<string, number[][]>;
  columns: string[];
  rows: number[][];
  waves: { iwave: number; name: string; file: string; dx: number; x0: number; npnts: number }[];
}

export interface Comparison {
  experiment: string;
  run: string;
  wave: string;
  method: Method;
  code: "old" | "current";
  igor: Record<string, number>;
  ours: Record<string, number | null>;
}

export function settingsFor(m: Manifest): ApQcSettings {
  const s = structuredClone(PRESETS["Lab, other cells (2 V/s)"]);
  s.preset = `Igor run: ${m.call}`;
  s.dsmooth = m.dsmooth;
  if (m.front_ms !== undefined) s.front_ms = m.front_ms;
  if (m.back_ms !== undefined) s.back_ms = m.back_ms;
  if (m.method === "d2") (s.d2Cutoff_Vps2 = m.cutoff), (s.reference = "d2");
  else (s.d1Cutoff_Vps = m.cutoff), (s.reference = "d1");
  return s;
}

export function compareCases(root: string): Comparison[] {
  const out: Comparison[] = [];
  for (const exp of readdirSync(root).sort()) {
    for (const run of readdirSync(join(root, exp)).sort()) {
      const dir = join(root, exp, run);
      if (!existsSync(join(dir, "manifest.json"))) continue;
      const m = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8")) as Manifest;
      const col = (name: string) => m.columns.indexOf(name);
      const s = settingsFor(m);
      const code = m.code ?? "current";
      for (const w of m.waves) {
        // Igor's first AP in this wave: the lowest spike index among its rows
        const rows = m.rows.filter((r) => r[col("iwave")] === w.iwave).sort((a, b) => a[col("spike")] - b[col("spike")]);
        if (!rows.length) continue;
        const r = rows[0];
        const buf = readFileSync(join(dir, w.file));
        const y = new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
        const v = wave(y, w.dx, w.x0);
        const end = w.x0 + (y.length - 1) * w.dx;
        // Igor takes APs from the whole wave. The current code searches back from the dV/dt peak to the delay, as
        // cerebro does to the step onset; the old code searched to x = 0, so for it the "step" starts at the wave's
        // start (which also lets in an AP before the delay, as Igor did).
        const on = code === "old" ? w.x0 : m.delay_s;
        const ap = firstAp(v, { on, off: end, amp: 1e-10, base: 0 }, s);
        const thr = ap?.thresholds.find((t) => t.method === s.reference) ?? null;
        const igor = Object.fromEntries(m.columns.map((c, i) => [c, r[i]]));
        if (code === "old") {
          const p = m.printed?.[w.name]?.[0];
          if (p) igor.threshold_time_minus_delay = igor.APloc_corrected + p[2]; // (APloc - delay) + (thr_t - APloc)
        }
        const ours: Record<string, number | null> = {
          threshold: thr?.v_mV != null ? thr.v_mV / 1e3 : null,
          threshold_time_minus_delay: thr?.t != null ? thr.t - m.delay_s : null,
          APloc_corrected: ap ? ap.peakTime - m.delay_s : null,
          APamp: ap ? ap.peak_mV / 1e3 : null,
          APampRel: ap?.amplitude_mV != null ? ap.amplitude_mV / 1e3 : null,
          APfwhm: ap?.halfWidth_ms != null ? ap.halfWidth_ms / 1e3 : null,
          dAPriseMax: ap ? ap.maxDvdt_Vps : null,
          AHPamp: ap?.ahp_mV != null ? ap.ahp_mV / 1e3 : null,
          AHPloc: ap?.ahpTime_ms != null ? ap.ahpTime_ms / 1e3 : null,
        };
        if (ap && "minThreshold" in igor) {
          // APpropV2_2 (current): wavestats/R=(delay+0.0005, dpeak_time) sdw, where sdw = box2way(dV/dt, dsmooth)
          const st = waveStats(box2way(differentiate(v), s.dsmooth), m.delay_s + 0.0005, ap.dpeakTime);
          ours.minThreshold = st.min;
          ours.minThreshold_time = st.minLoc - m.delay_s;
        }
        out.push({ experiment: m.experiment, run, wave: w.name, method: s.reference, code, igor, ours });
      }
    }
  }
  return out;
}

const MEASURES: [string, number, string][] = [
  // name, scale for display, unit
  ["threshold", 1e3, "mV"],
  ["threshold_time_minus_delay", 1e3, "ms"],
  ["APloc_corrected", 1e3, "ms"],
  ["APamp", 1e3, "mV"],
  ["APampRel", 1e3, "mV"],
  ["APfwhm", 1e3, "ms"],
  ["dAPriseMax", 1, "V/s"],
  ["AHPamp", 1e3, "mV"],
  ["AHPloc", 1e3, "ms"],
  ["minThreshold", 1, "V/s"],
  ["minThreshold_time", 1e3, "ms"],
];

if (import.meta.url === `file://${process.argv[1]}`) {
  const root = process.argv[2];
  if (!root) {
    console.error("usage: node scripts/ap-oracle.ts CASES_DIR [--verbose]");
    process.exit(2);
  }
  const cs = compareCases(root);
  console.log(`${cs.length} APs, from ${new Set(cs.map((c) => c.experiment)).size} experiments`);
  for (const [k, sc, u] of MEASURES) {
    const have = cs.filter((c) => k in c.igor && Number.isFinite(c.igor[k]));
    if (!have.length) continue;
    const d = have.filter((c) => c.ours[k] != null).map((c) => Math.abs((c.ours[k] as number) - c.igor[k]) * sc);
    const missing = have.filter((c) => c.ours[k] == null).length;
    d.sort((a, b) => a - b);
    const q = (p: number) => d[Math.min(d.length - 1, Math.floor(p * d.length))];
    const exact = d.filter((x) => x <= 1e-6 * Math.max(1, sc)).length;
    console.log(`${k.padEnd(28)} n ${d.length}${missing ? ` (+${missing} none)` : ""}  |difference| median ${q(0.5)?.toPrecision(3)} ${u}, 95% ${q(0.95)?.toPrecision(3)}, max ${d[d.length - 1]?.toPrecision(3)}; within 1e-6: ${exact}`);
  }
  if (process.argv.includes("--verbose")) {
    for (const c of cs) {
      const t = c.ours.threshold;
      console.log(`${c.wave}: threshold Igor ${(c.igor.threshold * 1e3).toFixed(3)} mV, cerebro ${t == null ? "none" : (t * 1e3).toFixed(3)} mV; time Igor ${(c.igor.threshold_time_minus_delay * 1e3).toFixed(3)} ms, cerebro ${c.ours.threshold_time_minus_delay == null ? "none" : ((c.ours.threshold_time_minus_delay as number) * 1e3).toFixed(3)} ms`);
    }
  }
}

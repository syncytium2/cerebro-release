// cerebro's port of IPFX's threshold (src/core/ipfx.ts) against IPFX itself, on AP cases.
//
//   node scripts/ipfx-compare.ts CASES_ROOT IPFX.jsonl [--version]
//
// IPFX.jsonl comes from tools/ipfx_cases.py on the same CASES_ROOT (the AP-oracle layout). For every sweep and every
// filter it ran, cerebro finds IPFX's spikes with the same settings, and every threshold and peak index is compared.
// Then the "ipfx" method of apQc.ts is compared on each sweep's first AP: the threshold IPFX gives for the spike
// whose peak is the AP's.

import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { wave } from "../src/core/igorOps.ts";
import { IPFX_DEFAULTS, ipfxSpikes } from "../src/core/ipfx.ts";
import { PRESETS, firstAp } from "../src/core/apQc.ts";
import { toolVersion } from "./toolVersion.ts";

const v = toolVersion();
const line = `cerebro ${v.version}, ${v.versionDate} (born ${v.born})`;
if (process.argv.includes("--version")) {
  console.log(line);
  process.exit(0);
}
const [root, jsonl] = process.argv.slice(2);
if (!root || !jsonl) {
  console.error("usage: node scripts/ipfx-compare.ts CASES_ROOT IPFX.jsonl");
  process.exit(2);
}
const lines = readFileSync(jsonl, "utf8").trim().split("\n").map((l) => JSON.parse(l));
const head = lines.shift();
console.log(`${line}; IPFX ${head.ipfx} via ${head.tool.line}`);
const ref = new Map(lines.map((r) => [`${r.exp}/${r.run}/${r.wave}`, r]));
let sweeps = 0, same = 0, errSame = 0, firstSame = 0, firstN = 0;
const diffs: string[] = [];
for (const exp of readdirSync(root).sort()) {
  for (const run of readdirSync(join(root, exp)).sort()) {
    const dir = join(root, exp, run);
    if (!existsSync(join(dir, "manifest.json"))) continue;
    const m = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
    for (const w of m.waves) {
      const r = ref.get(`${exp}/${run}/${w.name}`);
      if (!r) continue;
      const buf = readFileSync(join(dir, w.file));
      const y = new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
      const t = Float64Array.from(y, (_, i) => w.x0 + i * w.dx);
      const mv = Float64Array.from(y, (x) => x * 1e3);
      for (const [f, want] of Object.entries(r.by_filter) as [string, { threshold?: number[]; peak?: number[]; error?: string }][]) {
        sweeps++;
        const s = { ...IPFX_DEFAULTS, filter_kHz: Number(f) };
        const got = ipfxSpikes(mv, t, m.delay_s, t[t.length - 1], s);
        if (want.error) {
          if (got.error === want.error) errSame++;
          else diffs.push(`${exp}/${run}/${w.name} filter ${f}: IPFX raised "${want.error}", cerebro ${got.error ?? "did not"}`);
          continue;
        }
        const a = got.spikes.map((x) => x.threshold).join(","), b = want.threshold!.join(",");
        const pa = got.spikes.map((x) => x.peak).join(","), pb = want.peak!.join(",");
        if (a === b && pa === pb) same++;
        else diffs.push(`${exp}/${run}/${w.name} filter ${f}: thresholds ${a} vs IPFX ${b}; peaks ${pa} vs ${pb}`);
        // the apQc method, on the first AP at the AP level
        const st = structuredClone(PRESETS["Lab, other cells (2 V/s)"]);
        st.methods = { d1: false, d2: false, frac: false, d2max: false, d3max: false, ipfx: true };
        st.reference = "ipfx";
        st.ipfx = s;
        const ap = firstAp(wave(y, w.dx, w.x0), { on: m.delay_s, off: t[t.length - 1], amp: 1e-10, base: 0 }, st);
        const thr = ap?.thresholds[0];
        if (!ap || !want.peak!.length) continue;
        firstN++;
        const k = want.peak!.reduce((bi, p, i) => (Math.abs(t[p] - ap.peakTime) < Math.abs(t[want.peak![bi]] - ap.peakTime) ? i : bi), 0);
        if (thr?.t != null && Math.abs(thr.t - t[want.threshold![k]]) < w.dx / 2) firstSame++;
        else diffs.push(`${exp}/${run}/${w.name} filter ${f}: first AP's ipfx threshold ${thr?.t ?? thr?.note} vs IPFX ${t[want.threshold![k]]}`);
      }
    }
  }
}
console.log(`sweep runs: ${sweeps}; every threshold and peak index the same: ${same}; the same error raised: ${errSame}; first AP's ipfx threshold the same sample: ${firstSame} of ${firstN}`);
for (const d of diffs.slice(0, 20)) console.log("  " + d);
if (diffs.length > 20) console.log(`  … ${diffs.length - 20} more`);
process.exit(diffs.length ? 1 : 0);

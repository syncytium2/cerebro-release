// The smart conc port against Igor's own _sct waves.
//
// Cases come from tools/pxp_sct.py --oracle, one JSON per _sct wave found in a
// lab experiment: the series' start times, lengths and peak times as Igor held
// them, and the _sct Igor produced. data/oracle/ is never committed, so on a
// fresh clone this suite skips.
//
// One thing is inferred, not read: which series Igor concatenated. Igor does not
// store the selection, so the tool picks the series whose shifted peak times
// account for every _sct value, and settles series without events by the
// recorded time in the wave note. So membership, and RECDURATION where a cell has
// event-less series, are not independent checks. The arithmetic is: the offsets,
// the order, every event time, the total duration and every gap still have to
// come out of the port as Igor wrote them.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { smartConc } from "./smartConc.ts";
import { ORACLE_ROOT } from "../testing/oracle.ts";

interface Case {
  cell: string;
  source: string;
  sctType: "float32" | "float64";
  note: Record<string, string>;
  series: { name: string; start: number; duration: number; peakTimes: number[]; peakTimesType: string }[];
  sct: number[];
}

const dir = join(ORACLE_ROOT, "smartconc");
const files = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".json")).sort() : [];

describe.skipIf(files.length === 0)("smartConc vs Igor _sct", () => {
  for (const file of files) {
    const c = JSON.parse(readFileSync(join(dir, file), "utf8")) as Case;
    it(`${c.cell} (${c.source}): ${c.sct.length} events from ${c.series.length} series`, () => {
      const r = smartConc(c.series);
      expect(r.times.length).toBe(c.sct.length);
      // Igor's _sct takes the type of the first _ptb: float32 in a few older experiments
      const got = c.sctType === "float32" ? Array.from(r.times, Math.fround) : Array.from(r.times);
      let worst = 0;
      for (let i = 0; i < got.length; i++) worst = Math.max(worst, Math.abs(got[i] - c.sct[i]));
      expect(worst).toBe(0);

      // The wave note holds num2str output, which keeps 5 significant digits
      const near = (igor: string | undefined, mine: number) => {
        if (igor === undefined || igor === "") return;
        const unit = mine === 0 ? 1e-4 : 10 ** (Math.floor(Math.log10(Math.abs(mine))) - 4);
        expect(Math.abs(Number(igor) - mine)).toBeLessThanOrEqual(0.5001 * unit);
      };
      near(c.note.DURATION, r.duration);
      near(c.note.RECDURATION, r.recDuration);
      near(c.note.GAPDURATION, r.gapDuration);
      const list = (s: string | undefined) => (s ?? "").split(",").filter((x) => x !== "").map(Number);
      if (c.note.GAPSTARTS !== undefined) {
        const starts = list(c.note.GAPSTARTS);
        const ends = list(c.note.GAPENDS);
        expect(r.gapStarts.length).toBe(starts.length);
        starts.forEach((g, i) => near(String(g), r.gapStarts[i]));
        ends.forEach((g, i) => near(String(g), r.gapEnds[i]));
      }
    });
  }
});

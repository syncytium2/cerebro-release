// The PatchMaster reader against Igor's reader, sample for sample.
//
// Oracle: 20200724a (loose patch, 9 series x 1 sweep x 1 trace, int16 at
// 10 kHz), read by readHEKAfiles_v9_0.ipf into 20200724a analysis.pxp. Igor
// stores each sweep as float32 of (raw * TrDataScaler), so the comparison is
// Math.fround(ours) === Igor's value: exact, not within a tolerance.

import { describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { igorWaveName, openHeka, readTrace, wallClock } from "./heka.ts";
import { fileSource } from "../node/fileSource.ts";
import { noteKeys, oracleCell } from "../testing/oracle.ts";

const cell = oracleCell("20200724a");
const ready = cell !== null && existsSync(cell.datPath);

describe.skipIf(!ready)("HEKA reader vs Igor: 20200724a", () => {
  it("reads every sweep Igor read, identically", async () => {
    const c = cell!;
    const src = await fileSource(c.datPath);
    try {
      const f = await openHeka(src);
      const seen: string[] = [];
      for (const g of f.groups)
        for (const s of g.series)
          for (const sw of s.sweeps)
            for (const t of sw.traces) {
              const name = igorWaveName(c.cell, g, s, sw, t);
              if (!c.waves[name]) continue;
              seen.push(name);
              const igor = c.wave(name);
              const ours = await readTrace(f, t);
              expect(ours.length, name).toBe(igor.length);
              expect(t.xInterval, name).toBe(c.waves[name].dx);
              let mismatches = 0;
              let first = -1;
              for (let i = 0; i < ours.length; i++) {
                if (Math.fround(ours[i]) !== igor[i]) {
                  if (first < 0) first = i;
                  mismatches++;
                }
              }
              expect(mismatches, `${name}: first mismatch at ${first}`).toBe(0);

              const note = noteKeys(c.waves[name].note);
              expect(s.label, name).toBe(note.LABEL);
              // START is Igor's printout of SwTime to 20 significant digits
              expect(sw.time, name).toBeCloseTo(Number(note.START), 6);
              // TIME is Igor's clock printout to a tenth of a second. Igor rounds
              // the tenths without carrying into the seconds (50.998 prints as
              // "50.9"), so agreement is to within 0.1 s, not 0.05.
              const [h, m, sec] = wallClock(sw.time).slice(11).split(":").map(Number);
              const [ih, im, isec] = note.TIME.split(":").map(Number);
              const diff = h * 3600 + m * 60 + sec - (ih * 3600 + im * 60 + isec);
              expect(Math.abs(diff), name).toBeLessThan(0.1);
            }
      expect(seen.length).toBe(9);
    } finally {
      await src.close();
    }
  }, 120_000);
});

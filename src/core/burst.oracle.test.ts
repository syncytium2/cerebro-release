// The burst port against Igor's stored variable-burst-window output for cell
// 20240827a: 1,300 events over 70 minutes with one 27 s gap, 91 burst windows
// (0.10 to 1.00 s), in 20240827sct.pxp under root:SCIW.
//
// Which Igor code wrote it: the smart-concatenate panel's VBW tab, which runs
// backwardsBanalysis ("banalysis vAGG.ipf"), NOT the AGG VBW panel that
// burst.ts follows. The two share the detection loop, so this checks that loop
// and the gap relations exactly, and the summaries as far as that routine's
// rounding allows. What is specific to the AGG panel (regions, eventMinBurstWin,
// the window with the most bursts, rates over the region's length) is not
// checked by it.
//
// To reproduce that routine, three of its habits are given to the port as inputs:
// - Gap times and the duration as it held them: read from the wave note at 5
//   significant digits into single-precision waves.
// - Intervals in single precision (ts_JPintervalsFromTime). This matters once:
//   two intervals of 0.31 s are not bursts at the 0.31 s window in single
//   precision, and would be in double (2 single spikes more, see burst.ts).
// - Rates divided by the recorded duration from the note.
//
// What is asserted:
// - The gap relations (3 waves, 1,300 points) are identical.
// - At every window: bursts, single spikes and both flag counts are identical;
//   the means and rates agree to the 5 significant digits Igor kept.
// - At every window: the duration of every burst (Igor's _bds waves).
// - At the last window run (1.00 s), every stored detail: which events start
//   bursts, spikes per burst, which events are in bursts and which are single,
//   every flag, every interval in both lists.

import { describe, expect, it } from "vitest";
import { backwardsIntervals, burstWindows, detectBursts, relationToGaps, summarizeBursts, variableBurstWindow } from "./burst.ts";
import { noteKeys, oracleCell } from "../testing/oracle.ts";

const detail = oracleCell("20240827a_burst");
const sweep = oracleCell("20240827a_vbw");

/** num2str keeps 5 significant digits, and the wave it lands in is single precision. */
const FIVE_DIGITS = 6e-5;

describe.skipIf(!detail || !sweep)("burst analysis vs Igor's smart-concatenate panel: 20240827a", () => {
  const d = detail!;
  const v = sweep!;
  const setup = () => {
    const times = d.wave("20240827a_sct") as Float64Array;
    const note = noteKeys(d.waves["20240827a_sct"].note);
    const list = (s: string) => s.split(",").filter((x) => x !== "").map((x) => Math.fround(Number(x)));
    const rec = { duration: Math.fround(Number(note.DURATION)), gapStarts: list(note.GAPSTARTS), gapEnds: list(note.GAPENDS) };
    const intervals = backwardsIntervals(times, "single");
    return { times, rec, intervals, recorded: Number(note.RECDURATION), gaps: relationToGaps(times, rec) };
  };

  it("the inputs are the ones this test was worked out with", () => {
    const { times, rec, recorded } = setup();
    expect(times.length).toBe(1300);
    expect(rec).toEqual({ duration: Math.fround(4217.3), gapStarts: [Math.fround(3282.1)], gapEnds: [Math.fround(3309.2)] });
    expect(recorded).toBe(4190.2);
    expect([...d.wave("gSwPlusE")]).toEqual([...rec.gapStarts, rec.duration]);
    expect([...d.wave("gEwPlusS")]).toEqual([0, ...rec.gapEnds]);
  });

  it("relates every event to the gaps as Igor did", () => {
    const { gaps } = setup();
    expect([...gaps.backToGap]).toEqual([...d.wave("backIntervalsToGaps")]);
    expect([...gaps.forwardToGap]).toEqual([...d.wave("forwardIntervalsToGaps")]);
    expect([...gaps.gapInInterval]).toEqual([...d.wave("intervalGapFlag")]);
  });

  it("agrees at all 91 burst windows: counts exactly, means and rates to Igor's 5 digits, every burst's duration", () => {
    const { times, intervals, recorded, gaps } = setup();
    const bww = v.wave("forza_bww");
    expect(bww.length).toBe(91);
    const igor = (name: string) => v.wave(`forza_${name}`);
    const close = (ours: number, theirs: number, what: string) => {
      if (Number.isNaN(theirs)) expect(ours, what).toBeNaN();
      else expect(Math.abs(ours - theirs) / Math.abs(theirs || 1), what).toBeLessThan(FIVE_DIGITS);
    };
    for (let k = 0; k < bww.length; k++) {
      const bw = 0.1 + 0.01 * k; // ts_vbanalysis: bstart + bdelta * ibw
      expect(Math.fround(bw)).toBe(bww[k]);
      const det = detectBursts(times, bw, gaps, intervals);
      const s = summarizeBursts(det, { start: -Infinity, end: Infinity, rateDuration: recorded });
      const at = `window ${k} (${bw} s)`;
      expect(s.bursts, `bn, ${at}`).toBe(igor("bn")[k]);
      expect(s.singleSpikes, `ssn, ${at}`).toBe(igor("ssn")[k]);
      expect(s.flaggedBursts, `bdoubts, ${at}`).toBe(igor("bdoubts")[k]);
      expect(s.flaggedSingleSpikes, `ssdoubts, ${at}`).toBe(igor("ssdoubts")[k]);
      close(s.meanBurstDuration, igor("mbd")[k], `mbd, ${at}`);
      close(s.spikesPerBurst, igor("spb")[k], `spb, ${at}`);
      close(s.burstFrequency, igor("bf")[k], `bf, ${at}`);
      close(s.singleSpikeFrequency, igor("ssf")[k], `ssf, ${at}`);
      close(s.totalFrequency, igor("tf")[k], `tf, ${at}`);
      close(s.meanInterEventInterval, igor("inter")[k], `inter, ${at}`);
      close(s.meanIntraBurstInterval, igor("intra")[k], `intra, ${at}`);

      // every burst's duration; Igor names the wave with num2str(window)
      const name = `forza_bw_${Number(bw.toPrecision(5))}_bds`;
      const bds = v.wave(name);
      expect(det.bursts.length, name).toBe(bds.length);
      for (let b = 0; b < bds.length; b++) expect(Math.abs(det.bursts[b].duration - bds[b]), `${name}[${b}]`).toBeLessThan(1e-5);
    }
  });

  it("agrees on every stored detail of the last window run, 1.00 s", () => {
    const { times, intervals, gaps } = setup();
    const det = detectBursts(times, 0.1 + 0.01 * 90, gaps, intervals);
    const f32 = (a: number[]) => a.map(Math.fround);

    expect(det.bursts.map((b) => b.startIndex)).toEqual([...d.wave("burstStartPoints")]);
    expect(f32(det.bursts.map((b) => b.startTime))).toEqual([...d.wave("burstStartTimes")]);
    expect(det.bursts.map((b) => b.spikes)).toEqual([...d.wave("burstSpikes")]);
    expect(det.bursts.map((b) => (b.flagged ? 1 : 0))).toEqual([...d.wave("burstDoubts")]);
    const durations = d.wave("burstDurations");
    det.bursts.forEach((b, i) => expect(Math.abs(b.duration - durations[i]), `burstDurations[${i}]`).toBeLessThan(1e-5));

    expect(det.burstSpikeIndices).toEqual([...d.wave("burstpoints")]);
    expect(f32(det.burstSpikeTimes)).toEqual([...d.wave("burstTimes")]);
    expect([...det.inBurst]).toEqual([...d.wave("20240827a_sct_inf")]);

    expect(det.singles.map((s) => s.index)).toEqual([...d.wave("sspoints")]);
    expect(f32(det.singles.map((s) => s.time))).toEqual([...d.wave("ssTimes")]);
    expect(det.singles.map((s) => (s.flagged ? 1 : 0))).toEqual([...d.wave("ssDoubts")]);

    expect(det.intraIntervals.map((x) => x.interval)).toEqual([...d.wave("intra_Intervals")]);
    expect(det.interIntervals.map((x) => x.interval)).toEqual([...d.wave("inter_Intervals")]);
  });

  it("differs from the double-precision rule only where an interval equals the window", () => {
    const { times, gaps, intervals } = setup();
    const differing: number[] = [];
    for (let k = 0; k < 91; k++) {
      const bw = 0.1 + 0.01 * k;
      const single = detectBursts(times, bw, gaps, intervals);
      const double = detectBursts(times, bw, gaps);
      if (single.singles.length !== double.singles.length || single.bursts.length !== double.bursts.length) differing.push(k);
    }
    expect(differing).toEqual([21]); // 0.31 s: two intervals of 0.31 s
  });

  it("reproduces Igor's stored counts through the setting, and differs from them by default at that one window", () => {
    const { times, rec } = setup();
    const windows = burstWindows(0.1, 0.01, 91);
    const count = (v: ReturnType<typeof variableBurstWindow>) => v.detections.map((x) => x.singles.length);
    const stored = [...v.wave("forza_ssn")];
    expect(count(variableBurstWindow(times, windows, rec, "single"))).toEqual(stored);
    const byDefault = count(variableBurstWindow(times, windows, rec));
    expect(byDefault[21]).toBe(923);
    expect(stored[21]).toBe(925);
    expect(byDefault.filter((n, k) => n !== stored[k])).toHaveLength(1);
  });
});

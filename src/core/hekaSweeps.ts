// A PatchMaster bundle (.dat) as current-clamp records for the current-clamp page: one record per series recorded in
// current clamp, its sweeps in cerebro's sweep format (ccSweeps.ts), as an NWB file is read by nwbSweeps.ts.
//
// - One record per series, not per file or group: a cell's recording repeats a step family (Jenn's GnRH cells hold
//   "CC GnRH Steps" up to 17 times between passive series), and the page's rheobase is "the smallest step with an AP"
//   within one family. Named `<file stem> s<series> <label>`.
// - A series is current clamp when its stimulation's first channel is (StimChannel amplMode "CC"), or, with no
//   stimulus tree, when its voltage trace was recorded in CClamp. Voltage-clamp series are left out and listed in the
//   notes; the page draws and measures only current clamp. So are current-clamp series with no voltage trace (Jenn's
//   "CC test pulse" holds only the current monitor).
// - The response is the sweep's voltage trace (unit V), as Igor held it: float32 samples in volts
//   (readTraceAsIgorWave), so conversion 1. Its name is Igor's wave name, `<stem>g1s3sw2t1`.
// - The stimulus is the command, built from the stimulus tree (hekaStim.ts: levels relative to 1 nA, checked against
//   the recorded current monitor on 1,477 current-clamp sweeps), in amperes on the response's time base. A sweep whose
//   command cannot be built (a segment hekaStim.ts refuses) has no stimulus, and the record's notes say why: that is not
//   a contradiction in the file, so it is not among the sweep's flags, which hold only those (flagsFor). The recorded
//   current monitor is not the stimulus: it is the amplifier's reading of what it delivered.
// - The amplifier's stored settings (bridge balance, capacitance neutralisation) are in the bundle's .amp tree, not
//   read yet: the records carry no `amp`, and the page shows none to review.

import { CC_FORMAT, flagsFor, readCcSweeps, type CcCell, type CcManifest, type CcSeries, type CcSweepMeta } from "./ccSweeps.ts";
import { acquisitionClock, igorWaveName, readTraceAsIgorWave, type HekaFile, type HekaGroup, type HekaSeries, type HekaSweep, type HekaTrace } from "./heka.ts";
import { stimulationOf, stimulusSamples, sweepStimulus, type StimTree } from "./hekaStim.ts";

/** The trace that is a sweep's membrane potential: the first in volts, an amplifier's before any other. */
export function voltageTrace(sw: HekaSweep): HekaTrace | null {
  const v = sw.traces.filter((t) => t.yUnit === "V");
  return v.find((t) => t.amplIndex > 0) ?? v[0] ?? null;
}

/** Whether a series was recorded in current clamp: by its stimulus, else by its voltage trace's recording mode. */
export function isCcSeries(s: HekaSeries, tree: StimTree | null): boolean {
  const sw = s.sweeps[0];
  if (!sw) return false;
  const st = tree ? stimulationOf(tree, sw) : null;
  if (st?.channels[0]) return st.channels[0].amplMode === "CC";
  return voltageTrace(sw)?.recordingMode === "CClamp";
}

/** The file name without its extension, as Igor names waves from it. */
const stemOf = (fileName: string) => fileName.replace(/^.*[\\/]/, "").replace(/\.[^.]*$/, "");

/** The record's name: `<stem> s<series> <label>`, with the group when the file holds more than one. */
export function recordName(fileName: string, file: HekaFile, g: HekaGroup, s: HekaSeries): string {
  return `${stemOf(fileName)}${file.groups.length > 1 ? ` g${g.index}` : ""} s${s.index} ${s.label}`.trim();
}

/**
 * Every current-clamp series of an opened bundle as a record. `tree` is the bundle's stimulus tree (readStimTree), or
 * null when it has none. `tool` and `sha256` describe what read it and what was read, as cellFromNwb's.
 */
export async function cellsFromHeka(
  file: HekaFile, tree: StimTree | null, fileName: string, sha256: string, tool: CcManifest["tool"],
): Promise<{ cells: CcCell[]; notes: string[] }> {
  const stem = stemOf(fileName);
  const cells: CcCell[] = [];
  const vc: string[] = [];
  const noV: string[] = [];
  for (const g of file.groups) {
    for (const s of g.series) {
      if (!isCcSeries(s, tree)) {
        vc.push(`s${s.index} ${s.label}`);
        continue;
      }
      if (!s.sweeps.some((sw) => voltageTrace(sw))) {
        noV.push(`s${s.index} ${s.label}`);
        continue;
      }
      const chunks: Float32Array[] = [];
      let at = 0;
      const place = (y: Float32Array) => {
        const a = at;
        chunks.push(y);
        at += y.length;
        return a;
      };
      const t0 = s.sweeps[0]?.time ?? 0;
      const sweeps: CcSweepMeta[] = [];
      const why = new Map<string, number[]>();
      const noCommand = (reason: string, sweep: number) => why.set(reason, [...(why.get(reason) ?? []), sweep]);
      for (const sw of s.sweeps) {
        const tr = voltageTrace(sw);
        if (!tr) continue;
        const name = igorWaveName(stem, g, s, sw, tr);
        const { y } = await readTraceAsIgorWave(file, tr);
        const st = tree ? stimulationOf(tree, sw) : null;
        const description = { protocol: s.label, comments: s.comment ? [s.comment] : [], sweepLabel: sw.label, recorded: acquisitionClock(sw.time) };
        const response: CcSeries = {
          name, type: "CurrentClampSeries", unit: "volts", conversion: 1, offset: 0, rate: tr.xInterval > 0 ? 1 / tr.xInterval : null,
          startingTime: sw.time - t0, n: y.length, dtype: tr.dataFormat, sweepNumber: sw.index, electrode: tr.label,
          stimulusDescription: s.label, description, at: place(y),
        };
        let stimulus: CcSeries | null = null;
        let sdata: Float32Array | null = null;
        if (!tree) noCommand("the bundle holds no stimulus tree (.pgf), so the command is not known", sw.index);
        else if (!st) noCommand(`the sweep names stimulation ${sw.stimCount}, which the stimulus tree does not hold`, sw.index);
        else {
          const cmd = sweepStimulus(st, sw.index);
          if (cmd.refused.length) noCommand(`the command could not be built (${cmd.refused.join("; ")})`, sw.index);
          else if (cmd.unit !== "A") noCommand(`the stimulation's first channel is in ${cmd.unit}, not a current`, sw.index);
          else {
            sdata = Float32Array.from(stimulusSamples(cmd, tr.xInterval, tr.dataPoints));
            stimulus = {
              name: `${name} command`, type: "CurrentClampStimulusSeries", unit: "amperes", conversion: 1, offset: 0,
              rate: response.rate, startingTime: response.startingTime, n: sdata.length, dtype: "float32", sweepNumber: sw.index,
              electrode: tr.label, stimulusDescription: st.entryName, description: { protocol: st.entryName, built: "from the stimulus tree (.pgf)" },
              at: place(sdata),
            };
          }
        }
        // flagsFor's "no stimulus with this sweep number" is NWB's pairing; here the notes say why there is none
        const flags = flagsFor(response, stimulus, y, sdata).filter((f) => !(stimulus === null && f === "no stimulus with this sweep number"));
        sweeps.push({ response, stimulus, flags });
      }
      const samples = new Float32Array(at);
      let o = 0;
      for (const c of chunks) {
        samples.set(c, o);
        o += c.length;
      }
      const name = recordName(fileName, file, g, s);
      const notes: string[] = [];
      for (const [reason, list] of why) notes.push(`${list.length === sweeps.length ? "every sweep" : `sweep${list.length > 1 ? "s" : ""} ${list.join(", ")}`} without a stimulus: ${reason}`);
      if (s.sweeps.length !== sweeps.length) notes.push(`${s.sweeps.length - sweeps.length} sweeps have no voltage trace, so are not shown`);
      const manifest: CcManifest = {
        format: CC_FORMAT, tool, source: { file: fileName, sha256 }, name, subject: {},
        sessionDescription: [g.label, g.text].filter(Boolean).join(": "),
        experimentDescription: `PatchMaster ${file.version}, group ${g.index}, series ${s.index} "${s.label}", recorded ${acquisitionClock(s.time)} (the acquisition computer's clock)`,
        samples: { file: `${name}.cc.f32`, dtype: "float32", endian: "little", count: at },
        sweeps, notes,
      };
      cells.push(readCcSweeps(manifest, samples.buffer));
    }
  }
  const list = (x: string[]) => (x.length > 5 ? `${x.slice(0, 5).join(", ")}, and ${x.length - 5} more` : x.join(", "));
  const notes: string[] = [];
  if (vc.length) notes.push(`${fileName}: ${vc.length} series not in current clamp, not shown (${list(vc)})`);
  if (noV.length) notes.push(`${fileName}: ${noV.length} current-clamp series recorded no voltage, not shown (${list(noV)})`);
  return { cells, notes };
}

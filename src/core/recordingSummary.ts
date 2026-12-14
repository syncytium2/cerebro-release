// What a PatchMaster recording holds, from its tree alone: each series with its label, sweeps, length, sampling rate
// and recording mode, as Igor's collector lists a file before anything is loaded. No sample is read.

import { acquisitionClock, type HekaFile, type HekaSeries, type HekaTrace, type RecordingMode } from "./heka.ts";

export interface SeriesSummary {
  group: number;
  series: number;
  label: string;
  sweeps: number;
  /** Seconds recorded: every sweep's points × interval, summed. */
  seconds: number;
  /** Seconds of the longest sweep. */
  sweepSeconds: number;
  /** Sampling rate of the first trace, Hz; null when the tree gives no interval. */
  rateHz: number | null;
  /** The amplifier trace's mode in the first sweep (else the first trace's); null when the tree does not say. */
  mode: RecordingMode | null;
  /** Labels and units of the first sweep's traces: "Imon [A]". */
  traces: string[];
  /** The first sweep's PatchMaster time, from acquisitionClock: the acquisition computer's local clock, no zone. */
  start: string | null;
}

export interface RecordingSummary {
  groups: number;
  series: SeriesSummary[];
}

/** The trace to read a series' mode and rate from: the first amplifier channel, else the first trace. */
const mainTrace = (traces: readonly HekaTrace[]): HekaTrace | undefined => traces.find((t) => t.amplIndex > 0) ?? traces[0];

function seriesSummary(group: number, s: HekaSeries): SeriesSummary {
  const first = s.sweeps[0];
  const main = first ? mainTrace(first.traces) : undefined;
  let seconds = 0;
  let sweepSeconds = 0;
  for (const sw of s.sweeps) {
    const t = mainTrace(sw.traces);
    const len = t && Number.isFinite(t.xInterval) ? t.dataPoints * t.xInterval : 0;
    seconds += len;
    sweepSeconds = Math.max(sweepSeconds, len);
  }
  return {
    group,
    series: s.index,
    label: s.label,
    sweeps: s.sweeps.length,
    seconds,
    sweepSeconds,
    rateHz: main && Number.isFinite(main.xInterval) && main.xInterval > 0 ? 1 / main.xInterval : null,
    mode: main?.recordingMode ?? null,
    traces: first ? first.traces.map((t) => `${t.label} [${t.yUnit}]`) : [],
    start: first && Number.isFinite(first.time) && first.time !== 0 ? acquisitionClock(first.time) : null,
  };
}

export function summarizeRecording(file: Pick<HekaFile, "groups">): RecordingSummary {
  return {
    groups: file.groups.length,
    series: file.groups.flatMap((g) => g.series.map((s) => seriesSummary(g.index, s))),
  };
}

const MODE_WORDS: Record<RecordingMode, string> = {
  VClamp: "voltage clamp", CClamp: "current clamp", OnCell: "on cell", WholeCell: "whole cell",
  InOut: "inside out", OutOut: "outside out", NoMode: "no mode",
};

export const modeWords = (m: RecordingMode | null): string => (m ? MODE_WORDS[m] : "mode not stored");

/** "0.8 s", "42 s", "12 min", "1.3 h". */
export function durationText(seconds: number): string {
  if (!(seconds > 0)) return "0 s";
  if (seconds < 10) return `${+seconds.toPrecision(2)} s`;
  if (seconds < 120) return `${Math.round(seconds)} s`;
  if (seconds < 7200) return `${+(seconds / 60).toPrecision(seconds < 600 ? 2 : 3)} min`;
  return `${+(seconds / 3600).toPrecision(2)} h`;
}

export const rateText = (hz: number | null): string => (hz === null ? "rate not stored" : `${+(hz / 1000).toPrecision(3)} kHz`);

/** One series as a line: "g1 s3 cont (12:10): 1 sweep, 12 min, 20 kHz, voltage clamp", with the time it started. The group is
 *  named when there are several. */
export function seriesLine(s: SeriesSummary, groups: number): string {
  const at = s.start ? ` (${s.start.slice(11, 16)})` : "";
  const name = `${groups > 1 ? `g${s.group} ` : ""}s${s.series}${s.label ? ` ${s.label}` : ""}${at}`;
  const sweeps = s.sweeps === 1 ? "1 sweep" : `${s.sweeps} sweeps of ${durationText(s.sweepSeconds)}`;
  const length = s.sweeps === 1 ? `, ${durationText(s.seconds)}` : "";
  return `${name}: ${sweeps}${length}, ${rateText(s.rateHz)}, ${modeWords(s.mode)}`;
}

/** The recording in a few words: "3 series, 31 min, 20 kHz, voltage clamp"; rates and modes listed when they differ. */
export function recordingLine(r: RecordingSummary): string {
  if (!r.series.length) return "no series";
  const distinct = <T,>(xs: T[]) => [...new Set(xs)];
  const total = r.series.reduce((a, s) => a + s.seconds, 0);
  const rates = distinct(r.series.map((s) => rateText(s.rateHz)));
  const modes = distinct(r.series.map((s) => modeWords(s.mode)));
  return [`${r.series.length} series`, durationText(total), rates.join(" / "), modes.join(" / ")].join(", ");
}

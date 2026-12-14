// The lab's saved detection settings (.ibt files from BlastPanel's
// "save settings", blastPanel_v10-3.ipf:564).
//
// An .ibt file is a raw little-endian dump of Igor's `analysisParameters`
// structure (AnalysisParamDefs.ipf:2), stored in SI units, packed with no
// padding. Files written before the `useTB` flag was added are 182 bytes;
// later ones 184. Nothing else is in the file, not even a version.
//
// Current-clamp presets (e.g. "cc mode psp") hold volts where voltage-clamp
// presets hold amps; the struct does not say which. Converted to panel units
// here they read as huge "pA" numbers (3e8 for 0.3 V/s), exactly as Igor's
// panel showed them. The detector is unit-blind, so they still work.

import type { DetectParams } from "./detect.ts";

export interface IbtSettings extends DetectParams {
  derivMaxWidth_ms: number;
  areaWindow_ms: number;
  averageCutoff_pA: number;
  automan: number;
  displayplots: number;
  savewaves: number;
  scale1: number[];
  scale2: number[];
  useTB: number | null;
  /**
   * The stored SI doubles exactly as the file had them, by field name. Igor's
   * own arithmetic leaves last-bit noise in some (50 pA/ms is stored as
   * 5.0000000000000004e-8), so writing a file back needs these to be exact.
   */
  stored?: Record<string, number>;
}

/**
 * The bytes of an .ibt file for these settings, so settings tuned here can go
 * back to Igor's "import settings". `useTB: null` writes the older 182-byte
 * layout. Reading the lab's nine files and writing them again gives the same
 * bytes (presets.test.ts).
 */
/** Undo the 1e-9 / 1e-3 round trip's float noise (20.000000000000004 -> 20). */
const tidy = (x: number) => +x.toPrecision(12);

export function writeIbt(s: IbtSettings): Uint8Array {
  const bytes = new Uint8Array(s.useTB === null ? 182 : 184);
  const v = new DataView(bytes.buffer);
  let o = 0;
  const i32 = (x: number) => { v.setInt32(o, x, true); o += 4; };
  const i16 = (x: number) => { v.setInt16(o, x, true); o += 2; };
  const f64 = (x: number) => { v.setFloat64(o, x, true); o += 8; };
  // A setting that still reads as the file had it goes back as the very double
  // the file held. A changed one is written as value x unit, which is what
  // Igor's panel does (readPanelParams2).
  const si = (key: string, x: number, unit: number) => {
    const was = s.stored?.[key];
    f64(was !== undefined && tidy(was / unit) === x ? was : x * unit);
  };
  i32(s.preDerivSmooth);
  si("derivThreshold_pA_ms", s.derivThreshold_pA_ms, 1e-9);
  si("derivMaxWidth_ms", s.derivMaxWidth_ms, 1e-3);
  si("derivMinWidth_ms", s.derivMinWidth_ms, 1e-3);
  i32(s.derivSmooth);
  si("windowSearch_ms", s.windowSearch_ms, 1e-3);
  i32(s.sign);
  si("peakThreshold_pA", s.peakThreshold_pA, 1e-12);
  i32(s.peakSmooth);
  si("areaThreshold_pA_ms", s.areaThreshold_pA_ms, 1e-15);
  si("areaWindow_ms", s.areaWindow_ms, 1e-3);
  si("baseOffset_ms", s.baseOffset_ms, 1e-3);
  si("baseDuration_ms", s.baseDuration_ms, 1e-3);
  si("traceDuration_ms", s.traceDuration_ms, 1e-3);
  si("traceOffset_ms", s.traceOffset_ms, 1e-3);
  si("averageCutoff_pA", s.averageCutoff_pA, 1e-12);
  i16(s.automan);
  i16(s.displayplots);
  i16(s.savewaves);
  for (const x of s.scale1) f64(x);
  for (const x of s.scale2) f64(x);
  if (s.useTB !== null) i16(s.useTB);
  return bytes;
}

export function parseIbt(bytes: Uint8Array): IbtSettings {
  if (bytes.byteLength !== 182 && bytes.byteLength !== 184) {
    throw new Error(`Not a detection settings file: ${bytes.byteLength} bytes (expected 182 or 184)`);
  }
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let o = 0;
  const i32 = () => { const x = v.getInt32(o, true); o += 4; return x; };
  const i16 = () => { const x = v.getInt16(o, true); o += 2; return x; };
  const f64 = () => { const x = v.getFloat64(o, true); o += 8; return x; };
  const stored: Record<string, number> = {};
  const keep = (key: string) => (stored[key] = f64());
  // field order is the struct's; units back to what the panel shows
  const preDerivSmooth = i32();
  const derivThreshold_pA_ms = keep("derivThreshold_pA_ms") / 1e-9;
  const derivMaxWidth_ms = keep("derivMaxWidth_ms") / 1e-3;
  const derivMinWidth_ms = keep("derivMinWidth_ms") / 1e-3;
  const derivSmooth = i32();
  const windowSearch_ms = keep("windowSearch_ms") / 1e-3;
  const sign = i32();
  const peakThreshold_pA = keep("peakThreshold_pA") / 1e-12;
  const peakSmooth = i32();
  const areaThreshold_pA_ms = keep("areaThreshold_pA_ms") / 1e-15;
  const areaWindow_ms = keep("areaWindow_ms") / 1e-3;
  const baseOffset_ms = keep("baseOffset_ms") / 1e-3;
  const baseDuration_ms = keep("baseDuration_ms") / 1e-3;
  const traceDuration_ms = keep("traceDuration_ms") / 1e-3;
  const traceOffset_ms = keep("traceOffset_ms") / 1e-3;
  const averageCutoff_pA = keep("averageCutoff_pA") / 1e-12;
  const automan = i16();
  const displayplots = i16();
  const savewaves = i16();
  const scale1 = [f64(), f64(), f64(), f64()];
  const scale2 = [f64(), f64(), f64(), f64()];
  const useTB = bytes.byteLength === 184 ? i16() : null;
  if (sign !== 1 && sign !== -1) throw new Error(`Settings file has peak sign ${sign}`);
  return {
    preDerivSmooth, derivSmooth, sign,
    derivThreshold_pA_ms: tidy(derivThreshold_pA_ms), derivMinWidth_ms: tidy(derivMinWidth_ms),
    windowSearch_ms: tidy(windowSearch_ms), peakThreshold_pA: tidy(peakThreshold_pA), peakSmooth,
    areaThreshold_pA_ms: tidy(areaThreshold_pA_ms), baseOffset_ms: tidy(baseOffset_ms),
    baseDuration_ms: tidy(baseDuration_ms), traceDuration_ms: tidy(traceDuration_ms),
    traceOffset_ms: tidy(traceOffset_ms), derivMaxWidth_ms: tidy(derivMaxWidth_ms),
    areaWindow_ms: tidy(areaWindow_ms), averageCutoff_pA: tidy(averageCutoff_pA),
    automan, displayplots, savewaves, scale1, scale2, useTB, stored,
  };
}

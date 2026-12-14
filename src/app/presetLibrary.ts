// The presets shipped with the app: the lab's nine .ibt files, and settings
// files saved from cerebro (presets/*.json). Each is fetched when chosen. None is ever chosen for the user: settings decide the result.

import { parseSettings, settingsFromIbt, type DetectionSettings } from "../core/settings.ts";

const urls = import.meta.glob(["../../presets/*.ibt", "../../presets/*.json"], { query: "?url", import: "default", eager: true }) as Record<string, string>;

/** A preset file name without its extension: what the list shows. */
export const presetLabel = (fileName: string) => fileName.replace(/\.(ibt|json)$/i, "");

export const PRESET_NAMES: string[] = Object.keys(urls)
  .map((p) => p.split("/").pop()!)
  .sort((a, b) => a.localeCompare(b));

/**
 * What each shipped preset is for, in a newcomer's words (ADR 37ed, part 5), from its name and its settings (the
 * direction of the events it looks for). The file name stays the preset's name: saved files and the CLI use it.
 */
const PURPOSE: Record<string, string> = {
  "lp3.ibt": "loose patch, tuned at 20 kHz",
  "lp4.json": "loose patch, lp3 with each peak following the trough for 1 ms",
  "lp-20khz.json": "loose patch at 20 kHz, saved from cerebro",
  "lp2.ibt": "loose patch, the lab's earlier settings",
  "outward.ibt": "outward PSCs",
  "20070124gpscs.ibt": "GABA PSCs, inward (2007)",
  "20120618 avpv GPSCs.ibt": "GABA PSCs, inward (2012)",
  "cc mode psp.ibt": "PSPs, in current clamp",
  "20060803settings.ibt": "inward events (2006)",
  "20061101z ex set.ibt": "outward events (2006)",
  "20110427 ex set.ibt": "large inward events, 50 pA and up (2011)",
};

/** What the list shows for a shipped preset: its name, then what it is for. */
export const presetOption = (fileName: string) => (PURPOSE[fileName] ? `${presetLabel(fileName)}: ${PURPOSE[fileName]}` : presetLabel(fileName));

/** The shipped presets in the order the list shows them: loose patch first, as the page is for it, then the rest. */
const FIRST = ["lp3.ibt", "lp4.json", "lp-20khz.json", "lp2.ibt"];
const rank = (n: string) => (FIRST.includes(n) ? FIRST.indexOf(n) : FIRST.length);
export const PRESETS_LISTED: string[] = [...PRESET_NAMES].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));

export async function loadPreset(fileName: string): Promise<DetectionSettings> {
  const key = Object.keys(urls).find((p) => p.endsWith("/" + fileName));
  if (!key) throw new Error(`no preset named ${fileName}`);
  const res = await fetch(urls[key]);
  if (!res.ok) throw new Error(`could not load ${fileName}: ${res.status}`);
  if (/\.json$/i.test(fileName)) return parseSettings(await res.text());
  return settingsFromIbt(fileName, new Uint8Array(await res.arrayBuffer()));
}

// The detection page drawn to text. Canvases and the worker do nothing here, so
// this only checks that the page renders and says the right things before any
// settings are chosen. scripts/browser-check.mjs drives the real thing.

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { CellPlan, RecordingUnit } from "../core/collect.ts";
import { DEFAULT_PRESET, DEFAULT_REVIEWER, Detection } from "./Detection.tsx";
import { PRESET_NAMES } from "./presetLibrary.ts";

function unit(series: number): RecordingUnit {
  return {
    stem: "20990101a", wave: `20990101ag1s${series}sw1t1`, start: 5.4e9 + series * 2000, duration: 1500,
    series: { index: series, label: "LP 60min" }, trace: { xInterval: 5e-5 },
  } as unknown as RecordingUnit;
}
const CELL: CellPlan = { name: "20990101a", stem: "20990101a", units: [unit(1), unit(2)], zero: 0, zeroConfirmed: true };

describe("Detection page", () => {
  const html = renderToStaticMarkup(<Detection cells={[CELL]} files={new Map()} onSmartConc={() => {}} />);

  it("lists the cell's series, none of them run", () => {
    expect(html).toContain("series 1");
    expect(html).toContain("series 2");
    expect((html.match(/not run/g) ?? []).length).toBe(2);
    expect(html).toContain("0 of 2 series detected");
  });

  it("offers the lab's nine presets, the saved 20 kHz one and lp4, with none loaded before the page opens", () => {
    expect(PRESET_NAMES).toHaveLength(11);
    expect(PRESET_NAMES).toContain("lp-20khz.json");
    expect(PRESET_NAMES).toContain("lp4.json");
    expect(PRESET_NAMES).toContain("lp3.ibt");
    expect(html).toContain("choose a preset…");
    expect(html).toContain("Nothing is detected until settings are chosen");
    expect(html).toMatch(/<button[^>]*disabled[^>]*>Detect this series/);
  });

  it("starts from lp3 and from td as the reviewer, both of which exist to be changed", () => {
    // drawn to text, nothing has loaded yet: the page says where it will start
    expect(DEFAULT_PRESET).toBe("lp3.ibt");
    expect(PRESET_NAMES).toContain(DEFAULT_PRESET);
    expect(DEFAULT_REVIEWER).toBe("td");
    expect(html).toContain("The page starts from lp3: loose patch, tuned at 20 kHz.");
  });
});

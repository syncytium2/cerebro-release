// The Collector page drawn to text, on made-up recordings. This checks that the
// page renders and says the right things; it does not click anything. How the
// page behaves in a real browser is not covered by any test yet.

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { RecordingUnit } from "../core/collect.ts";
import { FileCard, NO_CHOICES, resolve, type LoadedFile } from "./Collector.tsx";

const T = 5432789535.0; // a PatchMaster time stamp
function unit(series: number, start: number, duration: number, label = "LP 60min"): RecordingUnit {
  return {
    stem: "20990101a", wave: `20990101ag1s${series}sw1t1`, start, duration,
    series: { index: series, label }, trace: { xInterval: 5e-5 },
  } as unknown as RecordingUnit;
}
const FILE: LoadedFile = {
  stem: "20990101a", fileName: "20990101a.dat", version: "v2x92",
  units: [unit(1, T, 1200), unit(2, T + 1400, 1200), unit(3, T + 8420, 900), unit(4, T + 9350, 600), unit(5, T + 10000, 60, "IV")],
};
const draw = (choices = NO_CHOICES, label = "LP 60min") =>
  renderToStaticMarkup(<FileCard file={FILE} label={label} choices={choices} gapFlag_s={600} onChange={() => {}} />);

describe("Collector page", () => {
  it("lists the series with the chosen label and flags the long gap as a question", () => {
    const html = draw();
    expect(html).toContain("20990101a.dat");
    expect(html).toContain("A second cell?");
    expect(html).toContain("1h37m");
    expect(html).not.toContain("Ready:");
    expect(html).toContain("there is a long gap before series 3");
    expect(html).toContain("confirm which series is t = 0");
    expect((html.match(/<tr/g) ?? []).length).toBe(1 + 4); // header + the four LP series; the IV series is not listed
  });

  it("is ready once the gap is answered and t = 0 confirmed for each cell", () => {
    const html = draw({ excluded: [], splitBefore: [3], keepTogether: [], zero: { 1: 1, 3: 3 } });
    expect(html).toContain("Ready:");
    expect(html).toContain("20990101as1 (2 series, t = 0 at series 1");
    expect(html).toContain("20990101as3 (2 series, t = 0 at series 3");
  });

  it("drops the series before a later t = 0", () => {
    const { plan, dropped } = resolve(FILE, "LP 60min", { excluded: [], splitBefore: [], keepTogether: [3], zero: { 1: 2 } }, 600);
    expect(plan.cells[0].units.map((u) => u.series.index)).toEqual([2, 3, 4]);
    expect(dropped.map((u) => u.series.index)).toEqual([1]);
    expect(draw({ excluded: [], splitBefore: [], keepTogether: [3], zero: { 1: 2 } })).toContain("before t = 0");
  });

  it("says so when a file has no series with the label", () => {
    expect(draw(NO_CHOICES, "Extracellular")).toContain("No series labelled");
  });
});

import { describe, expect, it } from "vitest";
import { PRESETS_LISTED, PRESET_NAMES, presetOption } from "./presetLibrary.ts";

describe("the preset list", () => {
  it("says what every shipped preset is for", () => {
    for (const n of PRESET_NAMES) expect(presetOption(n), n).toMatch(/: /);
    expect(presetOption("lp3.ibt")).toBe("lp3: loose patch, tuned at 20 kHz");
  });
  it("lists loose patch first, and every preset once", () => {
    expect(PRESETS_LISTED[0]).toBe("lp3.ibt");
    expect([...PRESETS_LISTED].sort()).toEqual([...PRESET_NAMES].sort());
  });
});

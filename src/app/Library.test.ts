import { describe, expect, it } from "vitest";
import { buildLibrary } from "../core/library.ts";
import { cellsSavedFrom, openWarning } from "./Library.tsx";

// a recording that holds two cells, saved as two cells; another recording with a file of its own; one never saved
const lib = buildLibrary([
  "lp/20990917/20990917a.dat",
  "lp/20990917/20990917b.dat",
  "lp/20990918/20990918a.dat",
  "spikes/20990917as1.r1.spikes.json",
  "spikes/20990917as3.r1.spikes.json",
  "spikes/20990917b.r2.spikes.json",
]);
const info = { "20990917as1": { stem: "20990917a" }, "20990917as3": { stem: "20990917a" }, "20990917b": { stem: "20990917b" } };

describe("the cell list's warnings", () => {
  it("knows which cells were saved from a recording that holds several", () => {
    expect(Object.fromEntries(cellsSavedFrom(lib, info))).toEqual({ "20990917a": ["20990917as1", "20990917as3"] });
  });

  it("warns on Open for a recording saved as cells, naming them and the file a fresh save would write", () => {
    const w = openWarning("20990917a", null, ["20990917as1", "20990917as3"])!;
    expect(w).toMatch(/saved as cells 20990917as1 and 20990917as3/);
    expect(w).toMatch(/20990917a\.r1, a second file holding the same series/);
    expect(w).toMatch(/Continue review/);
  });

  it("warns on Open for a recording with a saved review of its own", () => {
    expect(openWarning("20990917b", { revision: 2, reviewed: true }, [])).toMatch(/already has a saved review \(r2, reviewed\).*writes r3/);
  });

  it("does not warn when nothing is saved", () => {
    expect(openWarning("20990918a", null, [])).toBeNull();
  });
});

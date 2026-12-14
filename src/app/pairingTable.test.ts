import { afterEach, describe, expect, it } from "vitest";
import { choosePairing, currentPairing, noteSeries, pairingsOf, setFolderPairing } from "./pairingTable.ts";
import { BUILT_IN_TABLES } from "./builtInPairing.ts";

const SETTLED = [
  "# cerebro pairing table r3, a copy of 2099-01-01-imaging-pairing.tsv",
  "slice\tcell\tspike_file\tdat_file\ttriggered_series\toffset_from_file_t0_s\tclock_difference_s\traw_clock_difference_s\timaging_start_local\tpairing_settled\tcell_settled\tnote\tstart_source",
  "20990101_1\t20990101a\tx\t20990101a.dat\t2\t97.565\t-1.3\t24.8\t2099-01-01 14:20:16\tyes\tyes\t\t",
].join("\n") + "\n";

afterEach(() => {
  choosePairing(null);
  setFolderPairing(null);
});

describe("where the pairing table comes from", () => {
  const builtIn = currentPairing();

  // The lab's app carries its pairing table; the public release carries none (tools/release_mirror.py, as the public
  // build: vite.config.ts), and starts with no table.
  const labBuild = Object.keys(BUILT_IN_TABLES).length > 0;

  it.runIf(labBuild)("starts from the table built into the lab's app", () => {
    expect(builtIn.source).toBe("built into the app");
    expect(builtIn.table).toMatch(/-imaging-pairing\.tsv$/);
    expect(builtIn.rows.length).toBeGreaterThan(0);
  });

  it.runIf(!labBuild)("starts with no table in the public release", () => {
    expect(builtIn.source).toBe("none");
    expect(builtIn.rows.length).toBe(0);
  });

  it("the data folder's table replaces it, its comment lines skipped", () => {
    setFolderPairing({ text: SETTLED, table: "pairing.r3.tsv" });
    const p = currentPairing();
    expect([p.source, p.table, p.rows.length, p.sliceRows.length]).toEqual(["the data folder", "pairing.r3.tsv", 1, 1]);
    expect(pairingsOf(p, "20990101a")[0].triggeredSeries).toBe(2);
    setFolderPairing(null);
    expect(currentPairing().table).toBe(builtIn.table);
  });

  it("a folder table that cannot be used leaves the earlier one in place and says why", () => {
    setFolderPairing({ text: "a\tb\n1\t2\n", table: "pairing.r4.tsv" });
    const p = currentPairing();
    expect(p.table).toBe(builtIn.table);
    expect(p.problem).toMatch(/^pairing\.r4\.tsv is not in use: pairing table: needs the columns/);
  });

  it("a table chosen by hand comes first, and a start table pairs once the recording's series are known", () => {
    setFolderPairing({ text: SETTLED, table: "pairing.r3.tsv" });
    choosePairing({ text: "name\tstart\nvideo A\t2020-07-25 00:15:16\n", table: "starts.tsv" });
    expect([currentPairing().source, currentPairing().rows.length, currentPairing().starts.length]).toEqual(["chosen by hand", 0, 1]);
    noteSeries("20200724a", [{ series: 7, clock: "2020-07-25T00:05:14.000" }, { series: 8, clock: "2020-07-25T00:15:15.250" }]);
    expect(pairingsOf(currentPairing(), "20200724a")).toEqual([{ slice: "video A", stem: "20200724a", triggeredSeries: 8, imagingStart: "2020-07-25T00:15:16", clockDifference_s: 0.75 }]);
    choosePairing(null);
    expect(currentPairing().source).toBe("the data folder");
  });

  it("refuses a chosen file that is not a pairing table, keeping what was in use", () => {
    expect(() => choosePairing({ text: "a,b\n1,2\n", table: "x.csv" })).toThrow(/needs the columns name \(or file\) and start/);
    expect(currentPairing().table).toBe(builtIn.table);
  });
});

import { describe, expect, it } from "vitest";
import { imagingFor, isAnotherCells, isSettledTable, pairByStart, parsePairingTable, parseSliceRows, parseStartTable, slicesOf } from "./pairing.ts";

const HEAD = "slice\tcell\tspike_file\tdat_file\ttriggered_series\toffset_from_file_t0_s\tclock_difference_s\traw_clock_difference_s\timaging_start_local\tpairing_settled\tcell_settled\tnote";
const TABLE = [
  HEAD,
  "20990101_1\t20990101a\tx\t20990101a.dat\t2\t97.565\t-1.3\t24.8\t2099-01-01 14:20:16\tyes\tyes\t",
  "20990101_2\t\t\t20990101a.dat\t5\t\t0.4\t9.0\t2099-01-01 16:00:00\tyes\tno\t",
  "20990101_3\t\t\t20990101b.dat\t1\t\t2.0\t9.0\t2099-01-01 17:00:00\tno\tno\tanother series is only 16.0 s off",
  "20990101_4\t\t\t\t\t\t\t\t2099-01-01 18:00:00\tno\tno\tnothing near",
].join("\n") + "\n";

describe("the imaging pairing table", () => {
  it("keeps only the settled rows", () => {
    const rows = parsePairingTable(TABLE);
    expect(rows.map((r) => r.slice)).toEqual(["20990101_1", "20990101_2"]);
    expect(rows[0]).toEqual({ slice: "20990101_1", stem: "20990101a", triggeredSeries: 2, imagingStart: "2099-01-01T14:20:16", clockDifference_s: -1.3 });
  });

  it("refuses a table without the imaging start", () => {
    expect(() => parsePairingTable(TABLE.replace(/imaging_start_local/, "other"))).toThrow(/imaging_start_local/);
  });

  it("takes the offset from the file's own series, and only for series the file holds", () => {
    const rows = parsePairingTable(TABLE);
    const series = [{ series: 1, offset_s: 0 }, { series: 2, offset_s: 97.56499999999994 }];
    const got = imagingFor(rows, "20990101a", series, "t.tsv");
    expect(got).toEqual([{
      recording: "20990101_1", start: "2099-01-01T14:20:16", triggeredSeries: 2, offset_s: 97.56499999999994,
      clockDifference_s: -1.3, source: "wall clocks of the two recordings; t.tsv",
    }]);
    // series 5 is not in the file, and another recording's rows do not apply
    expect(imagingFor(rows, "20990101b", series, "t.tsv")).toEqual([]);
  });

  it("gives both recordings when two were made on one cell", () => {
    const rows = parsePairingTable(TABLE);
    const got = imagingFor(rows, "20990101a", [{ series: 2, offset_s: 0 }, { series: 5, offset_s: 6000 }], "t.tsv");
    expect(got.map((g) => [g.recording, g.offset_s])).toEqual([["20990101_1", 0], ["20990101_2", 6000]]);
  });
});

describe("the slices on the cell list", () => {
  it("keeps every row that names a recording, settled or not, with its note", () => {
    const rows = parseSliceRows(TABLE);
    expect(rows.map((r) => [r.slice, r.cell, r.stem, r.triggeredSeries, r.settled])).toEqual([
      ["20990101_1", "20990101a", "20990101a", 2, true],
      ["20990101_2", "", "20990101a", 5, true],
      ["20990101_3", "", "20990101b", 1, false],
    ]);
    expect(rows[2].note).toBe("another series is only 16.0 s off");
  });

  it("refuses a table without the note", () => {
    expect(() => parseSliceRows(TABLE.replace("\tnote\n", "\tother\n"))).toThrow(/note/);
  });

  it("takes the rows matched to the cell, else those of its recording", () => {
    const rows = parseSliceRows(TABLE);
    expect(slicesOf(rows, "20990101a")).toEqual({ rows: [rows[0]], byRecording: false });
    expect(slicesOf(rows, "20990101b")).toEqual({ rows: [rows[2]], byRecording: true });
    expect(slicesOf(rows, "20990101c")).toEqual({ rows: [], byRecording: true });
  });

  it("gives both slices of a recording saved as two cells", () => {
    const t = [HEAD,
      "20990102_1\t20990102as1\tx\t20990102a.dat\t1\t0\t0.1\t0.1\t2099-01-02 10:00:00\tyes\tyes\t",
      "20990102_2\t20990102as4\ty\t20990102a.dat\t4\t0\t0.2\t0.2\t2099-01-02 11:00:00\tyes\tyes\t"].join("\n");
    const rows = parseSliceRows(t);
    expect(slicesOf(rows, "20990102a").rows.map((r) => [r.slice, r.triggeredSeries])).toEqual([["20990102_1", 1], ["20990102_2", 4]]);
    expect(slicesOf(rows, "20990102as4").rows.map((r) => r.slice)).toEqual(["20990102_2"]);
  });
});

describe("a recording that holds two cells", () => {
  const rows = [{ slice: "s_1", cell: "20990101b" }, { slice: "s_2", cell: "20990101c" }, { slice: "s_3", cell: "" }];

  it("does not count the other cell's imaging against this cell", () => {
    expect(isAnotherCells({ slice: "s_1", triggeredSeries: 1 }, rows, "20990101c", [3, 4])).toBe(true);
  });

  it("keeps this cell's own imaging", () => {
    expect(isAnotherCells({ slice: "s_2", triggeredSeries: 3 }, rows, "20990101c", [3, 4])).toBe(false);
  });

  it("keeps a row whose triggered series this cell holds, whatever cell the table names", () => {
    expect(isAnotherCells({ slice: "s_1", triggeredSeries: 3 }, rows, "20990101c", [3, 4])).toBe(false);
  });

  it("keeps a row that names no cell", () => {
    expect(isAnotherCells({ slice: "s_3", triggeredSeries: 1 }, rows, "20990101c", [3, 4])).toBe(false);
  });
});

describe("a start table a person supplies", () => {
  const series = [
    { series: 1, clock: "2020-07-24T23:10:08.000" },
    { series: 2, clock: "2020-07-24T23:15:06.000" },
    { series: 8, clock: "2020-07-25T00:15:15.250" },
  ];

  it("is read tab- or comma-separated, with name or file, and an optional recording", () => {
    expect(parseStartTable("name\tstart\nvideo A\t2020-07-25 00:15:16\n")).toEqual([{ name: "video A", start: "2020-07-25T00:15:16", stem: null }]);
    expect(parseStartTable('# my table\nFile,Start,Recording\n"img_1.tif",2020-07-25T00:15:16.5,20200724a.dat\n')).toEqual([{ name: "img_1.tif", start: "2020-07-25T00:15:16.5", stem: "20200724a" }]);
  });

  it("says which line is wrong", () => {
    expect(() => parseStartTable("name\twhen\nx\t2020-07-25 00:15:16")).toThrow(/needs the columns name \(or file\) and start/);
    expect(() => parseStartTable("name\tstart\nx\tnoon")).toThrow(/line 2 \(x\) has a start that is not a time: "noon"/);
    expect(() => parseStartTable("name\tstart\n\t2020-07-25 00:15:16")).toThrow(/line 2 has no name/);
  });

  it("is told from the lab's settled table by its columns", () => {
    expect(isSettledTable("slice\tcell\tdat_file\ttriggered_series\tclock_difference_s\timaging_start_local\tpairing_settled\tnote\n")).toBe(true);
    expect(isSettledTable("name\tstart\n")).toBe(false);
  });

  it("pairs a row with the one series that started within 6 s", () => {
    const { rows, unpaired } = pairByStart(parseStartTable("name\tstart\nvideo A\t2020-07-25 00:15:16"), "20200724a", series);
    expect(rows).toEqual([{ slice: "video A", stem: "20200724a", triggeredSeries: 8, imagingStart: "2020-07-25T00:15:16", clockDifference_s: 0.75 }]);
    expect(unpaired).toEqual([]);
  });

  it("leaves out, without comment, a row that names no recording and matches nothing here", () => {
    expect(pairByStart(parseStartTable("name\tstart\nelsewhere\t2021-01-01 12:00:00"), "20200724a", series)).toEqual({ rows: [], unpaired: [] });
  });

  it("says why a row that names this recording did not pair", () => {
    const far = pairByStart(parseStartTable("name\tstart\trecording\nlate\t2020-07-25 00:16:00\t20200724a"), "20200724a", series);
    expect(far.rows).toEqual([]);
    expect(far.unpaired).toEqual([{ name: "late", why: "no series started within 6 s of it (the nearest, series 8, is 44.8 s earlier)" }]);
    expect(pairByStart(parseStartTable("name\tstart\trecording\nother\t2020-07-25 00:15:16\t20200725a"), "20200724a", series)).toEqual({ rows: [], unpaired: [] });
  });

  it("does not choose between two series that started close together", () => {
    const close = [{ series: 3, clock: "2020-07-25T00:15:15.000" }, { series: 4, clock: "2020-07-25T00:15:35.000" }];
    const { rows, unpaired } = pairByStart(parseStartTable("name\tstart\nv\t2020-07-25 00:15:16"), "x", close);
    expect(rows).toEqual([]);
    expect(unpaired).toEqual([{ name: "v", why: "series 3 and series 4 both started within 30 s of it" }]);
  });

  it("gives a spike file its pairing through the same rule as the lab's table", () => {
    const { rows } = pairByStart(parseStartTable("name\tstart\nvideo A\t2020-07-25 00:15:16"), "20200724a", series);
    expect(imagingFor(rows, "20200724a", [{ series: 8, offset_s: 3907.263 }], "starts.tsv")).toEqual([
      { recording: "video A", start: "2020-07-25T00:15:16", triggeredSeries: 8, offset_s: 3907.263, clockDifference_s: 0.75, source: "wall clocks of the two recordings; starts.tsv" },
    ]);
  });
});

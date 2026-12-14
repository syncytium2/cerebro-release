import { describe, expect, it } from "vitest";
import { buildLibrary, duplicateRecordings, parseStartChoice, PLAIN_DIRS, presetFiles, priorityFile, runsFilesFor, startFiles, pairingFile } from "./library.ts";

const PATHS = [
  "lp/20990101/20990101a.dat",
  "lp/20990101/20990101a.pxp",
  "lp/20990102/deep/20990102a.dat",
  "lp/copy/20990102a.dat",
  "runs/20990101a.runs.json",
  "runs/20990101b.runs.json",
  "spikes/20990101a.r1.spikes.json",
  "spikes/20990101a.r10.spikes.json",
  "spikes/20990101a.r2.spikes.json",
  "spikes/README.txt",
  "spikes/s345_20990101b.r1.spikes.json",
  "presets/lp3-tuned.json",
  "other/20990103a.dat",
];

describe("the data folder as a list of cells", () => {
  const lib = buildLibrary(PATHS);
  const cell = (name: string) => lib.find((c) => c.cell === name)!;

  it("finds each cell's recording, runs and current spike file", () => {
    expect(cell("20990101a")).toEqual({
      cell: "20990101a", recording: "lp/20990101/20990101a.dat", sameDayRecordings: [],
      runs: "runs/20990101a.runs.json", spikes: { path: "spikes/20990101a.r10.spikes.json", revision: 10 },
    });
  });

  it("lists a cell that has no recording of its own, with the day's recordings", () => {
    expect(cell("20990101b")).toEqual({
      cell: "20990101b", recording: null, sameDayRecordings: ["lp/20990101/20990101a.dat"],
      runs: "runs/20990101b.runs.json", spikes: null,
    });
    expect(cell("s345_20990101b").sameDayRecordings).toEqual([]);
  });

  it("keeps the first of two recordings with one name, and ignores recordings outside lp", () => {
    expect(cell("20990102a").recording).toBe("lp/20990102/deep/20990102a.dat");
    expect(lib.some((c) => c.cell === "20990103a")).toBe(false);
  });

  it("puts the newest first, and names that do not start with a date last", () => {
    expect(lib.map((c) => c.cell)).toEqual(["20990102a", "20990101b", "20990101a", "s345_20990101b"]);
  });

  it("loads the runs of every cell of the day with a recording", () => {
    expect(runsFilesFor("20990101a", lib)).toEqual(["runs/20990101b.runs.json", "runs/20990101a.runs.json"]);
    expect(runsFilesFor("20990102a", lib)).toEqual([]);
  });

  it("lists the settings files", () => {
    expect(presetFiles(PATHS)).toEqual([{ name: "lp3-tuned", path: "presets/lp3-tuned.json" }]);
  });
});

describe("the settings every cell starts from", () => {
  const paths = ["presets/lp3-tuned.json", "presets/start.r1.json", "presets/start.r2.json", "spikes/start.r9.json"];

  it("takes the highest start file in presets as current, and names the next", () => {
    expect(startFiles(paths)).toEqual({ current: { path: "presets/start.r2.json", revision: 2 }, next: "start.r3.json" });
    expect(startFiles([])).toEqual({ current: null, next: "start.r1.json" });
  });

  it("does not offer a start file as settings", () => {
    expect(presetFiles(paths).map((p) => p.name)).toEqual(["lp3-tuned"]);
  });

  it("reads a start file, and refuses anything else", () => {
    const c = { format: "cerebro-start-settings", preset: "folder:presets/lp3-tuned.json", name: "lp3-tuned", by: "td", at: "2099-01-01T00:00:00.000Z", version: { version: "v1", versionDate: "2099-01-01", born: "2099-01-01", commit: "x" } };
    expect(parseStartChoice(JSON.stringify(c)).preset).toBe("folder:presets/lp3-tuned.json");
    expect(() => parseStartChoice(JSON.stringify({ name: "lp3" }))).toThrow(/not a start-settings file/);
  });
});

describe("the pairing table in the data folder", () => {
  it("is tables/pairing.r<N>, the highest N, tsv or csv; none elsewhere", () => {
    expect(pairingFile(["tables/pairing.r2.tsv", "tables/pairing.r10.csv", "tables/priority.r11.txt", "lp/pairing.r99.tsv"])).toEqual({ path: "tables/pairing.r10.csv", revision: 10 });
    expect(pairingFile(["tables/priority.r3.txt", "pairing.r1.tsv"])).toBeNull();
  });
});

describe("a folder of recordings (any folder without lp/, ADR 37ed)", () => {
  const PLAIN = [
    "20990101a.dat",
    "jenn/2021/20990102a.dat",
    "jenn/old/20990102a.dat",
    "notes.txt",
    "cerebro/spikes/20990101a.r1.spikes.json",
    "cerebro/runs/20990101a.runs.json",
    "cerebro/presets/mine.json",
    "cerebro/presets/start.r1.json",
    "cerebro/tables/priority.r2.txt",
    "cerebro/old/20990109a.dat",
    "spikes/20990101a.r9.spikes.json",
  ];
  const lib = buildLibrary(PLAIN, PLAIN_DIRS);

  it("finds recordings at any depth, and what cerebro wrote under cerebro/", () => {
    expect(lib.map((c) => c.cell)).toEqual(["20990102a", "20990101a"]);
    expect(lib.find((c) => c.cell === "20990101a")).toEqual({
      cell: "20990101a", recording: "20990101a.dat", sameDayRecordings: [],
      runs: "cerebro/runs/20990101a.runs.json", spikes: { path: "cerebro/spikes/20990101a.r1.spikes.json", revision: 1 },
    });
    expect(presetFiles(PLAIN, PLAIN_DIRS)).toEqual([{ name: "mine", path: "cerebro/presets/mine.json" }]);
    expect(startFiles(PLAIN, PLAIN_DIRS)).toEqual({ current: { path: "cerebro/presets/start.r1.json", revision: 1 }, next: "start.r2.json" });
    expect(priorityFile(PLAIN, PLAIN_DIRS)).toEqual({ path: "cerebro/tables/priority.r2.txt", revision: 2 });
  });

  it("names a recording found in more than one place, the one listed first", () => {
    expect(lib.find((c) => c.cell === "20990102a")!.recording).toBe("jenn/2021/20990102a.dat");
    expect([...duplicateRecordings(PLAIN, PLAIN_DIRS)]).toEqual([["20990102a", ["jenn/2021/20990102a.dat", "jenn/old/20990102a.dat"]]]);
  });

  it("leaves the lab's layout as it was: a spikes/ folder there is not cerebro's", () => {
    expect(buildLibrary(PLAIN).map((c) => c.cell)).toEqual(["20990101a"]);
    expect(buildLibrary(PLAIN)[0].spikes).toEqual({ path: "spikes/20990101a.r9.spikes.json", revision: 9 });
  });
});

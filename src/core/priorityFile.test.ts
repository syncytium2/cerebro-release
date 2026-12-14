import { describe, expect, it } from "vitest";
import { parsePriority, priorityFile, savedSince } from "./library.ts";

describe("the priority list in the data folder", () => {
  it("takes the highest revision in tables/, and nothing elsewhere", () => {
    expect(priorityFile(["tables/priority.r1.txt", "tables/priority.r12.txt", "tables/priority.r3.txt", "presets/priority.r99.txt", "tables/notes.txt"]))
      .toEqual({ path: "tables/priority.r12.txt", revision: 12 });
    expect(priorityFile(["spikes/a.r1.spikes.json"])).toBeNull();
  });

  it("reads the names and the header, in either line ending", () => {
    const p = parsePriority("# cerebro priority list r2\r\n# made 2026-11-16T17:00:00.000Z\r\n# by pairing-tables v140, 2026-11-16 (born 2026-09-18)\r\n20261020a\r\n\r\n20261020b\n");
    expect([...p.names]).toEqual(["20261020a", "20261020b"]);
    expect(p.made).toBe("2026-11-16T17:00:00.000Z");
    expect(p.by).toBe("pairing-tables v140, 2026-11-16 (born 2026-09-18)");
  });

  it("reads a list with no header as one that does not say when it was made", () => {
    const p = parsePriority("20240813b\n20240814a\n");
    expect(p.names.size).toBe(2);
    expect(p.made).toBeNull();
  });

  it("lists the cells saved after the tables were made", () => {
    const created = { a: "2026-11-12T20:00:00Z", b: "2026-11-16T18:00:00Z", c: null, d: "2026-11-13T09:00:00Z" };
    expect(savedSince("2026-11-12T21:00:00Z", created)).toEqual(["b", "d"]);
    expect(savedSince(null, created)).toEqual([]);
  });
});

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CHECKS } from "./validation.ts";

// The page is drawn from docs/parity.md: every entry names the heading its evidence is under. When a heading changes
// (a part newly validated, say), this fails, and the page's entry is read again against the new section.
describe("Methods & validation follows docs/parity.md", () => {
  const headings = readFileSync("docs/parity.md", "utf8").split(/\r?\n/).filter((l) => l.startsWith("## ")).map((l) => l.slice(3).trim());
  it.each(CHECKS.map((c) => [c.what, c.parity]))("%s: its parity.md heading is there", (_what, heading) => {
    expect(headings).toContain(heading);
  });
  it("names each part once", () => {
    expect(new Set(CHECKS.map((c) => c.what)).size).toBe(CHECKS.length);
  });
});

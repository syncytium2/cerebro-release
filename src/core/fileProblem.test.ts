import { describe, expect, it } from "vitest";
import { fileProblem } from "./fileProblem.ts";
import { openHeka } from "./heka.ts";

const named = (name: string, message: string) => Object.assign(new Error(message), { name });
const bytes = (u: Uint8Array) => ({ size: u.byteLength, read: async (at: number, n: number) => u.slice(at, at + n) });

describe("fileProblem", () => {
  it("names the file and says what to do for the browser's errors, keeping the message", () => {
    const m = fileProblem("a.dat", named("NotReadableError", "The requested file could not be read"));
    expect(m).toMatch(/^a\.dat could not be read from the disk\. If it lives in Dropbox/);
    expect(m).toMatch(/\(The requested file could not be read\)$/);
    expect(fileProblem("a.dat", named("NotFoundError", "x"))).toMatch(/list the folder again/);
    expect(fileProblem("a.dat", named("NotAllowedError", "x"))).toMatch(/allow access/);
  });

  it("says a file that is not PatchMaster's is not", async () => {
    const e = await openHeka(bytes(new TextEncoder().encode("hello, this is not a recording".padEnd(300, " ")))).catch((x: unknown) => x);
    expect(fileProblem("notes.dat", e)).toMatch(/^notes\.dat is not a PatchMaster recording\./);
  });

  it("says an unfinished recording is one, and how to recover it", async () => {
    const h = new Uint8Array(256);
    h.set(new TextEncoder().encode("DAT1"), 0); // a DAT1 header that lists no items: PatchMaster did not finish
    const e = await openHeka(bytes(h)).catch((x: unknown) => x);
    expect(fileProblem("crash.dat", e)).toMatch(/did not finish.*heka-recover/);
  });

  it("falls back to the message as it came", () => {
    expect(fileProblem("b.dat", new Error("something else"))).toBe("b.dat could not be read: something else");
    expect(fileProblem("b.dat", "plain")).toBe("b.dat could not be read: plain");
  });
});

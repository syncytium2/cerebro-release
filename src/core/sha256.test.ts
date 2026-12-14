import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { bufferSource } from "./bytes.ts";
import { sha256, sha256Source } from "./sha256.ts";

const node = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

describe("sha256", () => {
  it("gives the standard answers", () => {
    const of = (s: string) => {
      const h = sha256();
      h.update(new TextEncoder().encode(s));
      return h.hex();
    };
    expect(of("")).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    expect(of("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });

  it("agrees with Node's digest at every length around a block, fed in uneven pieces", async () => {
    const bytes = new Uint8Array(1000).map((_, i) => (i * 37 + 11) & 255);
    for (const n of [55, 56, 63, 64, 65, 119, 128, 1000]) {
      const b = bytes.subarray(0, n);
      for (const piece of [7, 64, 100, 4096]) expect(await sha256Source(bufferSource(b), undefined, piece)).toBe(node(b));
    }
  });
});

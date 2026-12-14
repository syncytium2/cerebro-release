// A ByteSource over a file on disk, for the command line and the oracle tests.
// Kept out of src/core/ so the core never imports Node.

import { open } from "node:fs/promises";
import type { ByteSource } from "../core/bytes.ts";

export async function fileSource(path: string): Promise<ByteSource & { close(): Promise<void> }> {
  const handle = await open(path, "r");
  const { size } = await handle.stat();
  return {
    size,
    async read(offset, length) {
      if (offset < 0 || offset + length > size) {
        throw new RangeError(`read ${offset}+${length} past end of ${size}-byte file`);
      }
      const buf = new Uint8Array(length);
      const { bytesRead } = await handle.read(buf, 0, length, offset);
      if (bytesRead !== length) throw new Error(`short read at ${offset}: ${bytesRead} of ${length}`);
      return buf;
    },
    close: () => handle.close(),
  };
}

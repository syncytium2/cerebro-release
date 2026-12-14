// Random access to a file's bytes, without loading the whole file.
//
// PatchMaster bundles run to hundreds of megabytes, and an analysis usually
// wants one series out of dozens. So the readers never ask for the file as one
// buffer: they read the small index trees once and then fetch each trace's
// samples when asked. In the browser that is `File.slice()`; under Node it is
// a positioned read on a file handle (see src/node/fileSource.ts).

export interface ByteSource {
  /** Total size in bytes. */
  readonly size: number;
  /** Exactly `length` bytes starting at `offset`; rejects if that runs past the end. */
  read(offset: number, length: number): Promise<Uint8Array>;
}

/** A ByteSource over a browser File or Blob. */
export function blobSource(blob: Blob): ByteSource {
  return {
    size: blob.size,
    async read(offset, length) {
      if (offset < 0 || offset + length > blob.size) {
        throw new RangeError(`read ${offset}+${length} past end of ${blob.size}-byte file`);
      }
      return new Uint8Array(await blob.slice(offset, offset + length).arrayBuffer());
    },
  };
}

/** A ByteSource over bytes already in memory (tests, small files). */
export function bufferSource(bytes: Uint8Array): ByteSource {
  return {
    size: bytes.byteLength,
    async read(offset, length) {
      if (offset < 0 || offset + length > bytes.byteLength) {
        throw new RangeError(`read ${offset}+${length} past end of ${bytes.byteLength}-byte buffer`);
      }
      return bytes.subarray(offset, offset + length);
    },
  };
}

/** Decode a fixed-width, NUL-padded Latin-1 string field. */
export function fixedString(bytes: Uint8Array, offset: number, width: number): string {
  let end = offset;
  const stop = Math.min(offset + width, bytes.byteLength);
  while (end < stop && bytes[end] !== 0) end++;
  let s = "";
  for (let i = offset; i < end; i++) s += String.fromCharCode(bytes[i]);
  return s;
}

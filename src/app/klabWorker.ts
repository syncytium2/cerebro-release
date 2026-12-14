// Reads an imaging file off the page's thread: 14 to 60 MB of JSON with base64 arrays would hold the page still.
// The page is sent what readKlab made of it, with the two arrays handed over, not copied.

import { readKlab, type Klab } from "../core/klab.ts";

export type KlabReply = { ok: true; klab: Klab; name: string; bytes: number } | { ok: false; why: string; name: string };

self.onmessage = async (e: MessageEvent<File>) => {
  const file = e.data;
  const post = (r: KlabReply, transfer: Transferable[] = []) => (self as unknown as { postMessage(m: KlabReply, t: Transferable[]): void }).postMessage(r, transfer);
  try {
    const klab = readKlab(JSON.parse(await file.text()));
    // each array sits alone in its buffer (klab.ts decodes them one by one), so both can be handed over
    post({ ok: true, klab, name: file.name, bytes: file.size }, [klab.time.buffer, klab.dff.buffer]);
  } catch (err) {
    post({ ok: false, why: err instanceof Error ? err.message : String(err), name: file.name });
  }
};

// A file that will not read, said so a person knows which file and what to do (ADR 37ed, part 5), in place of the
// browser's or the reader's own message. The original message is kept at the end, for whoever has to look further.

/** One sentence naming the file and what went wrong, then what to do, then the message as it came. */
export function fileProblem(name: string, e: unknown): string {
  const raw = e instanceof Error ? e.message : String(e);
  const kind = e instanceof Error || (typeof e === "object" && e !== null && "name" in e) ? String((e as { name?: unknown }).name ?? "") : "";
  const say = (what: string, todo: string) => `${name} ${what}. ${todo} (${raw})`;

  // the browser's file errors (DOMException names)
  if (kind === "NotReadableError")
    return say("could not be read from the disk", "If it lives in Dropbox or OneDrive, make it available offline; if it changed since the folder was chosen, list the folder again.");
  if (kind === "NotFoundError")
    return say("is no longer where it was", "It was moved, renamed or deleted since the folder was listed: list the folder again.");
  if (kind === "NotAllowedError" || kind === "SecurityError")
    return say("may not be read: the browser was not given access", "Choose the folder again and allow access when asked.");

  // the PatchMaster reader's errors
  if (/^Not a PatchMaster \.dat/.test(raw))
    return say("is not a PatchMaster recording", "Only PatchMaster .dat files open here; another program's file, or a copy cut short, starts differently.");
  if (/^Unbundled \.dat/.test(raw))
    return say("is a recording PatchMaster did not finish (it crashed)", "Its description is in separate files beside it; scripts/heka-recover.ts can make a readable copy (docs/heka-recover.md).");
  if (/no \.pul|^Tree |Implausible tree|past the end|^record at level|^Unknown TrDataFormat/.test(raw))
    return say("is damaged or cut short", "Copy it again from where it was recorded; if the copy there is the same, scripts/heka-recover.ts may recover it.");
  if (e instanceof RangeError)
    return say("ends before the samples it describes", "It is probably cut short: copy it again from where it was recorded.");
  return `${name} could not be read: ${raw}`;
}

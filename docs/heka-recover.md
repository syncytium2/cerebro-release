# Recovering a PatchMaster recording broken by a crash

Decision: `docs/adr/2026-12-03-44e8-a-patchmaster-recording-broken-by-a-crash-is-recovered-into.md`.

## How to tell one

A crashed recording is a folder holding `NAME.dat` **and** separate `NAME.pul`, `NAME.pgf`, `NAME.amp` (and usually
`.sol`, `.onl`, `.mrk`). A finished recording is a single `NAME.dat`. The `.dat` of a crashed one starts `DAT1`; cerebro
lists it as "cannot be read (Unbundled .dat ...)". The `.pul` and friends were saved when the last finished series
ended; the `.dat` kept growing until the crash, so its last-written time is about when acquisition stopped.

## Look first

    node scripts/heka-recover.ts "FOLDER/NAME.dat"

prints the series the `.pul` describes, how many bytes and seconds of samples follow them, and when that series
started if it ran until the `.dat` was last written. Nothing is written.

## Recover

    node scripts/heka-recover.ts "FOLDER/NAME.dat" -o OUT/NAME.dat --end-at-file-time
    node scripts/heka-recover.ts "FOLDER/NAME.dat" -o OUT/NAME.dat --start "2025-09-25 12:08:03" --start-source "imaging start, Process_231.oex + 12.4 s"

Give one of the two. `--end-at-file-time` takes the `.dat`'s last write as the end of the series; `--start` takes a
time you know (acquisition-computer local time), and `--start-source` must say where it came from. Both go into the
recovered series' comment and into `OUT/NAME.recovery.json`, with the tool's version and the SHA-256 of every source
file. The broken files are only read; the output must not exist.

The tool reads the result back with cerebro's ordinary reader and checks that the new series' first samples are the
bytes after the described ones. Then `node scripts/lp.ts OUT/NAME.dat --list` shows it like any recording.

## What is and is not recovered

Recovered exactly: every sample (the bytes are copied unchanged), the sample interval and scaling, the series and
stimulus layout. Set from the samples: the trace's min and max, the stimulus's last segment duration. Taken from the
previous series, because the broken files do not hold them: amplifier readings and settings (seal, holding, Rs, C-slow
and the like), the label. Supplied by you: the start time. Not handled yet: a lost series with more than one trace,
or interleaved samples; the tool refuses those and says why.

## Recovered so far

| Recording | Slice | Lost series | Start used | Where |
|---|---|---|---|---|
| 20250925a | 20250925_231 | s3, 2,055.5 s, 41,110,564 samples | 12:08:02.134, `.dat` last written 12:42:17.663 less 2,055.5 s (imaging start 12:08:03) | not yet placed (Tony) |

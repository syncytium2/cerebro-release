# ADR 2026-12-03-44e8: A PatchMaster recording broken by a crash is recovered into a new bundle with the lost series added, never repaired in place

Status: Accepted, 2026-12-03. Tony, 2026-12-02, on 20250925_231 ("patchmaster hard crash during 231. data lost";
"there should be file components saved. check for a fragmented .dat file"): "this happens enough that having a tool
to open broken patchmaster files would be a major contribution".

## Context

When PatchMaster crashes during acquisition it never writes the bundle. What is left is a `.dat` whose header says
`DAT1` ("an empty or invalid BundleHeader", HEKA DataFile_v1000.txt) and the trees as separate files (`.pul`, `.pgf`,
`.amp`, `.sol`, `.onl`, `.mrk`), saved when the last finished series ended. The series running at the crash has its
samples in the `.dat`, written as they arrived, but no tree describes them. cerebro's reader refused such a file, and
so did every other reader the lab uses, so the recording was treated as lost.

20250925a (slice 20250925_231) is one: the `.pul` describes two series (11:56:27, 11:58:54) ending at byte 7,596,872
of an 89,818,000-byte `.dat` last written 12:42:17.66. The other 82,221,128 bytes are 2,055.5 s of recorded signal at
20 kHz. Counted back from the last write, they start at 12:08:02.1; the slice's imaging started at 12:08:03.

## Decision

- **Recover into a new file; never touch the broken one.** `node scripts/heka-recover.ts BROKEN.dat -o OUT.dat ...`
  writes an ordinary bundle (`DAT2`) holding the broken `.dat`'s bytes unchanged, then the trees with the lost
  series added, and `OUT.recovery.json`: tool version, sources with sizes, times and SHA-256, what was added and
  where its start came from. The output must not exist. Without `-o` it only reports.
- **What the lost series is given** follows what intact bundles of the lab show (20250925b, 20260303a, 20250826a,
  every series): its samples start where the last described series ends; its records are copies of the last
  series' with the counters (series, amplifier state, stimulus index), time, sample range and data min/max set; the
  stimulus and amplifier trees get one more entry, the last stimulus segment lasting the recorded time.
- **Its start time is a stated choice, never invented silently.** The broken files do not hold it. The person gives
  it (`--start` with `--start-source`), or takes the `.dat`'s last-written time minus the samples' duration
  (`--end-at-file-time`); either way it is written into the series comment and the report.
- **The reader opens an unbundled `.dat` when given its `.pul`** (`openHeka(src, { pul })`), so the broken files can
  be inspected without recovering them.
- **Not handled yet, and refused with a reason:** a lost series with more than one trace, or interleaved samples.

## Consequences

- The check: an intact bundle broken on purpose (its last series dropped from the trees, the file unbundled) and
  recovered comes back the same size, with the same header, the same data bytes and the same stimulus, solution,
  marker and notebook trees as the original, on three lab recordings. What differs: the series comment (the
  recovery note), the start below a millisecond, the min/max in the last digits, and amplifier readings (seal,
  holding, compensation) that drift between series and are not in the broken files: the recovered series carries the
  previous series' values. `src/core/hekaRecover.test.ts` makes the same check on a recording built in memory.
- CRC fields in the copied records are stale. cerebro and Igor ignore them; whether PatchMaster itself opens a
  recovered file has not been tried.
- A recovered file is a new recording file in the lab's data. Where it goes, and what the broken one is renamed to so
  the app does not list two files with one name, is Tony's choice per file.

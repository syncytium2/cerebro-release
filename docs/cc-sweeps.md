# The sweep format: intracellular sweeps for cerebro

How cerebro holds sweeps from whole-cell recordings, current clamp first. `tools/nwb_icephys.py` writes the format
from NWB. `src/core/ccSweeps.ts` reads it, and the sweep viewer (`cc.html`) draws it. A reader of another source
(HEKA current clamp, ABF) should write the same format, so that everything after reading is shared.

## Files

One recording gives two files, side by side:

- `<name>.cc.json`: what every sweep is (below).
- `<name>.cc.f32`: every sample of every series, little-endian float32, one series after another. The JSON's
  `samples.count` is the total; each series gives its first sample (`at`) and its length (`n`).

## The JSON

| Field | What it holds |
|---|---|
| `format` | `"cerebro.cc-sweeps/1"` |
| `tool` | the program that wrote it, with its version, version date, born-on date and commit (AGENTS.md) |
| `source` | the file read (`file`) and its SHA-256 |
| `name`, `subject`, `sessionDescription`, `experimentDescription` | as the source gives them, verbatim |
| `samples` | `file`, `dtype` (`float32`), `endian` (`little`), `count` |
| `sweeps[]` | `response`, `stimulus` (a series, or `null`), `flags` (a list of sentences) |
| `notes` | what the reader saw in the file as a whole and made no sweep of: stimuli paired with no response, entries that are not series (since 2026-11-14; older exports lack it) |

A series holds: `name`, `type` (the NWB type), `unit`, `conversion`, `offset`, `rate` (samples/s, or `null` when the
file gives none or one that is not positive), `startingTime` (`null` when absent or NaN), `n`, `dtype` (as the source
stored it), `sweepNumber`, `electrode` (the name of the electrode it links to, or `null`; since 2026-11-14),
`stimulusDescription`, `description` (parsed JSON when the source's text was JSON, otherwise the text), and `at`.

Every series in `acquisition` becomes a sweep, whatever its type: voltage clamp, a TTL `TimeSeries`, a stimulus stored
there. The page draws and measures only current clamp (`CurrentClampSeries`, `IZeroClampSeries`) and lists the rest.

The flags (the same sentences from `tools/nwb_icephys.py` and `src/core/ccSweeps.ts`): a stimulus type stored under
acquisition; a current-clamp unit other than volts, or a conversion that is not 1, 1e-3 or 1e-6 (to 1 part in a
million, since files store it as float32); a voltage-clamp conversion that is not 1, 1e-9 or 1e-12; a voltage whose
median size by the file's unit is beyond 1 V (mV labelled volts); a current beyond 1 µA (pA labelled amperes), in a
voltage-clamp response or a current-clamp stimulus; no rate; no stimulus for a current- or voltage-clamp response
(I=0 has none by design); a current-clamp response paired with another kind of stimulus or a stimulus not in amperes;
stimulus and response of different length or rate; several stimuli on one sweep number; a NaN starting time. Storage
as float64 is not a flag: `dtype` records it, and float32 holds any recorded voltage or current to far below its noise.

## What is not done

- **No correction.** The samples are the numbers the source stored, before its conversion. In NWB terms, a value is
  `data × conversion + offset` in the series' `unit`. Where the source contradicts itself, the sweep's `flags` say
  so and nothing is changed. Cases seen in DANDI 000292:
  - a voltage with conversion 1e-12;
  - a current-clamp response paired with a `VoltageClampStimulusSeries` in volts.

  A person decides what a flagged file means. Any reading other than the file's own is recorded wherever it is used.
- **No pairing by name or position.** A response and its stimulus are paired by the NWB `sweep_number`. Where more
  than one stimulus holds the sweep number, the one linked to the response's electrode is taken; if that does not
  settle it, the sweep is flagged and not paired. The sweep table is not read: in every set met it agrees with the
  `sweep_number` attributes where it lists a series, and in DANDI 001261 it lists only the responses.
- **No measurement.** The format and the viewer carry and draw traces. Threshold, rheobase and input resistance are
  separate tools (see
  [ADR c89e](adr/2026-11-14-c89e-ap-threshold-by-the-first-derivative-and-by-the-second-deriv.md) for threshold).

## Use

```
~/.venvs/nwb/bin/python tools/nwb_icephys.py FILE.nwb... -o data/cc/<set>
npm run build && npx vite preview --port 4199
# open http://localhost:4199/cc.html and choose the folder's files
node scripts/cc-check.mjs SYNTHETIC_DIR OUTDIR [NWB_DIR]  # with CEREBRO_URL=http://localhost:4199/
```

The exporter needs h5py and numpy. Exports are made from recordings, so `data/cc/` and `*.cc.f32` are not committed.

# cerebro

Collector, detector, Cerebro: a port of the lab's Igor Pro electrophysiology
procedures ("td analysis", in `coding-project`) to TypeScript that runs in the
browser and from the command line. Until 2026-11-11 this repository was a
local folder named `td_analysis`. The lab's recordings never leave the machine. It follows the pattern of
`no_peak`, the lab's port of CLUSTER.

**What the work is for, in order, is in [docs/PRIORITIES.md](docs/PRIORITIES.md).**

Everything is checked against Igor's own output on real recordings.
[docs/parity.md](docs/parity.md) says what matches, how closely, and what has
not been checked yet. [docs/oracle-data.md](docs/oracle-data.md) maps the lab's
recordings and Igor results to the analysis each one can test.

Status is in [docs/MILESTONES.md](docs/MILESTONES.md); decisions are in [docs/adr/](docs/adr/README.md).

## What works so far

- **PatchMaster reader** (`src/core/heka.ts`). Reads `.dat` bundles (DAT1/DAT2)
  and each trace on demand, so large files are not loaded whole. Matches Igor's
  reader sample for sample. Not yet read: the stimulus, amplifier and solution
  trees.
- **Event detection** (`src/core/detect.ts`). The current `derivDetectP2`, used
  for both PSCs and loose-patch action currents.
- **The lab's detection presets** (`src/core/presets.ts`). Reads and writes
  BlastPanel's `.ibt` settings files; the lab's nine are in `presets/`.
- **Settings files** (`src/core/settings.ts`). Named, readable detection
  settings that say what sampling rate they were tuned at.
- **Smart concatenate** (`src/core/smartConc.ts`). Several series' events on
  one time axis, with the gaps between series. Identical to Igor on 57 stored
  results.
- **The loose-patch pipeline** (`scripts/lp.ts`). Recordings in, one stream of
  event times per cell out.
- **The spike file** (`src/core/spikeFile.ts`, [docs/spike-file.md](docs/spike-file.md)).
  How event times go to other tools: full precision, a hash, and what `t = 0` is.
- **Igor's numeric operations** (`src/core/igorOps.ts`). Box smoothing,
  differentiation, level finding, range statistics and area, as Igor computes
  them.

The app's detection page ends in a review grid in the style of Cerebro: 25
events at a time, turned down or restored with a click, missed ones added, and
each series confirmed. The smart-concatenate page follows it: choose the series
to join, see every event against time with the gaps between series shaded,
count them in bins, and save the cell's spike file.

Next: the average event and the downstream analyses. Cluster analysis
on event rates will use `no_peak`'s core rather than a second port.

## The app

On another computer, without installing anything: see [docs/other-machines.md](docs/other-machines.md).

```sh
npm install
npm run dev      # then open the address it prints
```

Two pages so far. **The Collector:** choose `.dat` files, choose the series label, say whether a long gap
between series is a second cell, and confirm which series is `t = 0`. **Detection:** pick a preset, tune the
settings on the raw trace and its derivative (the view is re-detected as you type, and candidates that were turned
down are marked with the reason), then run each series in full and save one spike file per cell to a folder you pick
(Chrome or Edge). Review of events by eye is not built: what is saved is raw detection, and the file says so.

`node scripts/browser-check.mjs RECORDING.dat OUTDIR` runs both pages in Chrome on a real recording and saves
screenshots.

## Command line

```sh
npm install
node scripts/heka-tree.ts FILE.dat                        # what is in a file
node scripts/detect.ts FILE.dat --preset presets/lp2.ibt -o events.csv
node scripts/detect.ts FILE.dat --preset presets/lp2.ibt --series 8,9 --set peakThreshold_pA=25

node scripts/lp.ts FILE.dat --list                        # series, labels, times, gaps
node scripts/lp.ts FILE.dat --preset presets/lp3.ibt --spikes OUTDIR
node scripts/lp.ts FILE.dat --preset presets/lp3.ibt --set peakThreshold_pA=20 \
    --save-settings lp3-20pA.json --tuned-at 20 -o times.csv
python tools/pxp_sct.py EXPERIMENT.pxp --spikes OUTDIR     # cells already analysed in Igor
```

`detect.ts` writes one row per event, with the settings in `#` header lines.
There is no default preset on purpose: the settings decide the result, so they
must be chosen and recorded.

## Tests

```sh
npm test          # vitest
npx tsc -b        # typecheck
```

The oracle suites (`*.oracle.test.ts`) need `data/oracle/`, which is
gitignored because the recordings are the lab's. Without it they skip, and a
green run covers only the hand-checkable tests. To build it for the reference
cell, 20200724a:

```sh
python3 -m venv tools/.venv && tools/.venv/bin/pip install igor2 numpy
# copy 20200724a.dat and "20200724a analysis.pxp" (Moenter lab Dropbox,
# "Practice Data Analysis - Amanda's cells") into data/oracle/, then:
tools/.venv/bin/python tools/pxp_extract.py "data/oracle/20200724a analysis.pxp" data/oracle/20200724a --match '^(d?20200724a)'
tools/.venv/bin/python tools/dropbox_hash.py data/oracle/*.dat   # compare with Dropbox's content hash
```

For the 20 kHz detector oracle, cell 20260115a (the experiment is 1.2 GB and igor2 cannot load it, so a
streaming extractor is used):

```sh
# copy 20260115.pxp (Dropbox, /Richard DeFazio/data/lp/) into data/oracle/, then:
tools/.venv/bin/python tools/pxp_extract_stream.py data/oracle/20260115.pxp data/oracle/20260115a --match '^d?20260115ag1s[2-6]sw1t1'
```

For the burst oracle, cell 20240827a (two folders of the same experiment):

```sh
# copy 20240827sct.pxp (Dropbox, /Richard DeFazio/data/lp/20240827/) into data/oracle/, then:
tools/.venv/bin/python tools/pxp_extract_stream.py data/oracle/20240827sct.pxp data/oracle/20240827a_burst --folder root:SCIW \
  --match '^(20240827a_sct|20240827a_sct_inf|intervals|inter_Intervals|intra_Intervals|ssTimes|sspoints|burstStartPoints|burstStartTimes|burstSpikes|burstDurations|burstTimes|burstpoints|burstDoubts|ssDoubts|intervalGapFlag|forwardIntervalsToGaps|backIntervalsToGaps|gSwPlusE|gEwPlusS)$'
tools/.venv/bin/python tools/pxp_extract_stream.py data/oracle/20240827sct.pxp data/oracle/20240827a_vbw --folder root:SCIW:wavesFromAnalysis \
  --match '^forza_(bww|bn|mbd|spb|bf|ssn|ssf|tf|inter|intra|bdoubts|ssdoubts|bw_.*_bds)$'
```

## Layout

- `src/core/`: the analysis code. Pure TypeScript, with no DOM and no Node
  imports. Imports inside it carry explicit `.ts` extensions so that plain
  `node` can run the scripts without a build step.
- `src/node/`: Node-only helpers, such as reading files from disk.
- `src/testing/`: oracle loading.
- `scripts/`: command-line tools.
- `tools/`: Python helpers for pulling Igor output out of `.pxp` files.
- `presets/`: the lab's `.ibt` detection settings.

## License

BSD 3-Clause (`LICENSE`). One file is not: `src/core/ipfx.ts`, the optional `ipfx` AP-threshold method, is a port of
the Allen Institute's IPFX and stays under the Allen Institute Software License, which does not permit
redistribution for commercial purposes without their permission (`NOTICE.md`, `LICENSES/`).

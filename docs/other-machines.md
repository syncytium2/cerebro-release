# Running cerebro on another computer

There are two ways, for two needs. Neither moves recordings anywhere: the data stay in the Dropbox `data/` folder,
synced to each computer, and the app reads them in the browser.

## 1. To detect and review: the packaged app

For a person who only uses the app. No git, no Node toolchain, no install.

**Make a package** (on a computer with the repository, from a committed state):

```
node scripts/package-app.mjs OUTDIR
```

This builds the app and writes `OUTDIR/cerebro-v<N>-<date>/`:

| File | What it is |
|---|---|
| `app/` | The built app (about 400 KB). |
| `Start cerebro.cmd` | Windows launcher: starts the local server with Python, or Node if there is no Python, and opens the browser. |
| `start-cerebro.command` | The same for macOS (and Linux). |
| `serve.py`, `serve.mjs` | The local server. It answers this computer only (127.0.0.1), on port 8765 unless that is taken. |
| `README.txt`, `VERSION.json` | What it is, how to start it, and the version, commit and date it was built from. |

A package is never replaced: a newer one is a new folder beside it. The version is in the app's top bar and in every
spike file it writes, so a file says which package made it. A working copy with uncommitted changes is refused
unless `--allow-dirty` is given, and then the version says "with uncommitted changes".

**On the other computer:** copy the folder there (or keep it in Dropbox), double-click the launcher, and in the
page choose the Dropbox `data/` folder once. The browser remembers it at that address. It needs:

- Chrome or Edge. Other browsers cannot open a folder.
- Python 3 or Node, for the local server. A browser will not run the app from a file opened directly.
- The Dropbox `data/` folder synced.

What a computer remembers is its own: the data folder chosen, the reviewer's name. What the folder holds is shared:
spike files, runs, saved settings, and the settings every cell starts from (`presets/start.r<N>.json`, ADR 171b).
Two people saving the same cell at the same time each write a new revision; neither replaces the other. Dropbox may
still make a "conflicted copy" if both write the same revision number within its sync delay, so do not review one
cell on two computers at once.

Checked on 065, 2026-11-13: a package served by `serve.py` and by `serve.mjs`, each driven in Chrome through
detection, review, saving, start settings and the viewer's ghost (`scripts/viewer-layers-check.mjs`,
`scripts/start-settings-check.mjs` with `CEREBRO_URL`). Not yet run on any other computer.

## 2. To develop: the repository

```
git clone https://github.com/syncytium2/cerebro.git      # private: needs access to syncytium2
cd cerebro
npm ci
node scripts/check-machine.mjs "<Dropbox>/Richard DeFazio/data"
npm run dev
```

`check-machine.mjs` says what is there and what is missing, and changes nothing. It needs:

- Node 22.18 or newer. The scripts run TypeScript directly by stripping types.
- git, which the version stamp reads.
- Python 3 for `tools/`; `igor2` and `numpy` only for `tools/pxp_extract.py` and `tools/pxp_list.py`.
- Chrome or Edge for the app and for the browser checks (`scripts/*-check.mjs`).
- `data/oracle/` for the tests against Igor's output. It is the lab's, never committed; copy it from 065. Without it
  those suites skip, and a green run does not cover them.

Paths are never built into the code: every script takes its files as arguments, and the app takes its folder from
the person. Nothing in the repository names this computer.

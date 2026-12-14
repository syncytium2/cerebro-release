# ADR 2026-11-11-9b28: Event times leave cerebro as one JSON file per cell, carrying its own integrity check and time zero

Status: Proposed, 2026-11-11

Tony asked for the direction on 2026-11-11 ("i'd like to streamline and optimize data transfer to avoid any loss";
"our export should include the absolute start time as confirmation and matching prior to heavy deconvolution
steps") and said "go" after the plan to draft the contract was stated. He has not ruled on the format's details
(JSON, the field list, the folder), and interface2, the first reader, has not seen it. Accept or supersede once
both have.

## Context

Event times reached MATLAB by hand: detect and confirm in Igor, smart-concatenate, save a CSV, open it in MATLAB,
paste into an open `.mat` file. Measured on 2026-11-11 ([parity.md](../parity.md)): every CSV was saved with 6
significant digits, so times past 1000 s are off by up to 5 ms and intervals by up to 10 ms. The CSV also carried
no settings, no record of which series were joined, and nothing to say whether a silent cell was empty or never
analysed.

The times are used with calcium imaging. PatchMaster is started by a TTL pulse from the imaging software on the
same computer, so spike `t = 0` is imaging `t = 0`, provided the series taken as zero is the triggered one. After a
movement restart that is a later series, and choosing it is a person's call. Igor's smart conc expressed the choice
as "zero is the first series selected", and nothing recorded it.

## Decision

Event times leave cerebro as one JSON file per cell, `<cell>.r<N>.spikes.json`, specified in
[docs/spike-file.md](../spike-file.md) and written by `src/core/spikeFile.ts`.

- Times are doubles written as their shortest exact decimal. The file carries their count and the SHA-256 of
  their little-endian float64 bytes; a reader recomputes both and refuses a mismatch.
- The file states what `t = 0` is: the series, its PatchMaster time stamp, the acquisition computer's local time,
  and how the series was chosen.
- A cell with no events gets a file with an empty list.
- Files are never overwritten. A new export of a cell is the next revision.
- The file records the detection settings, the series joined, the series left out and why, the gaps, and whether
  a person reviewed the events.
- JSON, not `.mat`: readable by eye and by any tool, writable from the browser, and not tied to MATLAB's file
  versions. The CSV in the lab's old layout stays available from the command line for anything that still needs it.

## Consequences

- interface2 needs a reader. `reference/read_cerebro_spikes.m` shows the contract can be met from MATLAB; the
  reader they use is theirs to own and test against `fixtures/spike-file/`.
- The existing analysed cells get the same format, written from the Igor experiments by `tools/pxp_sct.py`, so
  there is one way in. What Igor never recorded (settings, review, and often which series set `t = 0`) is `null`
  in those files, so a reader has to handle "not recorded" as well as yes and no.
- A reader that has the imaging start time can check it against `timeZero.localClock` before deconvolution. That
  also tests the clock correction in `acquisitionClock`.
- The review interface, when built, has to make the user confirm the time-zero series and has to fill `review`.
- Changing a field's meaning is a new `version`, a new ADR, and a handoff to every reader.

## Enforced by

`src/core/spikeFile.test.ts` (round trip, hash, refusal of altered files, the committed sample). `scripts/lp.ts`
reads back every file it writes before saving it and refuses to overwrite. The MATLAB check was run by hand.

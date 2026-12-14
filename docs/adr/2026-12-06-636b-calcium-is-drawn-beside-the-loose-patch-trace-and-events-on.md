# ADR 2026-12-06-636b: Calcium is drawn beside the loose-patch trace and events on the join page, from interface2's lab file, only when it was made from the cell shown

Status: Accepted, 2026-12-06

Tony approved the scope in the colonel_kernel session ("mac kernel contract"), which relayed it; he has not said it in
this one. The mechanism below is this session's.

## Context

Reading interface2's first export-r4 files on 2026-12-06, the colonel_kernel session met a cell (20260924a, slice
20260924_418) whose last event is at 4360 s while imaging runs to 4800 s. Had the cell gone quiet, or had the loose
patch lost it? Neither the spike file nor the calcium answers that alone. The spike file showed the electrode was
recording throughout; the calcium showed high K+ applied from 4200 s and a rise in every ROI: depolarization block.
A person needs the calcium, the continuous loose-patch trace and the detected events on one time axis.

The join page drew each event cut out of its series (20 ms either side), not the trace between events.

interface2 already exports each imaging recording for the lab as `<slice_id>.klab.json` ("colonel-lab-recording",
version 3: colonel_kernel `docs/lab-recording-contract.md`, branch `lab-contract-v3`). It carries dF/F0 with blanked
frames as NaN, the frame times, the ROI the patched cell is, the protocol's regions, the cleaning spans, and which
spike file it was made from with the offset applied.

## Decision

- **Where.** A panel at the foot of the join page's displays (`src/app/CalciumView.tsx`), absent until a person
  chooses a `.klab.json`. It shares the page's time axis and zoom. It works on any cell the page holds, so also on a
  saved cell taken up again.
- **What it draws.** Above: dF/F0 of the patched cell's ROI, and any other ROI ticked. Below: every joined series as
  one continuous trace, and the events in a strip: standing, added by hand, turned down. Across both: the regions as a
  band, and the loose-patch gaps shaded. On the calcium: blanked spans shaded, where the trace breaks, and onset-only
  spans outlined.
- **The continuous trace is lows and highs.** Each series is kept as its lowest and highest sample in every 5 ms
  (`src/core/envelope.ts`), made while the series is read to cut its events. Nothing is smoothed, so an event keeps
  its height. A whole series is never held.
- **No new format.** The lab file is read as it is (`src/core/klab.ts`), in a worker, every array's hash checked.
  Only version 3 is read. cerebro decodes the frame times and dF/F0 and nothing else, and never cleans.
- **Refusal.** The calcium is drawn only when the file was made from the cell as the page holds it (`matchKlab`):
  the same cell; the same events, by the hash of their times; and the same triggered series and offset as the cell's
  own pairing with that recording. When the cell names no pairing, the file's series must be the cell's t = 0 with no
  offset, and the page says so. Each refusal says which. A difference in the gaps does not move the picture, so it is
  said and not refused.
- **The offset's sign** is cerebro's: times minus `offset_s` are seconds from the imaging start. interface2 confirmed
  it is the same number with the same sign (2026-12-06; `if2_spikes.m`, db4 `spike_offset_s`).
- **A frame is drawn as a step** from its time to the next frame's, as interface2 asked. Whether a frame's time marks
  the start, middle or end of its exposure is not known, and the page says so.
- **The page says the two clocks agree only to about a second** (`docs/spike-file.md`, "Checking t = 0 against the
  imaging clock").
- **A made-up file for trying it.** `scripts/klab-synthetic.ts` makes a lab file from a spike file, with calcium that
  follows its events. `scripts/calcium-check.mjs` drives the page with it.

## Consequences

- The public build has the panel too. The file is chosen by hand and read on the person's computer.
- An imaging file goes stale whenever the cell is reviewed again: the page then refuses it until interface2 exports
  from the new revision. That is the spike-file agreement's rule for every consumer (`docs/spike-file.md`, point 6).
- Checked on a real recording (`20200724a`) with a made-up imaging file. **Not checked on a real export:** this
  computer has no version 3 file and no recording of a paired cell. `calcium-check.mjs` takes a real file as its last
  argument for whoever has both.
- Series left out of the join are not drawn. For the question that started this, they may matter, and are the next
  thing to add if wanted.
- The axis now reaches as far as the imaging does, before t = 0 or past the last series, while a file is drawn.

## Amendments

- **2026-12-06: series not joined are drawn greyed** (Tony, 2026-12-06, "yes"; confirmed to the colonel_kernel
  session as "do it"). This replaces the consequence above that said they are not drawn. A series of the cell that is
  not joined (left out on the join page or the cells page, or never detected) is read while an imaging recording is
  drawn and laid in grey on the loose-patch panel where it was recorded, on a grey ground with its number. The page
  names each with the reason, and says its events are in no spike file: no events are marked there. The trace's scale
  takes these series in. The axis reaches forward to them, but not back before t = 0 and the imaging's start: a series
  that ends before that (an abandoned earlier run, often an hour before) is named and not drawn.
  `scripts/calcium-check.mjs` leaves a series out and checks it is named as drawn.
- **2026-12-06: checked on a real export** (Tony's go-ahead, 2026-12-06). This replaces the consequence above that
  said it was not. Cell `20260924a` was taken up by "Continue review" from `20260924a.r1.spikes.json` (109 events,
  reviewed) on the lab build at v239, and interface2's `20260924_418.klab.json` (version 3, export-r4, 48000 frames,
  26 ROIs) was chosen: read with no warning, matched with no refusal and no note, and drawn with its four regions,
  one blanked span, the five joined series and the 109 events. The picture is in the lab's darkroom,
  `cerebro/2026-12-06_calcium-view-real-file/`. The other 13 files of that export were not tried.

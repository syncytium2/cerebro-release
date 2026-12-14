# ADR 2026-11-11-a254: The repository is named cerebro

Status: Accepted, 2026-11-11

Decided by Tony on 2026-11-11. Asked what the port should be called on GitHub, with `cerebro`,
`collector-detector-cerebro`, `codec` and `blastpanel` offered, he chose `cerebro`. Asked whether the GitHub
repository should be private or public, he chose private.

## Context

The port began on 2026-09-18 as a local folder named `td_analysis`, with no remote. On 2026-11-11 Tony could not
find it: he remembered it as a Python web app, and "td analysis" is the lab's name for the Igor procedures, so the
folder name did not say "web port". It took a search of every repository on the machine
([the record](../handoffs/2026-11-11-status-survey-and-push-prep.md)). He asked for a name "so i don't lose it
again. something like collector detector cerebro [these are the main tools i need immediately]".

The name `td_analysis` was also unavailable: `syncytium2/td_analysis` on GitHub is a private 2018 snapshot of the
Igor code, unrelated in history.

## Decision

The repository is `cerebro`: the GitHub repository `syncytium2/cerebro` (private), the local folder
`~/Developer/cerebro`, and the package name. The GitHub description carries the other two tool names: "Collector,
detector, Cerebro: browser port of the lab's Igor td analysis".

## Consequences

- "Cerebro" now means two things. In this repository's docs, the Igor review tool is written "Igor's Cerebro" or
  "Cerebro-style" wherever the two could be confused.
- The name covers more than the review tool: the reader (the Collector's job) and the detector live here too.
- Results files written before the rename start with `# td_analysis detect:`; later ones start with
  `# cerebro detect:`.
- Notes elsewhere that say `td_analysis` are dated records and stay as written: overlook's 2026-09-30 note, and
  this repository's first two commit messages.
- Making the repository public would be a new decision, and needs the review named in
  [the ADR on lab data](2026-11-11-5c72-lab-recordings-and-everything-derived-from-them-are-never-co.md).

## Enforced by

Unenforced.

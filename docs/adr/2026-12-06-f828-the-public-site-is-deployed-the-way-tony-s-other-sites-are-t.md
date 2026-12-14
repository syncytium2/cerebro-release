# ADR 2026-12-06-f828: The public site is deployed the way Tony's other sites are, to Cloudflare, by a script that checks and records

Status: Accepted, 2026-12-06

Tony decided the method and what may be shared. The hostname and the details of the script are this session's.

## Context

Asked where the public cerebro should be hosted, Tony answered on 2026-12-06: "use the estate method, icon on
tonydefazio.com. lab settings are fine to share."

"The estate method" is how his other sites are deployed (first_audition, gaba_excites, HHhero, tonydefazio.com itself):

- a Cloudflare Worker that only serves files, with the hostname declared in `wrangler.jsonc`;
- a deploy script that tests, builds, checks what was built, uploads, verifies both addresses and writes `DEPLOYED.md`;
- a Content Security Policy in the built pages that lets the page reach only its own address;
- a headless-browser check that fails on a console error or a request to another address;
- a deploy only on Tony's go-ahead.

## Decision

- **What is deployed** is the public build ([ADR fd7b](2026-12-05-fd7b-a-public-build-leaves-the-lab-s-project-tables-out-and-the-l.md)),
  `dist-public/`: no lab pairing table, no lab priority list.
- **The lab's settings files are in it.** `presets/` (the `.ibt` files, `lp-20khz.json`, `lp4.json`) ship as they
  already did, and `lp3` stays the setting the app starts with (ADR 973e). Tony: "lab settings are fine to share."
  Notes in two of them name the recording a setting was found on (`20260115a` in `lp-20khz.json`, `20240813b` in
  `lp4.json`). `scripts/public-build-check.mjs` allows a lab name only in an exact copy of a settings file, and
  prints each one.
- **Settings files are kept as files.** Vite wrote each small one into the bundle as a `data:` address, which the
  policy refuses, so the detection page had no settings. The public build sets `assetsInlineLimit: 0`, and the deploy
  fails if a bundle holds such an address.
- **Where.** A Worker named `cerebro`, at `cerebro.tonydefazio.com` (`wrangler.jsonc`). The name resolved to nothing on
  2026-12-06, so the first deploy creates it. Tony has not named the hostname; this is the plain choice.
- **How.** `npm run deploy` (`scripts/deploy.mjs`), and never a bare `wrangler deploy`. `--dry-run` does everything
  before the upload. It differs from first_audition's script in three ways, each because of how cerebro works:
  - it deploys the commit `origin/da-core` points at, and refuses any other. cerebro has no `main` to release from,
    and several computers work on it at once;
  - it makes no release commit. cerebro's version is its commit count (`scripts/toolVersion.ts`), not a number in
    `package.json`;
  - it pushes the commit that records the deploy, because nothing is left unpushed (CLAIMS.md rule 0).
- **The security policy** is written into the public build's pages only (`vite.config.ts`). The lab's build is not
  changed. It allows WebAssembly, which the NWB reader needs, and nothing from another address.
- **The check** is `scripts/site-check.mjs`: both pages open, show their version, carry the policy, log no error, ask
  nothing of another address and show no lab name. It opens no recording.
- **The icon on tonydefazio.com** is added after the site is live, in that site's own repository and by its own
  rules: it links only to sites that answer.

## Consequences

- A person's recordings still never leave their computer. The policy now also stops the page from sending anything,
  whatever code it runs.
- The site is public while the repository is private and has no licence. A licence is Tony's to choose.
- `src/core/ipfx.ts` is a port of the Allen Institute's IPFX, whose licence does not allow commercial use without
  permission. That has to be settled with the licence, before or soon after the first deploy.
- What the site shows is whatever `origin/da-core` holds on the day of a deploy, including pages not yet validated
  against Igor (`docs/parity.md`). The current-clamp page says how far its measures are checked.
- The app needs Chrome or Edge to open a folder. Other browsers get the page and cannot use it.

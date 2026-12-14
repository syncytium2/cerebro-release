# ADR 2026-12-06-d084: cerebro is under the BSD 3-Clause license, and the IPFX port stays under the Allen Institute's

Status: Accepted, 2026-12-06

## Context

The public site ([ADR f828](2026-12-06-f828-the-public-site-is-deployed-the-way-tony-s-other-sites-are-t.md)) needed a
license. The session recommended BSD 3-Clause, and raised two things: `src/core/ipfx.ts` is a port of the Allen
Institute's IPFX, whose license does not permit redistribution for commercial purposes without their permission; and
the Igor procedures cerebro ports were written at a university.

Tony, 2026-12-06: "igor was written at university of virginia, university of miami, and umich. deploy with bsd-3 and
clearly attribute the ipfx file. it is not a core part of my workflow".

## Decision

- **cerebro is BSD 3-Clause** (`LICENSE`), Copyright (c) 2026, Tony DeFazio, as first_audition is.
- **`src/core/ipfx.ts` is not.** It stays under the Allen Institute Software License, whose text is kept verbatim in
  `LICENSES/Allen-Institute-Software-License.txt`. The file's first lines say so, with the Allen Institute's copyright.
- **The attribution is shown wherever the method is:**
  - `NOTICE.md` and the README's License section;
  - the current-clamp page's footer;
  - beside the IPFX settings in the AP inspector;
  - `/LICENSE.txt` in every build (the license, the notice and the Allen Institute's text), linked from both pages.
  `npm run deploy` fails if that file lacks either license.
- **The method stays in the public build.** It is off unless a person turns it on (ADR 368f), and nothing else needs it.
- **Where the Igor procedures were written** is recorded in `NOTICE.md`, in Tony's words: the University of Virginia,
  the University of Miami and the University of Michigan.

## Consequences

- Anyone may use, change and pass on cerebro. A changed copy may not be promoted under the lab's name.
- A person who wants to charge for something that includes cerebro must leave `src/core/ipfx.ts` out, or ask the
  Allen Institute. `package.json` names both licenses for that reason.
- Whether any of the three universities holds rights in the Igor procedures has not been asked of them. The copyright
  line is Tony's, as on his other sites. If one of them says otherwise, this record is superseded.
- The repository is still private. The license applies to what the site serves, and to the code when it is published.

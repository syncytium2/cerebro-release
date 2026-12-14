# Notice

cerebro is Copyright (c) 2026, Tony DeFazio, under the BSD 3-Clause license (`LICENSE`).

## Where the methods come from

cerebro is a TypeScript port of the DeFazio lab's Igor Pro electrophysiology procedures. Those procedures were
written by Tony DeFazio and members of the lab, over the years, at the University of Virginia, the University of
Miami and the University of Michigan (Tony DeFazio, 2026-12-06).

## One file under another license

`src/core/ipfx.ts`, the optional `ipfx` AP-threshold method, is a port of part of
[IPFX](https://github.com/AllenInstitute/ipfx) 2.1.2: Copyright (c) 2018. Allen Institute. All rights reserved. It is
under the Allen Institute Software License (`LICENSES/Allen-Institute-Software-License.txt`), which is the 2-clause
BSD license plus a clause that does not permit redistribution for commercial purposes without the Allen Institute's
written permission. The method is off unless a person turns it on, and no other part of cerebro needs it: a copy of
cerebro without that file and its tests is under the BSD 3-Clause license alone.

`src/core/ipfx.fixture.json` holds IPFX's output on model traces, used to test the port.

## Libraries in the built app

React and react-dom (MIT), docx (MIT), and h5wasm with the HDF5 library it carries (their own permissive licenses,
in `node_modules/h5wasm/`).

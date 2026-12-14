// Simulated recordings made in the page, for a person who has no data of their own to hand: the same model cells
// the tour's pictures show (ADR 42bc; Tony, 2026-12-13). Each is handed to its page as a file, so it goes through the
// same reader a person's file does. Nothing is fetched and nothing is written.

import { simulatedLp } from "../core/simulatedLp.ts";
import { SIMULATED_CELLS, simulatedCc } from "../core/simulatedCc.ts";
import { versionLine, type AppVersion } from "./appVersion.ts";

/** What the pages say beside the switch while it is on. */
export const SIMULATED_LP_NOTE = "a made-up loose-patch cell: two series of biphasic events in bursts, in noise, as a PatchMaster .dat. Nothing here is a real recording.";
export const SIMULATED_CC_NOTE = "two model neurons under current steps, a regular-spiking pyramidal cell and a fast-spiking interneuron (Pospischil et al. 2008). Nothing here is a real recording.";

/** The simulated loose-patch cell as a PatchMaster bundle (src/core/simulatedLp.ts). */
export function simulatedLpFiles(): File[] {
  return [new File([simulatedLp().bytes as BlobPart], "simulated-cell.dat")];
}

/** The simulated current-clamp cells as cerebro's own exports (src/core/simulatedCc.ts): a manifest and its samples each. */
export function simulatedCcFiles(version: AppVersion): File[] {
  const tool = { name: "cerebro, in the page", version: version.version ?? null, versionDate: version.versionDate ?? null, born: version.born ?? null, commit: version.commit ?? null, line: versionLine(version) };
  return SIMULATED_CELLS.flatMap((cell) => {
    const { manifest, samples } = simulatedCc(cell, tool);
    return [new File([JSON.stringify(manifest)], `${cell.name}.cc.json`), new File([samples.buffer as ArrayBuffer], `${cell.name}.cc.f32`)];
  });
}

// The app's version, born-on date and commit (scripts/toolVersion.ts says what each means). A built app carries the
// version it was built from. Under the dev server that copy is fixed when the server starts and goes stale as the
// code changes, so the server is asked for the version as it is now.

import { useEffect, useState } from "react";

export type AppVersion = typeof __APP_VERSION__;

export const BUILT_VERSION: AppVersion = __APP_VERSION__;

export async function currentVersion(): Promise<AppVersion> {
  if (!import.meta.env.DEV) return BUILT_VERSION;
  try {
    const r = await fetch("/__cerebro_version", { cache: "no-store" });
    if (r.ok) return (await r.json()) as AppVersion;
  } catch {
    // the server is gone: say so in the commit rather than pass off the old version as current
  }
  return { ...BUILT_VERSION, commit: `${BUILT_VERSION.commit ?? "unknown"} (dev server's version at its start; it did not answer)` };
}

/** "cerebro v72, 2026-11-13 (born 2026-09-18)". */
export function versionLine(v: AppVersion): string {
  if (!v.version) return "cerebro, version unknown";
  return `cerebro ${v.version}, ${v.versionDate}${v.commit?.includes("uncommitted") ? ", with uncommitted changes" : ""} (born ${v.born})`;
}

/** The version for the page to show; asked again when the window comes back into focus. */
export function useAppVersion(): AppVersion {
  const [v, setV] = useState<AppVersion>(BUILT_VERSION);
  useEffect(() => {
    const ask = () => void currentVersion().then(setV);
    ask();
    window.addEventListener("focus", ask);
    return () => window.removeEventListener("focus", ask);
  }, []);
  return v;
}

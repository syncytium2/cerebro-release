// The header every page of cerebro shares (ADR 37ed, part 2), in the house style of Tony's other sites: the name and a
// line on what it is, a switch between the two kinds of analysis, the page's own buttons, then the privacy line, the
// version, the license, Methods & validation, and the way back to tonydefazio.com. It stays at the top of the window.

import type { ReactNode } from "react";
import { useAppVersion, versionLine } from "./appVersion.ts";
import { setTheme, useTheme } from "./theme.ts";

export type Area = "events" | "aps" | "methods" | "tour";

// The long words drop out of a narrower window (styles.css, .wide and .narrow), so the bar stays one line above the
// review grid (ADR 3b2c); the full words are in the hover text.
const AREAS: { area: "events" | "aps"; href: string; label: string; more: string; title: string }[] = [
  { area: "events", href: "/", label: "Events", more: " (loose patch)", title: "Detect and review events (loose-patch action currents, PSCs) in PatchMaster recordings, and join a cell's series into one list of event times." },
  { area: "aps", href: "/cc.html", label: "APs", more: " (current clamp)", title: "Measure action potentials and passive properties in current-clamp recordings: PatchMaster .dat, NWB, or exports." },
];

export function SiteBar(props: { area: Area; children?: ReactNode }) {
  const theme = useTheme();
  const version = useAppVersion();
  return (
    <nav className="topbar" aria-label="Pages">
      <a className="brand" href="/" title="cerebro: the lab's Igor Pro electrophysiology analysis, ported to the browser and checked against Igor's own output">cerebro</a>
      <span className="sub what wide">Igor's ephys analysis, in the browser</span>
      <span className="switch" role="group" aria-label="Analysis">
        {AREAS.map((a) => (
          <a key={a.area} href={a.href} className={props.area === a.area ? "on" : undefined} aria-current={props.area === a.area ? "page" : undefined} title={a.title} data-area={a.area}>{a.label}<span className="wide">{a.more}</span></a>
        ))}
      </span>
      {props.children}
      <span className="grow" />
      <span className="sub" title="Recordings are read on this computer; nothing is uploaded."><span className="wide">Recordings are read on this computer; nothing is uploaded.</span><span className="narrow">Nothing is uploaded.</span></span>
      <span className="sub" data-version title={`Version: the number of commits up to the one running, and that commit's date. Born: the date of the first commit. Commit ${version.commit ?? "unknown"}.`}>{versionLine(version)}</span>
      <a className="sub" href="/LICENSE.txt" target="_blank" rel="noopener" title="cerebro is under the BSD 3-Clause license. The optional IPFX threshold method on the current-clamp page is the Allen Institute's, under their license.">License</a>
      <a className={props.area === "tour" ? "sub on" : "sub"} href="/?tour" data-tour-link title="A tour of the tools on the pages themselves, with simulated data">Tour</a>
      <a className={props.area === "methods" ? "sub on" : "sub"} href="/methods.html" data-methods title="What each analysis does, what has been checked against Igor's own output, and what has not">Methods<span className="wider"> &amp; validation</span></a>
      <a className="sub" href="https://tonydefazio.com" title="Tony DeFazio's other tools">← tonydefazio.com</a>
      <button type="button" onClick={() => setTheme(theme === "dark" ? "light" : "dark")}>{theme === "dark" ? "Light" : "Dark"}</button>
    </nav>
  );
}

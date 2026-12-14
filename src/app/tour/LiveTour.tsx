// The live tour's card (ADR 42bc, amended 2026-12-14): a small panel in a corner of the Events and APs pages, over
// cerebro itself, with a tab for each kind of analysis. Opening a tab sets its page up on simulated data at once, so
// a person arrives on results (the 5 by 5 review; the AP table), and the card says what was pressed to get there.
// Then one part at a time: "Try this" presses the page's own controls (drive.ts), having said which. It opens on a
// first visit to the public site and at "/?tour" (the header's Tour link) in any build, and keeps its place when the
// tour moves from one page to the other. Closing it is remembered.

import { useEffect, useRef, useState } from "react";
import { find, point, run } from "./drive.ts";
import { tabOf, TOUR_CLOSING, TOUR_TABS, TOUR_VGIC, tourPage, type TourPage } from "./live.ts";

const SEEN = "cerebro-intro"; // localStorage: the tour has been closed once in this browser
const AT = "cerebro-tour-at"; // sessionStorage: the tour is open in this browser tab, at "tab:part"

const read = (store: () => Storage, key: string): string | null => {
  try {
    return store().getItem(key);
  } catch {
    return null; // storage refused (a private window): the tour shows, and can be closed each time
  }
};
const write = (store: () => Storage, key: string, value: string | null) => {
  try {
    if (value === null) store().removeItem(key);
    else store().setItem(key, value);
  } catch {
    /* kept for this page only */
  }
};

export interface TourPlace {
  tab: number;
  /** A part of the tab; one past the last is the tab's closing card. */
  part: number;
}

/** Where the tour opens on this page, or null when it stays closed. */
export function opensAt(page: TourPage | null, search: string, mode: string): TourPlace | null {
  if (!page) return null;
  const kept = read(() => sessionStorage, AT);
  if (kept !== null) {
    const [tab, part] = kept.split(":").map(Number);
    // a tab kept from the other page: the page a person is on wins, at its first part
    if (TOUR_TABS[tab]) return TOUR_TABS[tab].page === page || TOUR_TABS[tab].page === null ? { tab, part: part || 0 } : { tab: tabOf(page), part: 0 };
  }
  const q = new URLSearchParams(search);
  if (q.has("tour") || q.has("intro")) return { tab: tabOf(page), part: 0 };
  // a first visit to the public site opens on the tour: the Events page, set up on simulated data
  if (mode === "public" && page === "/" && read(() => localStorage, SEEN) !== "seen") return { tab: 0, part: 0 };
  return null;
}

/** Resolves once the page has not changed for `quiet` ms (nodes, attributes, text), or after `most` ms whatever it does. */
function stillFor(quiet: number, most: number): Promise<void> {
  return new Promise((done) => {
    let timer = setTimeout(finish, quiet);
    const limit = setTimeout(finish, most);
    const seen = new MutationObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(finish, quiet);
    });
    function finish() {
      seen.disconnect();
      clearTimeout(timer);
      clearTimeout(limit);
      done();
    }
    seen.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
  });
}

export function LiveTour() {
  const page = tourPage(location.pathname);
  const [at, setAt] = useState<TourPlace | null>(() => opensAt(page, location.search, import.meta.env.MODE));
  const [small, setSmall] = useState(false);
  const [left, setLeft] = useState(false);
  const [busy, setBusy] = useState(false);
  // The tab's page is being set up. True from the first frame when it will be, so the empty page is never shown.
  const [setting, setSetting] = useState(() => {
    const t = at ? TOUR_TABS[at.tab] : null;
    return !!t && t.page === page && !!t.ready && !find(t.ready);
  });
  const [said, setSaid] = useState("");
  const [applied, setApplied] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const stop = useRef(false);
  const unpoint = useRef<(() => void) | null>(null);
  const settingUp = useRef(false);

  useEffect(() => {
    write(() => sessionStorage, AT, at === null ? null : `${at.tab}:${at.part}`);
  }, [at]);
  useEffect(() => () => { unpoint.current?.(); }, []);

  const tab = at ? TOUR_TABS[at.tab] : null;
  const here = !!tab && tab.page === page;

  // Arriving on a tab's page: set it up at once, quickly, so the page is never empty under the card.
  const setUp = async () => {
    if (!tab || !here || settingUp.current) return true;
    if (tab.ready && find(tab.ready)) return true;
    settingUp.current = true;
    stop.current = false;
    setSetting(true);
    setProblem(null);
    // behind the cover nothing is watched, so nothing waits to be seen
    const failed = await run(tab.setup, setSaid, () => stop.current, 0);
    // the page draws its traces, grid and distributions over the next frames: the cover comes off when they are still
    if (!failed) await stillFor(600, 8000);
    window.scrollTo(0, 0);
    settingUp.current = false;
    setSetting(false);
    setSaid("");
    if (failed && !stop.current) setProblem(`${failed} Use the page yourself, or try again.`);
    return !failed;
  };
  useEffect(() => {
    void setUp();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [at?.tab]);

  if (!at || !tab || !page) return null;
  const end = here && at.part >= tab.parts.length;
  const part = here && !end ? tab.parts[at.part] : null;
  const working = busy || setting;

  const clear = () => {
    unpoint.current?.();
    unpoint.current = null;
    setSaid("");
    setApplied(false);
    setProblem(null);
  };
  const toPart = (n: number) => {
    if (working) return;
    clear();
    setAt({ tab: at.tab, part: Math.max(0, Math.min(tab.parts.length, n)) });
  };
  const toTab = (n: number) => {
    if (working || n === at.tab) return;
    clear();
    const next = TOUR_TABS[n];
    write(() => sessionStorage, AT, `${n}:0`);
    // a tab on the other page: go there, and the tour sets that page up on arrival
    if (next.page && next.page !== page) location.assign(next.page);
    else setAt({ tab: n, part: 0 });
  };
  const close = () => {
    stop.current = true;
    unpoint.current?.();
    write(() => localStorage, SEEN, "seen");
    setAt(null);
  };
  const tryThis = async () => {
    if (!part || working) return;
    clear();
    setBusy(true);
    let failed: string | null = (await setUp()) ? null : "The page could not be set up.";
    stop.current = false;
    if (!failed) failed = await run(part.actions, setSaid, () => stop.current);
    setBusy(false);
    if (stop.current) return;
    if (failed) {
      setSaid("");
      setProblem(`${failed} Nothing else was pressed. Try again, or use the page yourself.`);
      return;
    }
    setSaid("");
    setApplied(true);
    const el = find(part.point);
    if (el) unpoint.current = point(el);
  };
  // the simulated data is put away, and the tour with it
  const ownData = () => {
    find({ css: ['button[data-simulated="on"]'] })?.click();
    close();
  };
  const nextTab = TOUR_TABS.findIndex((t, i) => i > at.tab && t.page);
  const where = tab.page === null ? tab.label : end ? "end" : `${at.part + 1} of ${tab.parts.length}`;

  // While a tab's page is set up, the window is covered: a person sees one calm screen, then the finished page, and
  // none of the steps between (Tony, 2026-12-14: "a bunch of jerky transitions before the page is stable").
  if (setting) {
    return (
      <div className="tourcover" data-live-tour data-tour-cover data-tab={tab.id} data-part="none" data-busy="yes" role="status" aria-live="polite">
        <div>
          <p className="head">Opening {tab.label} on simulated data…</p>
          <p className="sub">{said || "Starting…"}</p>
          <p className="sub"><span className="simulated">Simulated data.</span> Made in this page; not a recording. Nothing is uploaded.</p>
        </div>
      </div>
    );
  }
  if (small) {
    return (
      <aside className={`livetour small${left ? " left" : ""}`} data-live-tour data-tab={tab.id} data-part={part?.id ?? "none"} aria-label="Tour">
        <button type="button" className="primary" onClick={() => setSmall(false)} data-tour-show>Tour · {tab.label} {tab.page ? where : ""} ▴</button>
      </aside>
    );
  }
  return (
    <aside className={`livetour${left ? " left" : ""}`} data-live-tour data-tab={tab.id} data-part={part?.id ?? (end ? "end" : "none")} data-busy={working ? "yes" : "no"} aria-label="Tour">
      <div className="bar">
        <span className="tabs" role="tablist" aria-label="Tour">
          {TOUR_TABS.map((t, i) => (
            <button key={t.id} type="button" role="tab" aria-selected={i === at.tab} className={i === at.tab ? "on" : undefined} disabled={working} onClick={() => toTab(i)} data-tour-tab={t.id}
              title={t.page ? `The tour of ${t.label}, on simulated data` : `${t.label}: no page yet`}>{t.label}</button>
          ))}
        </span>
        <span className="grow" />
        <button type="button" onClick={() => setLeft(!left)} title="Move this card to the other corner" aria-label="Move the tour to the other corner">{left ? "→" : "←"}</button>
        <button type="button" onClick={() => setSmall(true)} title="Fold the tour away; it stays one click from here" data-tour-fold>▾</button>
        <button type="button" onClick={close} title="Close the tour. It will not open by itself again; Tour in the top bar brings it back." data-tour-close>✕</button>
      </div>

      {tab.page === null ? (
        <>
          <h3>Voltage-gated ion channels <span className="sub">not built yet</span></h3>
          <p data-tour-vgic>{TOUR_VGIC}</p>
          <p className="tools"><a className="button" href="/methods.html">Methods &amp; validation</a></p>
        </>
      ) : end ? (
        <>
          {nextTab >= 0 ? (
            <>
              <h3>Next: {TOUR_TABS[nextTab].label}</h3>
              <p>That is {tab.label}. The other half of cerebro measures action potentials in current-clamp recordings.</p>
              <p className="tools"><button type="button" className="primary" onClick={() => toTab(nextTab)} data-tour-onward>Go to {TOUR_TABS[nextTab].label} ▶</button></p>
            </>
          ) : (
            <>
              <h3>Your own data</h3>
              <p>{TOUR_CLOSING}</p>
              <p className="tools">
                <button type="button" className="primary" onClick={ownData} data-tour-own>Put the simulated data away and close the tour</button>
                <a className="button" href="/methods.html">Methods &amp; validation</a>
              </p>
            </>
          )}
          <p className="tools"><button type="button" onClick={() => toPart(at.part - 1)} data-tour-back>‹ Back</button></p>
        </>
      ) : part ? (
        <>
          <h3>{part.title} <span className="sub" data-tour-where>{where}</span></h3>
          {!applied && <p>{part.body[0]}</p>}
          {/* the data keeps the window: the rest of the words, and what the setup pressed, open on request */}
          {!applied && (part.body.length > 1 || at.part === 0) && (
            <details data-tour-more>
              <summary>{at.part === 0 ? "More, and what the tour pressed to get here" : "More"}</summary>
              {part.body.slice(1).map((para) => <p key={para}>{para}</p>)}
              {at.part === 0 && <p className="sub arrived" data-tour-arrived>{tab.arrived}</p>}
            </details>
          )}
          {!applied && <p className="try">{part.tryThis}</p>}
          {applied && <p className="look"><strong>Look for:</strong> {part.lookFor}</p>}
          <p className="tools">
            <button type="button" className="primary" onClick={() => void tryThis()} disabled={working} data-tour-try>{busy ? "Working…" : applied ? "Try this again" : "Try this"}</button>
            <button type="button" className={applied ? "primary" : undefined} onClick={() => toPart(at.part + 1)} disabled={working} data-tour-next>Next ▶</button>
            {at.part > 0 && <button type="button" onClick={() => toPart(at.part - 1)} disabled={working} data-tour-back>‹ Back</button>}
          </p>
          {said && <p className="said" aria-live="polite" data-tour-said>{said}</p>}
          {problem && <p className="flag" data-tour-problem>{problem}</p>}
        </>
      ) : null}
      {problem && !part && <p className="flag" data-tour-problem>{problem}</p>}
      {tab.page && <p className="sub foot"><span className="simulated">Simulated data.</span> Not a recording.</p>}
    </aside>
  );
}

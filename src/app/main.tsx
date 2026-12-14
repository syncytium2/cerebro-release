import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import type { CellPlan } from "../core/collect.ts";
import type { HekaFile } from "../core/heka.ts";
import { Collector } from "./Collector.tsx";
import type { DetectedSeries } from "../core/exportCell.ts";
import { listFolder, rowsWord, type DataFolder } from "./dataFolder.ts";
import { Detection } from "./Detection.tsx";
import { Library, type OpenedCell } from "./Library.tsx";
import { SmartConc } from "./SmartConc.tsx";
import { SiteBar } from "./SiteBar.tsx";
import { LiveTour } from "./tour/LiveTour.tsx";
import { noteKey, type Notes } from "./CellNote.tsx";
import { pageFingerprint } from "./pageState.ts";
import "./styles.css";

type Stage = "cells" | "detect" | "join";
type Reviewed = { results: Record<string, DetectedSeries>; reviewer: string };

function App() {
  const [stage, setStage] = useState<Stage>("cells");
  // simulated: the job is the simulated cell (Collector's switch), which is not saved and is never asked about
  const [job, setJob] = useState<{ cells: CellPlan[]; files: Map<string, HekaFile>; id: number; simulated: boolean } | null>(null);
  const [simulatedOn, setSimulatedOn] = useState(false);
  // detection's results as they stand now, and the copy smart concatenate was last given
  const [live, setLive] = useState<Reviewed | null>(null);
  const [joined, setJoined] = useState<Reviewed | null>(null);
  // the data folder, and the cell opened from its list (with the stored runs that came with it)
  const [folder, setFolder] = useState<DataFolder | null>(null);
  const [opened, setOpened] = useState<(OpenedCell & { id: number }) | null>(null);
  // the folder is listed again after something was written, so a cell saved for the first time is in the list
  const folderChanged = () => {
    if (!folder) return;
    void listFolder(folder.dir).then(setFolder).catch(() => setFolder((f) => (f ? { ...f } : f)));
  };
  // Work that is in the page and not in a file: a detection, or anything changed since the last save.
  const [unsavedWork, setUnsaved] = useState(false);
  const unsaved = unsavedWork && !job?.simulated;
  // the browser asks before the page is left or refreshed while that is so
  useEffect(() => {
    if (!unsaved) return;
    const ask = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [unsaved]);
  // what was last saved, so the flag goes off when the page holds it again
  const [savedFingerprint, setSavedFingerprint] = useState<string | null>(null);
  // the next cell of the list as it is filtered, and a count that asks the list to open it
  const [nextCell, setNextCell] = useState<{ cell: string; how: "continue" | "open" } | null>(null);
  const [nextAsk, setNextAsk] = useState(0);
  const goNext = () => {
    if (!nextCell) return;
    if (unsaved && !window.confirm(`${job?.cells.map((c) => c.name).join(", ") ?? "This cell"} has changes that are not saved. Open ${nextCell.cell} and leave them?`)) return;
    setStage("cells");
    setNextAsk((n) => n + 1);
  };
  // cells saved in this visit, and a count that tells the cells page to start afresh for the next one
  const [saved, setSaved] = useState<string[]>([]);
  const [fresh, setFresh] = useState(0);
  // a person's notes on the cells, by recording and first series (CellNote.tsx); a cell taken up again brings its own
  const [notes, setNotes] = useState<Notes>({});
  const onNote = (key: string, text: string) => {
    setNotes((n) => ({ ...n, [key]: text }));
    if (job) setUnsaved(true);
  };

  const canJoin = !!job && !!live && job.cells.some((c) => live.results[c.units[c.zero]?.wave]);
  const toJoin = (r: Reviewed | null = live) => {
    if (!r) return;
    setJoined(r);
    setStage("join");
  };
  const show = (s: Stage) => ({ display: stage === s ? undefined : "none" });

  return (
    <main className="page">
      {/* always in reach, so no page has to be scrolled to leave it */}
      <SiteBar area="events">
        {/* below 1500 px the words shorten (styles.css, .wider) so the bar stays one line; the name a script or a screen
            reader finds stays the full one */}
        <button type="button" data-stage="cells" className={stage === "cells" ? "on" : undefined} onClick={() => setStage("cells")}>1 {rowsWord(folder).many}</button>
        <button type="button" data-stage="detect" aria-label="2 Detect and review" className={stage === "detect" ? "on" : undefined} disabled={!job} onClick={() => setStage("detect")}>2 Detect<span className="wider"> and review</span></button>
        <button type="button" data-stage="join" aria-label="3 Join and save" className={stage === "join" ? "on" : undefined} disabled={!canJoin} onClick={() => toJoin()}>3 <span className="wider">Join and </span><span className="narrower">S</span><span className="wider">s</span>ave</button>
        {job && <span className="where">{job.cells.map((c) => c.name).join(", ")}</span>}
        {job && stage !== "cells" && (
          <button type="button" data-next-cell disabled={!nextCell} onClick={goNext}
            title={nextCell ? `${nextCell.how === "continue" ? "Continue the saved review of" : "Open"} ${nextCell.cell}, the next cell in the cells page's list as it is filtered now (Priority only, Hide done, the search).` : "No cell after this one in the cells page's list as it is filtered now."}>
            {nextCell ? `Next cell: ${nextCell.cell} ▶` : "Last cell"}
          </button>
        )}
        {job && unsaved && <span className="flag" data-unsaved title="This cell's detection or review is in the page and not in a file. Save it on the join and save page. The browser will ask before the page is left or refreshed.">not saved</span>}
      </SiteBar>
      {/* Every page stays mounted once made, so none loses its work when another is shown. */}
      <div style={show("cells")}>
        <Library folder={folder} onFolder={setFolder} unfold={fresh} saved={saved} onOpen={(cell) => setOpened({ ...cell, id: (opened?.id ?? 0) + 1 })}
          next={nextAsk} onNextCell={setNextCell} />
        <Collector open={opened ?? undefined} clear={fresh} notes={notes} onNote={onNote}
          onSimulated={(on, byHand) => {
            setSimulatedOn(on);
            // simulated data taken away by hand: the detect and join pages it filled go with it
            if (!on && byHand && job?.simulated) { setJob(null); setLive(null); setJoined(null); setUnsaved(false); setStage("cells"); }
          }}
          onDetect={(cells, files) => {
            setJob({ cells, files, id: (job?.id ?? 0) + 1, simulated: simulatedOn }); setLive(null); setJoined(null); setUnsaved(false); setSavedFingerprint(null); setStage("detect");
            // a saved cell taken up again: its note, unless one has been typed here since
            const note = opened?.resume?.file.note;
            const cell = cells.find((c) => c.name === opened?.resume?.file.cell);
            if (note && cell) setNotes((n) => (n[noteKey(cell)] ? n : { ...n, [noteKey(cell)]: note }));
          }} />
      </div>
      {job && (
        <div style={show("detect")}>
          <Detection key={job.id} cells={job.cells} files={job.files}
            storedRuns={opened?.runs} storedRunsNote={opened?.runsNote} resume={opened?.resume} folder={folder} onFolderChanged={folderChanged}
            onResults={(results, reviewer, asOpened) => {
              setLive({ results, reviewer });
              // not saved: results that are neither the saved review as opened nor what was saved since
              setUnsaved(Object.keys(results).length > 0 && !asOpened && pageFingerprint(results) !== savedFingerprint);
            }}
            onSmartConc={(results, reviewer) => toJoin({ results, reviewer })} />
        </div>
      )}
      {job && joined && (
        <div style={show("join")}>
          <SmartConc key={job.id} cells={job.cells} files={job.files} results={joined.results} reviewer={joined.reviewer}
            onBack={() => setStage("detect")} onNextCell={() => { setFresh((n) => n + 1); setStage("cells"); }} folder={folder} notes={notes} onNote={onNote}
            onSaved={(cells) => { setSaved((all) => [...new Set([...all, ...cells])]); setSavedFingerprint(pageFingerprint(joined.results)); setUnsaved(false); folderChanged(); }} />
        </div>
      )}
    </main>
  );
}

// The tour is a card over the app itself (ADR 42bc, amended 2026-12-14): open on a first visit to the public site.
function Root() {
  return (
    <>
      <App />
      <LiveTour />
    </>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);

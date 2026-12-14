// The live tour (ADR 42bc, amended 2026-12-14): cerebro itself at work on simulated data. It has a tab for each kind
// of analysis. Opening a tab sets its page up at once (the simulated data opened and analysed), so a person arrives
// on results and never on an empty page; the card then says what was pressed to get there. Within a tab, each part is
// a short text, a "Try this" that says which controls it will press before it presses them, and what to look for. The tour presses the page's own controls, the ones a person would press, in view and outlined
// as they go: it chooses nothing behind the page's back (ADR 973e), and it holds no copy of what the pages do.
//
// The pattern is gaba_excites' guided tour (src/core/tour.ts there). Tony asked for it on 2026-12-14, after the tour
// of pictures cost him a minute trying to use a picture.

/** The two pages the tour runs on. */
export type TourPage = "/" | "/cc.html";

/**
 * How a control is found: the first selector in `css` that matches anything, then, with `text`, the first match whose
 * own text (trimmed) fits the pattern. A match the window shows is taken before one it does not.
 */
export interface Find {
  css: string[];
  text?: string;
}

export type Action =
  /** press it, once it can be pressed; left alone when `unless` is already in the page */
  | { do: "click"; find: Find; says: string; unless?: Find }
  /** choose a value of a select */
  | { do: "select"; find: Find; value: string; says: string }
  /** wait until it is in the page */
  | { do: "wait"; find: Find; says: string; seconds: number }
  /** hold a moment, so a change can be seen before it is undone */
  | { do: "pause"; ms: number };

export interface TourPart {
  id: string;
  title: string;
  /** paragraphs */
  body: string[];
  /** what the button presses, said plainly before it is pressed */
  tryThis: string;
  lookFor: string;
  actions: Action[];
  /** What to bring into view and outline when the part is done. */
  point: Find;
}

export interface TourTab {
  id: "detection" | "aps" | "vgic";
  label: string;
  /** The page the tab runs on. Null: the analysis has no page yet, and the tab says so. */
  page: TourPage | null;
  /** What opening the tab presses, in order, to arrive on results. */
  setup: Action[];
  /** In the page once the setup has been done. */
  ready: Find | null;
  /** What the setup pressed, said on the card when a person arrives: nothing is chosen without being named (ADR 973e). */
  arrived: string;
  parts: TourPart[];
}

const STAGE = (n: 1 | 2 | 3): Find => ({
  css: [`.topbar button[data-stage="${(["cells", "detect", "join"] as const)[n - 1]}"]`, ".topbar button"],
  text: `^${n} `,
});
const SWITCH_OFF: Find = { css: ['button[data-simulated="off"]'] };
const SWITCH_ON: Find = { css: ['button[data-simulated="on"]'] };
const DETECT_ALL: Find = { css: ["button"], text: "^Detect every series" };
const DETECTED: Find = { css: ["p.sub"], text: "^(\\d+) of \\1 series detected" };
const FIRST_EVENT: Find = { css: [".grid-hits button"] };

/** The preset the tour chooses on the APs page, named on the card. */
export const TOUR_AP_PRESET = "Lab, other cells (2 V/s)";
const OTHER_CELL: Find = { css: [".rec:not(.cur) button"] };
const RECORD_TAB: Find = { css: ['button[role="tab"]'], text: "^Record:" };
const INSPECT_TAB: Find = { css: ['button[role="tab"]'], text: "^Inspect APs" };

export const TOUR_TABS: TourTab[] = [
  {
    id: "detection",
    label: "Detection",
    page: "/",
    setup: [
      { do: "click", find: STAGE(1), says: "page 1", unless: DETECT_ALL },
      { do: "click", find: SWITCH_OFF, says: "Use simulated data", unless: SWITCH_ON },
      { do: "wait", find: { css: ["button.go"] }, says: "the simulated recording", seconds: 60 },
      { do: "click", find: { css: ['input[type="radio"][name^="zero-"]'] }, says: "t = 0: the first series", unless: DETECT_ALL },
      { do: "click", find: { css: ["button.go"] }, says: "Go to detection", unless: DETECT_ALL },
      { do: "click", find: DETECT_ALL, says: "Detect every series", unless: DETECTED },
      { do: "wait", find: DETECTED, says: "detection of both series", seconds: 600 },
      { do: "click", find: STAGE(2), says: "page 2" },
    ],
    ready: DETECTED,
    arrived:
      "To get here the tour pressed “Use simulated data”, chose the first series as t = 0, pressed “Go to detection”, and pressed “Detect every series” with the settings shown at the left (preset lp3). With your own recording, each of those is yours to choose.",
    parts: [
      {
        id: "review",
        title: "Every detected event, 25 at a time",
        body: [
          "This is cerebro itself, on a simulated loose-patch recording: noise with action currents put in at known times. Each box is one detected event, cut out around its peak.",
          "A few of the boxes are not action currents. The recording has artifacts in it, as real ones do. Most are glitches, a single sample far from the baseline: the needles on the trace above, narrower than any event. A few are slower: a bump, a step in the baseline, ringing. Detection finds most of them, and turning them down is the reviewer's work. They are the dots away from the cloud in “Amplitude against width”, at the right.",
          "In series 2 the events get smaller, wider and further apart as the series goes on, as a cell's do when a recording runs down, and the last of them fall under the peak threshold.",
          "A click turns an event down, another click restores it. Arrow keys move through the grid, and a whole page can be accepted or rejected at once.",
        ],
        tryThis: "Clicks the first event in the grid to turn it down, then clicks it again to restore it.",
        lookFor: "The event crossed out, then back. Now try it yourself: click any event, or press the arrow keys.",
        actions: [
          { do: "click", find: STAGE(2), says: "page 2" },
          { do: "click", find: FIRST_EVENT, says: "the first event: turned down" },
          { do: "pause", ms: 1400 },
          { do: "click", find: FIRST_EVENT, says: "the first event: restored" },
        ],
        point: { css: [".grid-wrap"] },
      },
      {
        id: "join",
        title: "Join the series and save",
        body: [
          "A cell recorded as several series becomes one list of event times, counted from t = 0. The time with no recording between series is kept as a gap, so a quiet cell is never confused with one that was not being recorded.",
          "Saving writes one small file per cell into a folder you choose, with the times, the settings and the review. A file is never replaced. If the cell was imaged as well, its calcium can be shown here on the same time axis.",
        ],
        tryThis: "Presses page 3, “Join and save”. It saves nothing: saving needs a folder of yours.",
        lookFor: "Every event of both series on one time axis, the 12 seconds between the series shaded, and the events per bin below.",
        actions: [
          { do: "click", find: STAGE(3), says: "Join and save" },
          { do: "wait", find: { css: ['input[aria-label^="Join series"]'] }, says: "the joined series", seconds: 60 },
        ],
        point: { css: ["strong"], text: "^Events against time" },
      },
      {
        id: "recording",
        title: "Where your own recording goes in",
        body: [
          "Page 1 is where a recording is opened: a PatchMaster .dat file, or a whole folder of them. It is read on your computer and nothing is uploaded.",
          "Each series is a row on a time axis. Which series is t = 0, and which series belong to the cell, are your choices here.",
        ],
        tryThis: "Presses page 1, “Recordings”.",
        lookFor: "The simulated file with its two series and the gap between them, “Choose files…” for a recording of your own, and the “Simulated data” switch that puts this one away.",
        actions: [{ do: "click", find: STAGE(1), says: "Recordings" }],
        point: { css: ['button[data-simulated="on"]'] },
      },
    ],
  },
  {
    id: "aps",
    label: "APs",
    page: "/cc.html",
    setup: [
      { do: "click", find: SWITCH_OFF, says: "Use simulated data", unless: SWITCH_ON },
      { do: "wait", find: { css: ['canvas[aria-label="membrane potential"]'] }, says: "the two model neurons", seconds: 120 },
      { do: "select", find: { css: ['select[aria-label="Settings preset"]'] }, value: TOUR_AP_PRESET, says: `preset: ${TOUR_AP_PRESET}` },
      { do: "click", find: { css: ["button"], text: "^Analyse all records" }, says: "Analyse all records" },
      { do: "wait", find: { css: [".ccres table"] }, says: "the analysis", seconds: 120 },
    ],
    ready: { css: [".ccres table"] },
    arrived: `To get here the tour pressed “Use simulated data”, chose the settings preset “${TOUR_AP_PRESET}”, and pressed “Analyse all records”. With your own recordings, each of those is yours to choose.`,
    parts: [
      {
        id: "aps",
        title: "Action potential properties, one row per cell",
        body: [
          "Two model neurons under current steps: a regular-spiking pyramidal cell and a fast-spiking interneuron (Pospischil et al. 2008). Each cell gets its rheobase sweep, the first action potential on it, and its passive properties.",
          "cerebro reads PatchMaster .dat, NWB, and its own exports. The threshold is found by five methods at once, each named in the table.",
        ],
        tryThis: "Presses the other cell in the list of records, then the tab “Record”.",
        lookFor: "The other neuron's sweeps, with the threshold of its first action potential marked, and its row in the tables below.",
        actions: [
          { do: "click", find: OTHER_CELL, says: "the other cell" },
          { do: "click", find: RECORD_TAB, says: "Record" },
        ],
        point: { css: ['canvas[aria-label="membrane potential"]'] },
      },
      {
        id: "inspect",
        title: "One action potential at a time",
        body: [
          "Where an action potential starts depends on the method that is asked. The inspector shows one action potential, its phase plot, and where each of the five methods puts the threshold.",
          "Every setting is live: change one and the dots move. A threshold can be copied into a list with everything that produced it.",
        ],
        tryThis: "Presses the tab “Inspect APs, one at a time”.",
        lookFor: "One action potential drawn large, a colored dot for each method's threshold, and the spread between them. Arrow keys step through every action potential of every sweep.",
        actions: [{ do: "click", find: INSPECT_TAB, says: "Inspect APs" }],
        point: { css: ['button[role="tab"][aria-selected="true"]'], text: "^Inspect APs" },
      },
    ],
  },
  {
    id: "vgic",
    label: "VGIC",
    page: null,
    setup: [],
    ready: null,
    arrived: "",
    parts: [],
  },
];

/** What the VGIC tab says: the analysis is ported and checked, and has no page to show yet. */
export const TOUR_VGIC =
  "Voltage-gated ion channels: activation, steady-state inactivation, and onset of and recovery from inactivation, from voltage-clamp recordings. The analysis is ported from the lab's Igor code and checked against Igor's own output (Methods & validation, “Voltage-clamp kinetics”). It has no page yet, so there is nothing to try here.";

/** After the last part of the last tab with a page: what to do next with data of one's own. */
export const TOUR_CLOSING =
  "That is the tour. Turn “Simulated data” off and open a folder of your own recordings: they are read on your computer and nothing is uploaded. Methods & validation says how far each analysis agrees with Igor's own output.";

/** The page a path is, for the tour: null on a page the tour does not run on. */
export function tourPage(pathname: string): TourPage | null {
  if (pathname === "/" || pathname === "/index.html") return "/";
  if (pathname === "/cc.html" || pathname === "/cc") return "/cc.html";
  return null;
}

/** The tab that runs on a page. */
export function tabOf(page: TourPage): number {
  return TOUR_TABS.findIndex((t) => t.page === page);
}

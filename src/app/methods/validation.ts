// What the Methods & validation page says (ADR 37ed, part 2): each part of the analysis the pages run, what it is,
// and how far it is checked. Drawn from docs/parity.md, which holds the evidence; each entry names the heading it
// comes from, and validation.test.ts fails when that heading is gone, so the page cannot drift from the record unseen.
// Written for a person outside the lab: no recording of the lab's is named here (the public build is checked for that).

export type Standing =
  | "exact" // the same numbers as Igor, bit for bit or to the last stored digit
  | "matches Igor" // the same results, within stated tolerances, on Igor's own output
  | "partly checked" // some of it checked against Igor, the rest not
  | "checked, not against Igor" // checked against the recordings themselves or another tool
  | "not Igor's" // new in cerebro: nothing of Igor's to compare with
  | "not checked"; // no oracle exists yet

export interface Check {
  /** Which page runs it. */
  area: "events" | "aps" | "both";
  what: string;
  standing: Standing;
  /** What was compared, with what, and how closely. */
  evidence: string;
  /** The "## " heading of docs/parity.md this comes from. */
  parity: string;
}

export const CHECKS: Check[] = [
  {
    area: "both", what: "Reading PatchMaster recordings (.dat)", standing: "exact",
    evidence: "Every sample of a 9-series recording, 51 million samples, equals the value Igor reads (float32); series labels and time stamps agree.",
    parity: "PatchMaster reader: exact",
  },
  {
    area: "both", what: "The stimulus of each sweep, from the recording's stimulus tree", standing: "checked, not against Igor",
    evidence: "Built by PatchMaster's own rules and checked against what the amplifier recorded: on 133 recordings every series names its stimulus and every trace is the template's length; where a current or voltage monitor was recorded (thousands of sweeps) it follows the built command to within 1.5 pA + 1% or 1.5 mV, except where the amplifier reached its limit. Igor's readers build some steps differently and are not the reference. Segment types no recording on hand uses are refused, with the reason given.",
    parity: "PatchMaster stimulus tree: checked against the recordings, not against Igor",
  },
  {
    area: "both", what: "Igor's operations: smoothing, differentiation, level crossings", standing: "matches Igor",
    evidence: "On Igor's own waves, 6 million points: the smoothed derivative within 2.1e-13 A/s (the threshold is 2e-8), the same crossings at times within 1.4e-8 s.",
    parity: "Igor operations",
  },
  {
    area: "events", what: "Event detection, inward events (loose patch at 20 kHz)", standing: "matches Igor",
    evidence: "A lab recording of 5 series, 57 million samples: all 4,987 events Igor kept are found; peak times, baselines and windows identical; amplitudes, areas and derivative peaks within 1e-5 relative; rise and decay times within 1e-9 s; average-list codes identical. 171 more events are found (3.3%) that Igor's list does not hold: an experiment keeps no record of events deleted in review, and these look like what a reviewer deletes.",
    parity: "The current detector, end to end, at 20 kHz: validated",
  },
  {
    area: "events", what: "Event detection on PSCs, events added by hand, the average event", standing: "matches Igor",
    evidence: "Five voltage-clamp series of PSCs at 20 kHz with a non-zero area threshold: Igor's 224 events found and measured alike; nine events added by hand in Igor are given back by a click, all 21 measurements agreeing; Igor's average event agrees.",
    parity: "The current detector on PSCs, events added by hand and the average event: validated",
  },
  {
    area: "events", what: "Event detection, outward events", standing: "partly checked",
    evidence: "Against Igor's 2017 detector on four series of outward GABA-A PSCs: all 806 events found, peaks and amplitudes identical but for exact ties between two samples. Today's Igor code has not been run on outward events; it takes the sign in the same places.",
    parity: "The detector on outward events: validated against the 2017 code",
  },
  {
    area: "events", what: "Turning events down in review, the fixed y scale, adding an event on a stretch of trace", standing: "not Igor's",
    evidence: "Turning an event down leaves the list Igor's delete would, but keeps the event so it can be restored. An event added on a stretch of trace is measured as on the whole series (checked on a synthetic trace).",
    parity: "Review: turning events down, the fixed y scale, adding on a stretch of trace: not Igor's",
  },
  {
    area: "events", what: "Following the trough past the peak search window (preset lp4)", standing: "not Igor's",
    evidence: "A measurement only: the events and every decision are Igor's; an event whose trace is still falling at the window's end has its peak taken where it stops falling.",
    parity: "Following the trough past the peak search window (lp4): not Igor's",
  },
  {
    area: "events", what: "Joining a cell's series into one list of event times (smart concatenate)", standing: "exact",
    evidence: "57 cases from the lab's Igor experiments, 79 series and 15,133 events: every event time identical to Igor's; durations and gaps equal to the 5 significant digits Igor stores. Which series Igor joined is not stored, so it is inferred, not checked.",
    parity: "Smart concatenate: exact",
  },
  {
    area: "events", what: "The viewer's average event, aligned on the peak or the 50% rise", standing: "not Igor's",
    evidence: "Aligned on the maximum rise it is Igor's average; the other two alignments are the viewer's own.",
    parity: "The average event: Igor's validated; the viewer's, Igor's when aligned on the max rise",
  },
  {
    area: "aps", what: "AP threshold and properties, 2nd-derivative method", standing: "matches Igor",
    evidence: "368 first APs from the lab's Igor tables (25 cells): threshold, amplitude and AHP within 1e-6 mV, threshold time within 2e-7 ms, half-width within 1e-8 ms, peak and AHP times identical, max dV/dt within one float32 step. Igor's tables hold first APs only, so later APs in a sweep go through the same code but are not checked against Igor.",
    parity: "Current clamp: AP properties validated for the 2nd-derivative method and the 1st on unsmoothed dV/dt; QC not validated",
  },
  {
    area: "aps", what: "AP threshold, 1st-derivative method", standing: "partly checked",
    evidence: "With dV/dt unsmoothed, as the older Igor macro ran it: 261 APs in 21 experiments agree. The current macro smooths dV/dt; no Igor run of it was found, so its smoothing is checked on its own and the method is not checked whole.",
    parity: "Current clamp: AP properties validated for the 2nd-derivative method and the 1st on unsmoothed dV/dt; QC not validated",
  },
  {
    area: "aps", what: "AP threshold: fraction of peak, 2nd- and 3rd-derivative peak methods", standing: "not Igor's",
    evidence: "Offered beside Igor's methods; there is nothing of Igor's to compare them with.",
    parity: "Current clamp: AP properties validated for the 2nd-derivative method and the 1st on unsmoothed dV/dt; QC not validated",
  },
  {
    area: "aps", what: "AP threshold, IPFX method", standing: "checked, not against Igor",
    evidence: "Against the Allen Institute's IPFX 2.1.2 itself, on model cells under 7 settings: every threshold, peak and upstroke index the same.",
    parity: "IPFX's threshold: the port matches IPFX 2.1.2 exactly",
  },
  {
    area: "aps", what: "Passive QC: input resistance, time constant, capacitance, sag", standing: "not checked",
    evidence: "No Igor output for these measures was found. They are checked only on synthetic sweeps with known answers (R, τ and C to within 0.1%).",
    parity: "Current clamp: AP properties validated for the 2nd-derivative method and the 1st on unsmoothed dV/dt; QC not validated",
  },
];

/** The rules every result follows, whatever the analysis. */
export const PRINCIPLES: string[] = [
  "Igor's code is the specification, and Igor's own output is the test. A part is called validated only when a test compares it with Igor's results; the table says which parts are and which are not.",
  "The Igor code ported is named by its commit, because detection changed in December 2023 and experiments analysed before then were made by different code.",
  "Igor's precision is kept: PatchMaster sweeps are float32 in Igor, and every stored intermediate is rounded to float32 as Igor rounds it.",
  "No silent settings. Nothing is detected until you press detect, with the settings shown; every saved file carries its settings and the version of cerebro that wrote it.",
  "Recordings are read in this browser, on this computer. Nothing is uploaded, and no recording is ever written to.",
];

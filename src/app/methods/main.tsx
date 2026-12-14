// Methods & validation (ADR 37ed, part 2): what each analysis is and how far it is checked against Igor, for a person
// outside the lab. The words are in validation.ts; the evidence is docs/parity.md.

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { SiteBar } from "../SiteBar.tsx";
import { CHECKS, PRINCIPLES, type Check, type Standing } from "./validation.ts";
import "../styles.css";

const STANDING_CLASS: Record<Standing, string> = {
  exact: "ok", "matches Igor": "ok", "partly checked": "flag", "checked, not against Igor": "teal", "not Igor's": "sub", "not checked": "bad",
};
const AREA_WORDS: Record<Check["area"], string> = { events: "Events", aps: "APs", both: "Both" };

function Methods() {
  const group = (area: Check["area"]) => CHECKS.filter((c) => c.area === area);
  return (
    <main className="page">
      <SiteBar area="methods" />
      <div className="methods">
        <h1>Methods and validation</h1>
        <p>
          cerebro is the lab's Igor Pro electrophysiology analysis, ported to run in the browser. It has two parts:
          <strong> Events</strong>, which detects and reviews events (loose-patch action currents, PSCs) in PatchMaster
          recordings and joins a cell's series into one list of event times, and <strong>APs</strong>, which measures action
          potentials and passive properties in current-clamp recordings. Below is what each part does and how far it is checked.
        </p>
        <h2>How results are kept honest</h2>
        <ul>{PRINCIPLES.map((p) => <li key={p}>{p}</li>)}</ul>
        <h2>What is checked, and against what</h2>
        <p className="sub">
          <span className="ok">exact</span> and <span className="ok">matches Igor</span>: compared with Igor's own output by a test.{" "}
          <span className="flag">partly checked</span>: some of it. <span className="teal">checked, not against Igor</span>: against the
          recordings themselves or another tool. <span className="sub">not Igor's</span>: new in cerebro, nothing to compare
          with. <span className="bad">not checked</span>: no reference exists yet. The full record, with every test and
          tolerance, is <code>docs/parity.md</code> in cerebro's source.
        </p>
        {(["both", "events", "aps"] as const).map((area) => (
          <section key={area}>
            <h3>{area === "both" ? "Reading recordings (both parts)" : area === "events" ? "Events (loose patch)" : "APs (current clamp)"}</h3>
            <table className="checks">
              <thead><tr><th>What</th><th>Standing</th><th>Evidence</th></tr></thead>
              <tbody>
                {group(area).map((c) => (
                  <tr key={c.what} data-standing={c.standing} data-area={AREA_WORDS[c.area]}>
                    <td>{c.what}</td>
                    <td className={STANDING_CLASS[c.standing]}>{c.standing}</td>
                    <td>{c.evidence}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        ))}
      </div>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Methods />
  </StrictMode>,
);

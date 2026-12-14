// One results table (QC or AP) with a column picker and its own exports. Columns are chips in their groups; the
// quick sets are Concise (the default), All and None; the record column always stays. The choice is kept in the
// browser. Every export carries the provenance lines, whatever columns are shown.

import { useMemo, useState } from "react";
import { conciseIds, grid, toHtml, type Column, type TableKind } from "../../core/apQcTable.ts";
import type { CellResult } from "../../core/apQc.ts";
import { ROWS_FIT, copyTable, saveCsv, saveDocx, transpose } from "./exports.ts";

const KEY = (k: TableKind) => `cerebro.cc.columns.${k}`;

function loadIds(k: TableKind): string[] | null {
  try {
    const v = localStorage.getItem(KEY(k));
    return v ? (JSON.parse(v) as string[]) : null;
  } catch {
    return null;
  }
}

export function ResultsTable(p: {
  kind: TableKind;
  title: string;
  rows: CellResult[];
  cols: Column[];
  notes: string[];
  selected: string;
  onPick: (record: string) => void;
  stale: boolean;
}) {
  const [ids, setIdsState] = useState<string[] | null>(() => loadIds(p.kind));
  const [msg, setMsg] = useState("");
  const setIds = (next: string[]) => {
    setIdsState(next);
    try {
      localStorage.setItem(KEY(p.kind), JSON.stringify(next));
    } catch {
      // kept for this visit
    }
  };
  const on = new Set(ids ?? conciseIds(p.cols));
  const shown = p.cols.filter((c) => c.locked || on.has(c.id));
  const g = useMemo(() => grid(p.rows, shown), [p.rows, shown.map((c) => c.id).join()]);
  const groups = [...new Set(p.cols.map((c) => c.group))];
  const date = new Date().toISOString().slice(0, 10);
  const file = `cerebro-cc-${p.kind}-${date}`;
  const caption = `${p.title} (cerebro current clamp)`;
  const printTable = g[0].length > ROWS_FIT ? transpose(g) : g;

  const toggle = (id: string) => {
    const next = new Set(on);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setIds(p.cols.filter((c) => next.has(c.id)).map((c) => c.id));
  };

  return (
    <div className="card" data-table={p.kind}>
      <h3>
        {p.title} <span className="sub">{p.rows.length} records · {shown.length} of {p.cols.length} columns{p.stale ? " · settings changed since these were made" : ""}</span>
      </h3>
      <details className="colpick">
        <summary>Columns</summary>
        <div className="tools">
          <button onClick={() => setIds(conciseIds(p.cols))}>Concise</button>
          <button onClick={() => setIds(p.cols.map((c) => c.id))}>All</button>
          <button onClick={() => setIds(p.cols.filter((c) => c.locked).map((c) => c.id))}>None</button>
        </div>
        {groups.map((gname) => (
          <div key={gname} className="colgroup">
            <span className="sub">{gname}</span>
            {p.cols.filter((c) => c.group === gname).map((c) => (
              <button key={c.id} className={`chip${on.has(c.id) || c.locked ? " on" : ""}`} disabled={c.locked} aria-pressed={on.has(c.id) || !!c.locked} title={c.head} onClick={() => toggle(c.id)}>
                {c.head.replace(/ \([^)]*\)$/, "")}
              </button>
            ))}
          </div>
        ))}
      </details>
      <div className="tools">
        <button onClick={async () => setMsg(await copyTable(g, caption, p.notes))}>Copy</button>
        <button onClick={() => saveCsv(g, `${file}.csv`, p.notes)}>CSV</button>
        <button onClick={() => void saveDocx(g, `${file}.docx`, caption, p.notes)}>Word</button>
        <button
          onClick={() => {
            document.body.dataset.print = p.kind;
            const done = () => {
              delete document.body.dataset.print;
              window.removeEventListener("afterprint", done);
            };
            window.addEventListener("afterprint", done);
            window.print();
          }}
        >
          PDF (landscape)
        </button>
        <span className="sub">{msg}</span>
      </div>
      <div className="ccres">
        <table>
          <thead>
            <tr>{g[0].map((h, j) => <th key={j}>{h}</th>)}</tr>
          </thead>
          <tbody>
            {g.slice(1).map((row, i) => (
              <tr key={row[0]} className={p.rows[i].record === p.selected ? "sel" : ""} onClick={() => p.onPick(p.rows[i].record)}>
                {row.map((x, j) => <td key={j}>{x}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="print-area" data-print-kind={p.kind} dangerouslySetInnerHTML={{ __html: toHtml(printTable, caption, p.notes) }} />
    </div>
  );
}

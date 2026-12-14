// Getting the results table out of the page: the clipboard (text and HTML, so it pastes as a table into a
// spreadsheet or Word), CSV, a Word file, and PDF through the browser's print dialog.
//
// CSV and the clipboard keep one row per record, for analysis. Word and PDF do too while the columns fit a landscape
// page (ROWS_FIT), and turn the table on its side, one column per record, beyond that. Every export carries the
// provenance lines: below a copied table, as # lines in a CSV, as paragraphs in Word and PDF.

import { AlignmentType, Document, HeadingLevel, Packer, PageOrientation, Paragraph, Table, TableCell, TableRow, TextRun, WidthType } from "docx";
import { toCsv, toHtml, toTsv } from "../../core/apQcTable.ts";

/** Records as rows while the table fits a landscape page; turned on its side, one column per record, beyond this. */
export const ROWS_FIT = 12;

export function transpose(g: string[][]): string[][] {
  return g[0].map((_, j) => g.map((row) => row[j]));
}

export async function copyTable(g: string[][], caption: string, notes: string[]): Promise<string> {
  // the provenance goes below the table, after an empty row, so it travels with a paste
  const tsv = toTsv(g) + "\n" + notes.join("\n") + "\n";
  try {
    await navigator.clipboard.write([
      new ClipboardItem({
        "text/plain": new Blob([tsv], { type: "text/plain" }),
        "text/html": new Blob([toHtml(g, caption, notes)], { type: "text/html" }),
      }),
    ]);
    return "Copied: paste into a spreadsheet, Word or Igor.";
  } catch {
    try {
      await navigator.clipboard.writeText(tsv);
      return "Copied as text.";
    } catch (e) {
      return `The browser would not copy: ${String(e)}`;
    }
  }
}

function save(name: string, blob: Blob) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

export function saveCsv(g: string[][], name: string, notes: string[]) {
  save(name, new Blob([toCsv(g, notes)], { type: "text/csv;charset=utf-8" }));
}

export async function saveDocx(g: string[][], name: string, title: string, lines: string[]) {
  const t = g[0].length > ROWS_FIT ? transpose(g) : g;
  const cell = (text: string, bold = false) =>
    new TableCell({ children: [new Paragraph({ children: [new TextRun({ text, bold, size: 14, font: "Arial" })] })] });
  const table = new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows: t.map((row, i) => new TableRow({ tableHeader: i === 0, children: row.map((x, j) => cell(x, i === 0 || j === 0)) })),
  });
  const doc = new Document({
    sections: [
      {
        properties: { page: { size: { orientation: PageOrientation.LANDSCAPE }, margin: { top: 500, bottom: 500, left: 500, right: 500 } } },
        children: [
          new Paragraph({ heading: HeadingLevel.HEADING_2, children: [new TextRun(title)] }),
          ...lines.map((l) => new Paragraph({ alignment: AlignmentType.LEFT, children: [new TextRun({ text: l, size: 16 })] })),
          table,
        ],
      },
    ],
  });
  save(name, await Packer.toBlob(doc));
}

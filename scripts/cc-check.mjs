// Drives the current-clamp page (cc.html) in Chrome and saves pictures and the exported files.
//
//   node scripts/cc-check.mjs SYNTHETIC_DIR OUTDIR [NWB_DIR]
//
// SYNTHETIC_DIR: from `node scripts/synthetic-cc.ts`, model cells whose answers are known. The check imports them,
// chooses how to read the mislabelled one, picks a preset and analyses, then:
// - checks Igor's marquee zoom, and that a pinch over a trace does not zoom the page;
// - copies the table and saves CSV, Word and PDF;
// - prints the table's QC and rheobase columns beside the models' values.
// NWB_DIR, if given, is imported and looked at only. Nothing in it is analysed.
// Needs `npm run build` and `npx vite preview --port PORT`; CEREBRO_URL gives the address (default
// http://localhost:4173/).

import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { launchBrowser } from "./launch-browser.mjs";

const [synth, out, nwbDir] = process.argv.slice(2);
if (!synth || !out) {
  console.error("usage: node scripts/cc-check.mjs SYNTHETIC_DIR OUTDIR [NWB_DIR]");
  process.exit(2);
}
mkdirSync(out, { recursive: true });
const url = (process.env.CEREBRO_URL ?? "http://localhost:4173/") + "cc.html";
const browser = await launchBrowser();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
await ctx.grantPermissions(["clipboard-read", "clipboard-write"], { origin: new URL(url).origin });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
const shot = (name) => page.screenshot({ path: `${out}/${name}.png` });
const fail = (why) => { console.error(`FAIL: ${why}`); process.exitCode = 1; };

await page.goto(url);
const files = readdirSync(synth).filter((n) => /\.cc\.(json|f32)$/.test(n)).map((n) => join(synth, n));
await page.setInputFiles('input[aria-label="Choose files"]', files);
// the record view's own trace, visible: not any canvas (the AP inspector's, in a view not shown, once matched first)
await page.locator('canvas[aria-label="membrane potential"]').waitFor({ state: "visible", timeout: 60000 });
await shot("1-opened");
// flags raised on opening, before any settings: the self-contradicting file and the one whose comment disagrees
const redOnOpen = await page.locator(".rec button.bad").allTextContents();
console.log(`red on opening: ${redOnOpen.join(", ") || "none"}`);
for (const r of ["model-mislabelled", "model-gain-x2"]) if (!redOnOpen.includes(r)) fail(`${r} is not red on opening`);
for (const r of ["model-balanced"]) if (redOnOpen.includes(r)) fail(`${r} is red on opening`);
await page.getByRole("button", { name: "Read their stored numbers as mV and pA" }).click();
await page.selectOption('select[aria-label="Settings preset"]', "Lab, other cells (2 V/s)");
await page.getByRole("button", { name: "Analyse all records" }).click();
await page.waitForSelector(".ccres table");
await shot("2-analysed");

// the two tables against the models (the concise columns, then all of them)
const read = (kind) => page.$$eval(`[data-table="${kind}"] .ccres table tr`, (trs) => trs.map((tr) => [...tr.children].map((c) => c.textContent)));
const qcCard = page.locator('[data-table="qc"]');
const apCard = page.locator('[data-table="ap"]');
const concise = { qc: (await read("qc"))[0], ap: (await read("ap"))[0] };
console.log(`concise QC columns: ${concise.qc.join(" | ")}`);
console.log(`concise AP columns: ${concise.ap.join(" | ")}`);
for (const card of [qcCard, apCard]) {
  await card.locator("summary", { hasText: "Columns" }).click();
  await card.getByRole("button", { name: "All", exact: true }).click();
}
const qt = await read("qc");
const flaggedGain = qt.slice(1).find((r) => r[0] === "model-gain-x2");
if (flaggedGain && !/voltage gain/.test(flaggedGain.join(" "))) fail("the ×2 gain model is not flagged");
const at = await read("ap");
if (qt[0].length <= concise.qc.length || at[0].length <= concise.ap.length) fail("All did not add columns");
const col = (t, h) => t[0].findIndex((x) => x.startsWith(h));
for (let i = 1; i < qt.length; i++) {
  const q = (h) => qt[i][col(qt, h)];
  const a = (h) => at[i][col(at, h)];
  console.log(`${q("Record")}: rheobase ${a("Rheobase (pA)")} pA, holding ${q("Holding")} pA, Rin ${q("Input resistance")} MΩ, tau ${q("Tau, charging")} ms (R² ${q("Tau fit R², charging")}), recovery ${q("Tau, recovery")} ms (R² ${q("Tau fit R², recovery")}), C ${q("Capacitance")} pF, bridge ${q("Unbalanced bridge at step onset")}/${q("Unbalanced bridge at step end")} MΩ ${q("Bridge")}, d1 ${a("Threshold: 1st")} mV, d2 ${a("Threshold: 2nd")} mV, reading ${q("Reading")}, checks: ${q("Checks")}`);
}
await qcCard.getByRole("button", { name: "Concise" }).click();
await apCard.getByRole("button", { name: "Concise" }).click();
await shot("2b-tables-concise");

// the AP up close, then Igor's marquee: drag a box, choose Horiz expand
await page.getByRole("button", { name: "Zoom to AP" }).click();
if (!(await page.locator('canvas[aria-label="phase plot"]').count())) fail("the rheobase sweep has no phase plot");
await shot("3-ap");
await page.locator('canvas[aria-label="phase plot"]').scrollIntoViewIfNeeded();
await shot("3b-phase-plot");
await page.evaluate(() => window.scrollTo(0, 0));
const c = page.locator('canvas[aria-label="membrane potential"]');
const b = await c.boundingBox();
await page.mouse.move(b.x + b.width * 0.35, b.y + 40);
await page.mouse.down();
await page.mouse.move(b.x + b.width * 0.6, b.y + 200, { steps: 5 });
await page.mouse.up();
await page.getByRole("menuitem", { name: "Horiz expand" }).waitFor();
await shot("4-marquee-menu");
await page.getByRole("menuitem", { name: "Horiz expand" }).click();
await shot("5-horiz-expanded");

// a pinch (ctrl + wheel) over the trace must be taken by the trace, not the page
const prevented = await c.evaluate((el) => {
  const r = el.getBoundingClientRect();
  const e = new WheelEvent("wheel", { deltaY: -40, ctrlKey: true, clientX: r.left + r.width / 2, clientY: r.top + 50, bubbles: true, cancelable: true });
  return !el.dispatchEvent(e);
});
if (!prevented) fail("a pinch over the trace was not stopped from zooming the page");
else console.log("pinch over the trace: taken by the trace, page not zoomed");

await c.dblclick();
await page.getByRole("button", { name: "QC fit" }).click();
if (!(await page.locator('canvas[aria-label="fit residuals"]').count())) fail("the QC fit view has no residuals panel");
if (!(await page.locator('canvas[aria-label="charging and recovery"]').count())) fail("the QC fit view does not superimpose charging and recovery");
await shot("6-qc-fit");
await page.locator('canvas[aria-label="charging and recovery"]').scrollIntoViewIfNeeded();
await shot("6b-charging-recovery");
await page.evaluate(() => window.scrollTo(0, 0));

// the second record, with its bridge error
await page.locator(".rec button", { hasText: "model-bridge-10MOhm" }).click();
await page.getByRole("button", { name: "QC fit" }).click();
await shot("7-bridge-qc-fit");

// the summary: every record's QC sweep and first AP superimposed
await page.getByRole("tab", { name: /^Summary/ }).click();
for (const l of ["QC sweeps, all records", "first APs, all records", "phase plots, all records"]) {
  if (!(await page.locator(`canvas[aria-label="${l}"]`).count())) fail(`the summary has no "${l}"`);
}
await shot("7b-summary");
await page.locator('canvas[aria-label="phase plots, all records"]').scrollIntoViewIfNeeded();
await shot("7c-summary-phase");
await page.getByRole("tab", { name: /^Record/ }).click();
await page.evaluate(() => window.scrollTo(0, 0));

// the steps fold
await page.getByRole("button", { name: /Settings/ }).first().click();
await shot("7d-settings-folded");
await page.getByRole("button", { name: /Settings/ }).first().click();

// exports, from each table
for (const [kind, card] of [["qc", qcCard], ["ap", apCard]]) {
  await card.getByRole("button", { name: "Copy", exact: true }).click();
  await card.getByText(/^Copied/).waitFor();
  const clip = await page.evaluate(() => navigator.clipboard.readText());
  if (clip.split("\n")[0].split("\t")[0] !== "Record" || !/Against Igor: /.test(clip)) fail(`the ${kind} clipboard does not hold the table and its provenance`);
  else console.log(`${kind} clipboard: ${clip.trim().split("\n").length} lines, the table then its provenance`);
  for (const [name, ext] of [["CSV", "csv"], ["Word", "docx"]]) {
    const [dl] = await Promise.all([page.waitForEvent("download"), card.getByRole("button", { name, exact: true }).click()]);
    await dl.saveAs(join(out, `${kind}.${ext}`));
    console.log(`saved ${dl.suggestedFilename()}`);
  }
  await page.evaluate((k) => (document.body.dataset.print = k), kind);
  await page.emulateMedia({ media: "print" });
  writeFileSync(join(out, `${kind}.pdf`), await page.pdf({ landscape: true, printBackground: true }));
  await page.emulateMedia({ media: "screen" });
  await page.evaluate(() => delete document.body.dataset.print);
  console.log(`saved ${kind}.pdf (the print view)`);
}
await page.getByRole("button", { name: "Light" }).click();
await shot("8-light");

if (nwbDir) {
  const nwb = readdirSync(nwbDir, { recursive: true }).filter((n) => String(n).endsWith(".nwb")).map((n) => join(nwbDir, String(n)));
  await page.reload();
  await page.setInputFiles('input[aria-label="Choose files"]', nwb);
  await page.waitForSelector(".rec button", { timeout: 60000 });
  const n = await page.locator(".rec button").count();
  console.log(`NWB: ${n} records imported (not analysed)`);
  await shot("9-nwb-imported");
}

await browser.close();
if (errors.length) fail("page errors:\n  " + errors.join("\n  "));
console.log(`pictures and files in ${out}`);

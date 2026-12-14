// Drive a recording that holds two cells through to saving, in Chrome, and list what the save wrote:
// the recording is split at a long gap on the Collector page, every series is detected, and both
// cells are saved into the data folder (the browser's private storage, as in library-check.mjs).
//
//   npx vite preview --port 4173      (in another terminal, after npm run build)
//   node scripts/two-cell-save-check.mjs RECORDING.dat OUTDIR SPLIT_AT_SERIES

import { mkdirSync } from "node:fs";
import { basename } from "node:path";
import { launchBrowser } from "./launch-browser.mjs";

const [dat, out, splitAt, peak] = process.argv.slice(2);
if (!dat || !out || !splitAt) {
  console.error("usage: node scripts/two-cell-save-check.mjs RECORDING.dat OUTDIR SPLIT_AT_SERIES");
  process.exit(2);
}
mkdirSync(out, { recursive: true });
const stem = basename(dat).replace(/\.dat$/i, "");
const browser = await launchBrowser();
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
const errors = [];
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
page.on("pageerror", (e) => errors.push("page error: " + e.message));
await page.addInitScript(() => {
  window.showDirectoryPicker = () => navigator.storage.getDirectory();
});
await page.goto(process.env.CEREBRO_URL ?? "http://localhost:4173/");
await page.evaluate(() => {
  const i = document.createElement("input");
  i.type = "file";
  i.id = "seed-dat";
  document.body.appendChild(i);
});
await page.setInputFiles("#seed-dat", dat);
await page.evaluate(async (cell) => {
  const root = await navigator.storage.getDirectory();
  for await (const name of root.keys()) await root.removeEntry(name, { recursive: true });
  const lp = await (await root.getDirectoryHandle("lp", { create: true })).getDirectoryHandle(cell.slice(0, 8), { create: true });
  const w = await (await lp.getFileHandle(`${cell}.dat`, { create: true })).createWritable();
  await w.write(document.querySelector("#seed-dat").files[0]);
  await w.close();
  indexedDB.deleteDatabase("cerebro");
}, stem);
await page.reload();
await page.getByRole("button", { name: "Choose the data folder…" }).click();
await page.locator(`button[aria-label="Open ${stem}"]`).click();
await page.waitForSelector("text=Go to detection", { timeout: 30000 });

// the long gap: a new cell there; any other long gap: the same cell
const rows = page.locator("section.card table tbody tr");
for (let i = 0; i < await rows.count(); i++) {
  const row = rows.nth(i);
  const n = (await row.locator("td").nth(1).textContent()).trim();
  const ask = row.getByRole("button", { name: n === splitAt ? "New cell" : "Same cell" });
  if (await ask.count()) await ask.click();
}
// t = 0 of each cell: its first series
for (const n of ["1", splitAt]) {
  const row = rows.filter({ has: page.locator(`input[aria-label="Use series ${n}"]`) });
  await row.locator('input[type="radio"]').first().check();
}
console.log("collector:", await page.locator(".card .ready, .card .todo li").allTextContents());
// a note on the second cell, to be found in its file and on the page when it is taken up again
const notes = page.locator('input[aria-label^="Note on"]');
console.log("note fields on the cells page:", await notes.count());
const NOTE = `check note on the cell from series ${splitAt}`;
await notes.nth(1).fill(NOTE);
await page.screenshot({ path: `${out}/1-collector.png` });
await page.getByRole("button", { name: /Go to detection/ }).click();
if (peak) {
  await page.waitForSelector('input[aria-label="Peak threshold"]', { timeout: 30000 });
  await page.fill('input[aria-label="Peak threshold"]', peak);
}
console.log("not-saved flag before detection:", await page.locator("[data-unsaved]").count());
const t0 = Date.now();
await page.getByRole("button", { name: "Detect every series" }).click();
for (;;) {
  await page.waitForTimeout(1000);
  const m = /(\d+) of (\d+) series detected/.exec(await page.evaluate(() => document.querySelector(".side")?.textContent ?? ""));
  if (m && m[1] === m[2] && !(await page.evaluate(() => document.body.innerText.includes("detecting…")))) break;
  if (Date.now() - t0 > 900000) throw new Error("detection did not finish in fifteen minutes");
}
console.log(`detected in ${Math.round((Date.now() - t0) / 1000)} s:`, await page.locator(".side table").first().locator("tbody tr").allTextContents());
console.log("not-saved flag after detection:", await page.locator("[data-unsaved]").count());
// leaving now must be asked about: the browser's own question on a refresh
let asked = null;
page.once("dialog", async (d) => { asked = d.type(); await d.dismiss(); });
await page.reload().catch(() => {});
await page.waitForTimeout(800);
console.log("a refresh with unsaved work was asked about:", asked, "| still on the detection page:", await page.locator(".grid-wrap, .side").count() > 0);
await page.getByRole("button", { name: "3 Join and save" }).click();
await page.waitForSelector("text=Events against time", { timeout: 120000 });
await page.waitForTimeout(1500);
console.log("to be saved:", await page.locator("li").filter({ hasText: /series \d/ }).allTextContents());
const save = page.getByRole("button", { name: /Save \d+ spike file/ });
console.log("save button:", await save.textContent(), "| enabled:", await save.isEnabled());
await page.screenshot({ path: `${out}/2-before-save.png`, fullPage: true });
await save.click();
await page.waitForTimeout(4000);
console.log("after save, the page says:", await page.evaluate(() => [...document.querySelectorAll("p, li")].map((e) => e.textContent).filter((t) => /Saved|saved|could not|Could not|problem|error/i.test(t)).map((t) => t.slice(0, 260))));
await page.screenshot({ path: `${out}/3-after-save.png`, fullPage: true });
const listing = await page.evaluate(async () => {
  const root = await navigator.storage.getDirectory();
  const found = [];
  const walk = async (dir, prefix) => {
    for await (const [name, h] of dir.entries()) {
      if (h.kind === "directory") await walk(h, `${prefix}${name}/`);
      else found.push(`${prefix}${name} (${(await h.getFile()).size} bytes)`);
    }
  };
  await walk(root, "");
  return found.sort();
});
console.log("the data folder now holds:", listing);
const savedNotes = await page.evaluate(async () => {
  const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle("spikes");
  const found = {};
  for await (const [name, h] of dir.entries()) found[name] = JSON.parse(await (await h.getFile()).text()).note ?? null;
  return found;
});
console.log("notes in the saved files:", savedNotes, "| the second cell's is the one typed:", Object.entries(savedNotes).some(([n, v]) => n.includes(`s${splitAt}.`) && v === NOTE));
console.log("not-saved flag after the save:", await page.locator("[data-unsaved]").count());
await page.getByRole("button", { name: /^1 (Cells|Recordings)$/ }).click();
await page.waitForTimeout(2500);
const list = page.getByRole("button", { name: /^Choose another (cell|recording)$/ });
if (await list.count()) await list.first().click();
await page.waitForTimeout(500);
console.log("cell list:", await page.locator(".library tbody tr").allTextContents());
// take the second cell up again from its file
const again = page.locator(`button[aria-label="Continue review of ${stem}s${splitAt}"]`);
console.log("continue review offered for the second cell:", await again.count());
if (await again.count()) {
  await again.click();
  await page.locator("[data-restored]").waitFor({ timeout: 600000 });
  console.log("taken up again:", await page.locator("[data-restored]").textContent());
  console.log("series:", await page.locator(".side table").first().locator("tbody tr").allTextContents(), "| cell on the bar:", await page.locator(".topbar .where").textContent());
  await page.getByRole("button", { name: /^1 (Cells|Recordings)$/ }).click();
  const back = await page.locator('input[aria-label^="Note on"]').first().inputValue();
  console.log("its note on the cells page:", back, "| as typed:", back === NOTE);
  await page.screenshot({ path: `${out}/4-second-cell-again.png` });
}
console.log("browser errors:", errors);
await browser.close();

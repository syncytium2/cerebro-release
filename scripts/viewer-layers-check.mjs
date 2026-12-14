// Drive what the viewer draws behind the series in view, in Chrome: every other detected series with a toggle each
// (its average worked out in the worker), and a ghost: a saved cell chosen from the folder, found again as saved.
// The cell is saved first and then chosen as its own ghost, so one recording is enough.
//
//   npx vite preview --port 4173      (in another terminal, after npm run build)
//   node scripts/viewer-layers-check.mjs RECORDING.dat OUTDIR SERIES

import { mkdirSync } from "node:fs";
import { basename } from "node:path";
import { launchBrowser } from "./launch-browser.mjs";

const [dat, out, series] = process.argv.slice(2);
if (!dat || !out || !series) {
  console.error("usage: node scripts/viewer-layers-check.mjs RECORDING.dat OUTDIR SERIES");
  process.exit(2);
}
mkdirSync(out, { recursive: true });
const browser = await launchBrowser();
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
const errors = [];
page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); if (process.env.DEBUG) console.log("console:", m.type(), m.text().slice(0, 300)); });
page.on("crash", () => console.log("CRASH; errors so far:", errors));
page.on("pageerror", (e) => errors.push("page error: " + e.message));
await page.addInitScript(() => {
  window.showDirectoryPicker = () => navigator.storage.getDirectory();
});
await page.goto(process.env.CEREBRO_URL ?? "http://localhost:4173/");
// the data folder in the browser's private storage, as in start-settings-check.mjs
const stem = basename(dat).replace(/\.dat$/i, "");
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
}, stem);
await page.reload();
await page.getByRole("button", { name: "Choose the data folder…" }).click();
await page.locator(`button[aria-label="Open ${stem}"]`).click();
await page.waitForSelector("text=Go to detection", { timeout: 60000 });
for (const b of await page.getByRole("button", { name: "Same cell" }).all()) await b.click();
await page.locator('input[type="radio"]').first().check();
await page.getByRole("button", { name: /Go to detection/ }).click();
await page.waitForSelector('input[aria-label="Peak threshold"]', { timeout: 60000 });
await page.getByRole("button", { name: "Detect every series" }).click();
const t0 = Date.now();
for (;;) {
  await page.waitForTimeout(1000);
  const m = /(\d+) of (\d+) series detected/.exec(await page.evaluate(() => document.querySelector(".side")?.textContent ?? ""));
  if (m && m[1] === m[2] && !(await page.evaluate(() => document.body.innerText.includes("detecting…")))) break;
  if (Date.now() - t0 > 600000) throw new Error("detection did not finish in ten minutes");
}
await page.locator(".side table").first().locator("tbody tr").filter({ hasText: `series ${series}` }).first().click();
await page.waitForSelector('canvas[aria-label="Average event"]', { timeout: 60000 });
if (!(await page.getByRole("button", { name: /Viewer/ }).getAttribute("class"))?.includes("on")) await page.getByRole("button", { name: /Viewer/ }).click().catch(() => {});
await page.waitForTimeout(800);

const fail = [];
const check = (ok, what) => (ok ? console.log("ok  ", what) : (fail.push(what), console.log("FAIL", what)));
const toggles = page.locator('.viewer-layers input[type="checkbox"]');
const labels = async () => (await page.locator(".viewer-layers").first().textContent()).replace(/\s+/g, " ").trim();
await page.waitForFunction(() => !document.querySelector(".viewer-layers")?.textContent?.includes("…"), null, { timeout: 300000, polling: 1000 });
const nOthers = await toggles.count();
check(nOthers >= 1, `a toggle for each other series: ${await labels()}`);
check((await toggles.evaluateAll((els) => els.every((e) => e.checked))), "all drawn to start with");
await page.screenshot({ path: `${out}/1-series-behind.png` });
await toggles.first().uncheck();
await page.waitForTimeout(400);
check(!(await toggles.first().isChecked()), "a toggle turns its series off");
await page.screenshot({ path: `${out}/2-one-off.png` });
await toggles.first().check();

// save the cell, then choose it as the ghost
await page.getByRole("button", { name: "3 Join and save" }).click();
await page.getByRole("button", { name: /Save \d+ spike file/ }).click();
await page.waitForSelector("text=Saved:", { timeout: 60000 });
await page.getByRole("button", { name: "2 Detect and review" }).click();
// the folder is listed again after a save; the chooser offers the new file
await page.waitForFunction(() => [...document.querySelectorAll('select[aria-label^="Ghost"] option')].length > 1, null, { timeout: 30000, polling: 500 });
const option = await page.locator('select[aria-label^="Ghost"] option').nth(1).getAttribute("value");
await page.selectOption('select[aria-label^="Ghost"]', option);
await page.waitForFunction(() => /events, \d+ in the average|not drawn/.test(document.querySelector(".viewer")?.textContent ?? ""), null, { timeout: 600000, polling: 1000 });
const status = (await page.locator(".viewer-layers").nth(1).textContent()).trim();
check(/\d+ events, \d+ in the average/.test(status), `the ghost is drawn: ${status}`);
check((await toggles.count()) === nOthers + 1, "and has a toggle of its own");
await page.screenshot({ path: `${out}/3-ghost.png` });
check(errors.length === 0, `no errors in the page${errors.length ? ": " + errors.join("; ") : ""}`);
await browser.close();
process.exit(fail.length ? 1 : 0);

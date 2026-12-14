// Drive the save that once could quietly replace another cell's spike file, in Chrome: a data folder whose spikes
// folder already holds RECORDING's file joining another series (seeded here, paired with a made-up imaging recording),
// then only SERIES of RECORDING used, detected and saved under the recording's name. The save must stop with the
// warning and write nothing; Cancel must clear it; "Save anyway" must write the next revision.
// Tony, 2026-12-03: "there must be a warning. the human cannot remember".
//
//   npx vite preview --port 4174      (in another terminal, after npm run build)
//   CEREBRO_URL=http://localhost:4174/ node scripts/replace-warning-check.mjs RECORDING.dat OUTDIR SERIES
//
// SERIES should be short (detection runs on it) and not series 1: the seeded file joins series 1.

import { mkdirSync } from "node:fs";
import { basename } from "node:path";
import { launchBrowser } from "./launch-browser.mjs";

const [dat, out, keep] = process.argv.slice(2);
if (!dat || !out || !keep || keep === "1") {
  console.error("usage: node scripts/replace-warning-check.mjs RECORDING.dat OUTDIR SERIES   (SERIES not 1)");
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
await page.goto(process.env.CEREBRO_URL ?? "http://localhost:4174/");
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
  // another cell's file under the recording's name: series 1, paired with an imaging recording
  const spikes = await root.getDirectoryHandle("spikes", { create: true });
  const held = { cell, revision: 1, n: 0, times: [], series: [{ series: 1 }], timeZero: { series: 1, imaging: [{ recording: "CHECK_other_slice", triggeredSeries: 1 }] } };
  const f = await (await spikes.getFileHandle(`${cell}.r1.spikes.json`, { create: true })).createWritable();
  await f.write(JSON.stringify(held));
  await f.close();
  indexedDB.deleteDatabase("cerebro");
}, stem);
await page.reload();
await page.getByRole("button", { name: "Choose the data folder…" }).click();
await page.locator(`button[aria-label="Open ${stem}"]`).click();
await page.waitForSelector("text=Go to detection", { timeout: 30000 });

// only SERIES used, as when a later cell of the recording is taken alone
const boxes = page.locator('input[aria-label^="Use series "]');
for (let i = 0; i < await boxes.count(); i++) {
  const b = boxes.nth(i);
  const n = (await b.getAttribute("aria-label")).replace("Use series ", "");
  if ((n === keep) !== (await b.isChecked())) await b.click();
}
const row = page.locator("section.card table tbody tr").filter({ has: page.locator(`input[aria-label="Use series ${keep}"]`) });
const radio = row.locator('input[type="radio"]');
if (await radio.count()) await radio.first().check();
await page.screenshot({ path: `${out}/1-recording.png` });
await page.getByRole("button", { name: /Go to detection/ }).click();
const t0 = Date.now();
await page.getByRole("button", { name: "Detect every series" }).click();
for (;;) {
  await page.waitForTimeout(1000);
  const m = /(\d+) of (\d+) series detected/.exec(await page.evaluate(() => document.querySelector(".side")?.textContent ?? ""));
  if (m && m[1] === m[2] && !(await page.evaluate(() => document.body.innerText.includes("detecting…")))) break;
  if (Date.now() - t0 > 900000) throw new Error("detection did not finish in fifteen minutes");
}
await page.getByRole("button", { name: "3 Join and save" }).click();
await page.waitForSelector("text=Events against time", { timeout: 120000 });
await page.waitForTimeout(1000);

const spikesNow = () => page.evaluate(async () => {
  const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle("spikes");
  const names = [];
  for await (const n of dir.keys()) names.push(n);
  return names.sort();
});
const save = page.getByRole("button", { name: /Save \d+ spike file/ });
await save.click();
await page.waitForTimeout(2500);
const warning = page.locator("[data-replace-warning]");
const shown = await warning.count();
console.log("1. save stopped with the warning:", shown === 1, "|", shown ? (await warning.innerText()).replace(/\s+/g, " ").slice(0, 600) : "(none)");
console.log("   spikes folder:", await spikesNow());
await page.screenshot({ path: `${out}/2-warning.png`, fullPage: true });

await warning.getByRole("button", { name: "Cancel" }).click();
console.log("2. cancel clears it:", (await page.locator("[data-replace-warning]").count()) === 0, "| spikes folder:", await spikesNow());

await save.click();
await page.waitForTimeout(2500);
await page.locator("[data-save-anyway]").click();
await page.waitForTimeout(4000);
console.log("3. save anyway writes the next revision:", (await spikesNow()).includes(`${stem}.r2.spikes.json`), "|", await spikesNow());
console.log("   page says:", await page.locator("[data-saved]").allTextContents());
await page.screenshot({ path: `${out}/3-saved-anyway.png`, fullPage: true });
console.log("errors:", errors.length ? errors : "none");
await browser.close();

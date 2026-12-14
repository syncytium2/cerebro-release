// Drive slice settings in Chrome on a recording with at least two series (ADR, slice settings):
//   1. Tune on series 2 and use the settings for every series of the slice.
//   2. Series 1 then starts from them. Give it settings of its own.
//   3. Detect every series, confirm series 1, and see its settings lock.
//   4. Change the slice settings on series 2, and see series 2 marked as detected with the earlier ones.
//   5. Unlock series 1. Detect series 2 again, confirm both, and save.
//   6. Read the file: the slice settings and where they were set, each series' basis.
//   7. Take the file up again, and see the slice settings and series 1's own come back, locked.
//
//   npx vite preview --port 4174      (in another terminal, after npm run build)
//   CEREBRO_URL=http://localhost:4174/ node scripts/slice-settings-check.mjs RECORDING.dat OUTDIR
//
// The page is given the browser's private storage as the data folder. Nothing leaves this machine and the real
// folder is not touched.

import { mkdirSync } from "node:fs";
import { basename } from "node:path";
import { launchBrowser } from "./launch-browser.mjs";

const [dat, out] = process.argv.slice(2);
if (!dat || !out) {
  console.error("usage: node scripts/slice-settings-check.mjs RECORDING.dat OUTDIR");
  process.exit(2);
}
mkdirSync(out, { recursive: true });
const stem = basename(dat).replace(/\.dat$/i, "");
const results = [];
const check = (ok, what) => {
  results.push(ok);
  console.log(`${ok ? "PASS" : "FAIL"}  ${what}`);
};

const browser = await launchBrowser();
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
const errors = [];
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
page.on("pageerror", (e) => errors.push("page error: " + e.message));
page.on("dialog", (d) => d.accept());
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
  indexedDB.deleteDatabase("cerebro");
}, stem);
await page.reload();

const idle = () => page.waitForFunction(() => !document.body.innerText.includes("Reading series") && !document.body.innerText.includes("detecting…"), null, { timeout: 900000 });
const peak = page.locator('input[aria-label="Peak threshold"]');
const state = () => page.locator("[data-slice-state]").getAttribute("data-slice-state");
const banner = () => page.locator("[data-slice-state]").innerText();
const seriesRow = (i) => page.locator(".side table").first().locator("tbody tr").nth(i);
async function goSeries(i) {
  await seriesRow(i).locator("button").click();
  await idle();
  await page.waitForTimeout(300);
}
const openFolds = async () => {
  while (await page.locator('.side .fold-toggle[aria-expanded="false"]').count()) await page.locator('.side .fold-toggle[aria-expanded="false"]').first().click();
};

await page.getByRole("button", { name: "Choose the data folder…" }).click();
await page.locator(`button[aria-label="Open ${stem}"]`).click();
await page.locator(".todo li", { hasText: "confirm which series is t = 0" }).first().waitFor({ timeout: 60000 });
for (const b of await page.getByRole("button", { name: "Same cell" }).all()) await b.click();
await page.locator('input[type="radio"]').first().check();
await page.getByRole("button", { name: "Go to detection" }).click();
await openFolds();
await idle();
await peak.waitFor({ timeout: 30000 });
await page.waitForFunction(() => document.querySelector('select[aria-label="Preset"]')?.value !== "", null, { timeout: 30000 });
check((await state()) === "none", `at first the slice has no settings: ${await banner()}`);

// 1. tuned on series 2, used for every series of the slice
await goSeries(1);
await peak.fill("25");
await page.getByRole("button", { name: `Use for every series of ${stem}` }).click();
check((await state()) === "slice" && /set on series 2/.test(await banner()), `series 2's settings are the slice's: ${await banner()}`);

// 2. series 1 starts from them, then gets its own
await goSeries(0);
check((await peak.inputValue()) === "25", "series 1 starts from the slice settings (peak 25)");
await peak.fill("30");
check((await state()) === "changed" && /peak threshold 30 \(slice: 25\)/.test(await banner()), `changing them on series 1 says so: ${await banner()}`);
check(await page.getByRole("button", { name: "Detect every series" }).isDisabled(), "Detect every series waits until the change is placed");
await page.getByRole("button", { name: "Use for series 1 only" }).click();
check((await state()) === "own", `series 1 has its own settings: ${await banner()}`);
await page.screenshot({ path: `${out}/1-own-settings.png` });

// 3. every series detected, each with what applies to it; series 1 confirmed and locked
await page.getByRole("button", { name: "Detect every series" }).click();
await seriesRow(1).locator("td").nth(2).filter({ hasText: /^\d+/ }).waitFor({ timeout: 900000 });
await idle();
check((await seriesRow(0).innerText()).includes("own settings"), "the series table marks series 1 as having its own settings");
await openFolds();
check(/Its own settings, apart from the slice's: peak threshold 30 \(slice: 25\)/.test(await page.locator("[data-basis-text]").innerText()), "series 1's settings panel says how they differ from the slice's");
await page.getByRole("button", { name: "Confirm series 1" }).click();
check((await state()) === "locked" && (await peak.isDisabled()), `confirmed, series 1's settings are locked: ${await banner()}`);
check(await page.getByRole("button", { name: "Detect this series" }).isDisabled(), "and it cannot be detected again until unlocked");
await page.screenshot({ path: `${out}/2-locked.png` });

// 4. the slice settings changed on series 2
await goSeries(1);
check((await peak.inputValue()) === "25", "series 2 shows the slice settings");
await peak.fill("22");
await page.getByRole("button", { name: `Use for every series of ${stem}` }).click();
check((await seriesRow(1).innerText()).includes("earlier slice settings"), "series 2 is marked as detected with the slice's earlier settings");
await goSeries(0);
check((await peak.inputValue()) === "30" && (await state()) === "locked", "series 1 stays locked on its own settings");

// 5. series 1 unlocked; series 2 detected again; both confirmed and saved
await page.getByRole("button", { name: "Unlock series 1" }).click();
check(!(await peak.isDisabled()) && /changing series 1 only/.test(await banner()), `unlocked, the box says the change is series 1's only: ${await banner()}`);
await goSeries(1);
await page.getByRole("button", { name: "Detect this series" }).click();
await page.waitForFunction(() => !document.querySelector(".side table tbody tr:nth-child(2)")?.textContent?.includes("earlier slice settings"), null, { timeout: 900000 });
await idle();
check(!(await seriesRow(1).innerText()).includes("earlier slice settings"), "detected again, series 2 is on the slice settings");
await page.getByRole("button", { name: "Confirm series 2" }).click();
await goSeries(0);
const confirm1 = page.getByRole("button", { name: "Confirm series 1" });
if (await confirm1.count()) await confirm1.click();
await goSeries(1);
await page.getByRole("button", { name: /join and save ▶/ }).click();
await page.waitForSelector("text=Events against time", { timeout: 60000 });
await page.getByRole("button", { name: /Save \d+ spike file/ }).click();
await page.waitForSelector("text=Saved:", { timeout: 120000 });

// 6. the file
const saved = await page.evaluate(async () => {
  const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle("spikes");
  const o = {};
  for await (const [name, h] of dir.entries()) o[name] = await (await h.getFile()).text();
  return o;
});
const name = Object.keys(saved).sort().pop();
const f = JSON.parse(saved[name]);
console.log(`${name}: detection.slice ${JSON.stringify({ ...f.detection.slice, settings: undefined })}`);
check(f.detection.slice?.settings.peakThreshold_pA === 22 && f.detection.slice?.from?.series === 2, "the file's slice settings are peak 22, set on series 2");
check(f.series[0].record.basis === "own" && f.series[0].record.settings.peakThreshold_pA === 30 && f.series[0].record.matchesSlice === false, "series 1: its own settings, peak 30");
check(f.series[1].record.basis === "slice" && f.series[1].record.matchesSlice === true, "series 2: the slice settings");
check(f.review.reviewed === true, "the cell is saved as reviewed");

// 7. taken up again
await page.reload();
const again = page.locator(`button[aria-label="Continue review of ${stem}"]`);
const choose = page.getByRole("button", { name: "Choose the data folder…" });
await Promise.race([again.waitFor({ timeout: 30000 }), choose.waitFor({ timeout: 30000 })]);
if (!(await again.count())) await choose.click().catch(() => {});
await again.click();
await page.locator("[data-restored]").waitFor({ timeout: 900000 });
await idle();
console.log("put back:", await page.locator("[data-restored]").textContent());
check((await page.locator("[data-restored]").getAttribute("data-restored")) === "ok", "the review is put back as saved");
await openFolds();
await goSeries(0);
check((await peak.inputValue()) === "30" && (await state()) === "locked", "series 1 comes back locked on its own settings");
check((await seriesRow(0).innerText()).includes("own settings"), "and is marked as having its own");
await goSeries(1);
check((await peak.inputValue()) === "22" && /set on series 2/.test(await banner()), `series 2 comes back on the slice settings, set on series 2: ${await banner()}`);
await page.screenshot({ path: `${out}/3-taken-up-again.png` });

console.log("browser errors:", errors);
check(errors.length === 0, "no browser errors");
console.log(`${results.filter(Boolean).length} of ${results.length} checks pass`);
await browser.close();
process.exit(results.every(Boolean) ? 0 : 1);

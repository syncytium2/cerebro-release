// Drives the join page's calcium view in Chrome (ADR 636b): an imaging file made up from the cell's own saved spike
// file (src/core/klabSynthetic.ts) is chosen and drawn above the continuous loose-patch trace and the events; a file
// for another cell, an older version of the format, and the same cell with other events are each refused. One series
// is left out of the join first, and must be named as drawn in grey.
//
//   npx vite preview --port 4173      (in another terminal, after npm run build or npm run build:public)
//   node scripts/calcium-check.mjs RECORDING.dat OUTDIR SERIES "YYYY-MM-DD HH:MM:SS" [REAL.klab.json]
//
// SERIES and the time are a series of the recording and a time within 6 s of its start (the cells page shows the
// starts): a start table written into OUTDIR pairs the made-up imaging recording with that series, as a person's own
// table would. REAL.klab.json, when given, is a real export chosen last: the script prints what the page says of it
// (drawn, or refused and why) and does not judge it. CEREBRO_URL names another address. Exits 1 when something
// expected is missing. Look at the pictures.

import { mkdirSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { launchBrowser } from "./launch-browser.mjs";
import { toolVersion } from "./toolVersion.ts";
import { syntheticKlab } from "../src/core/klabSynthetic.ts";
import { parseSpikeFile } from "../src/core/spikeFile.ts";

const v = toolVersion();
const line = `calcium-check, cerebro ${v.version ?? "version unknown"}, ${v.versionDate ?? "date unknown"} (born ${v.born ?? "unknown"})`;
if (process.argv.includes("--version")) {
  console.log(line);
  process.exit(0);
}
const [dat, out, series, start, real] = process.argv.slice(2);
if (!dat || !out || !series || !start) {
  console.error('usage: node scripts/calcium-check.mjs RECORDING.dat OUTDIR SERIES "YYYY-MM-DD HH:MM:SS" [REAL.klab.json]');
  process.exit(2);
}
console.log(line);
mkdirSync(out, { recursive: true });
const stem = basename(dat).replace(/\.dat$/i, "");
const SLICE = "synthetic_001";
const starts = join(out, "starts.tsv");
writeFileSync(starts, `name\tstart\n${SLICE}\t${start}\n`);

const failures = [];
const expect = (what, ok) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures.push(what);
};

const browser = await launchBrowser();
const page = await browser.newPage({ viewport: { width: 1500, height: 1000 } });
const errors = [];
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
page.on("pageerror", (e) => errors.push("page error: " + e.message));
// a browser's folder dialog cannot be driven: the page is handed the browser's private storage in place of a folder
await page.addInitScript(() => {
  window.showDirectoryPicker = () => navigator.storage.getDirectory();
});
const state = () => page.locator("[data-calcium]").getAttribute("data-calcium");
const calcium = () => page.locator("[data-calcium]").innerText();
const choose = async (path, want) => {
  await page.setInputFiles('input[aria-label="Imaging recording"]', path);
  await page.waitForFunction((w) => {
    const el = document.querySelector("[data-calcium]");
    return el && !el.querySelector("progress[aria-label='Reading the imaging recording']") && (w.includes(el.getAttribute("data-calcium")) || el.querySelector("[data-calcium-problem]"));
  }, want, { timeout: 120000 });
  await page.waitForTimeout(400);
};

await page.goto(process.env.CEREBRO_URL ?? "http://localhost:4173/");
await page.setInputFiles('input[type="file"][accept=".dat"]', dat);
await page.getByRole("button", { name: /Go to detection/ }).waitFor({ timeout: 30000 });
await page.setInputFiles('input[aria-label="Pairing table"]', starts);
await page.waitForFunction(() => document.querySelector("[data-pairing]")?.getAttribute("data-pairing") === "chosen by hand");
const row = page.locator("tr", { hasText: `${SLICE} started with this series` });
expect(`the start table pairs ${SLICE} with one series`, (await row.count()) === 1);
for (const b of await page.getByRole("button", { name: "Same cell" }).all()) await b.click();
await row.first().locator('input[type="radio"]').check();
await page.getByRole("button", { name: /Go to detection/ }).click();
await page.getByRole("button", { name: "Detect every series" }).click();
await page.waitForFunction(() => /(\d+) of \1 series detected/.test(document.body.innerText), null, { timeout: 900000 });
await page.getByRole("button", { name: "3 Join and save" }).click();
await page.locator("[data-calcium]").waitFor({ timeout: 30000 });
expect("the calcium panel is absent until a file is chosen: only the line that offers it", (await state()) === "none" && (await page.locator('canvas[aria-label="Calcium against time"]').count()) === 0);
await page.waitForFunction(() => !/Cutting \d+ events/.test(document.body.innerText) && !document.body.innerText.includes("still to be cut"), null, { timeout: 600000 });

// leave one series out of the join, when the cell has one to spare: the view draws it greyed where it was recorded
let leftOutSeries = null;
for (const box of (await page.getByRole("checkbox", { name: /^Join series \d+$/ }).all()).reverse()) {
  const n = (await box.getAttribute("aria-label")).replace("Join series ", "");
  if (n === String(series) || !(await box.isEnabled()) || !(await box.isChecked())) continue;
  await box.uncheck();
  leftOutSeries = n;
  break;
}
console.log(leftOutSeries ? `  series ${leftOutSeries} left out of the join` : "  no series to leave out: the greyed series are not checked");
await page.waitForFunction(() => !/Cutting \d+ events/.test(document.body.innerText), null, { timeout: 600000 });

// save the cell, and take the saved file out of the browser to make the imaging file from it
await page.getByRole("button", { name: /^Save \d+ spike file/ }).click();
await page.locator("[data-saved]").waitFor({ timeout: 600000 });
const saved = await page.evaluate(async () => {
  const dir = await navigator.storage.getDirectory();
  const found = [];
  for await (const name of dir.keys()) if (name.endsWith(".spikes.json")) found.push(name);
  found.sort();
  const name = found[found.length - 1];
  return { name, text: await (await (await dir.getFileHandle(name)).getFile()).text() };
});
writeFileSync(join(out, saved.name), saved.text);
const file = await parseSpikeFile(saved.text);
console.log(`saved ${saved.name}: ${file.n} events, t = 0 at series ${file.timeZero.series}, imaging ${JSON.stringify(file.timeZero.imaging?.map((i) => [i.recording, i.triggeredSeries, i.offset_s]))}`);
expect(`the saved file names ${SLICE}, started with series ${series}`, file.timeZero.imaging?.some((i) => i.recording === SLICE && String(i.triggeredSeries) === String(series)) === true);

const good = join(out, `${SLICE}.klab.json`);
writeFileSync(good, JSON.stringify(syntheticKlab(file, SLICE)));
const otherCell = join(out, "other-cell.klab.json");
writeFileSync(otherCell, JSON.stringify(syntheticKlab({ ...file, cell: "20010101z" }, SLICE)));
const version2 = join(out, "version-2.klab.json");
writeFileSync(version2, JSON.stringify({ ...syntheticKlab(file, SLICE), version: 2 }));

// the file made from this cell: drawn
const t = Date.now();
await choose(good, ["drawn", "refused"]);
console.log(`  read and drawn in ${((Date.now() - t) / 1000).toFixed(1)} s`);
expect("the imaging file made from this cell is drawn", (await state()) === "drawn");
const says = await calcium();
console.log("  the page:", says.split("\n").find((l) => l.includes(SLICE))?.slice(0, 240));
expect("it says which cell and revision it was exported with, and the series it started with", says.includes(`Exported with ${file.cell} revision ${file.revision}`) && says.includes(`started with series ${series}`));
expect("it says the two clocks agree only to about a second, and that the frame's time is not confirmed", says.includes("agree only to about a second") && says.includes("is not confirmed"));
expect("the calcium and the continuous trace are both drawn", (await page.locator('canvas[aria-label="Calcium against time"]').count()) === 1 && (await page.locator('canvas[aria-label="Loose-patch trace against time"]').count()) === 1);
expect("the marks are counted: blanked, onset-only, events standing", /1 blanked span/.test(says) && /1 onset-only span/.test(says) && says.includes(`${file.n} standing`));
if (leftOutSeries) {
  await page.waitForFunction(() => !document.querySelector("[data-calcium-left-out]")?.textContent.includes("still being read"), null, { timeout: 600000 });
  const outLine = await page.locator("[data-calcium-left-out]").innerText().catch(() => "");
  console.log("  the page:", outLine.slice(0, 240));
  expect(`series ${leftOutSeries}, left out of the join, is named as drawn in grey, with why`,
    ((await page.locator("[data-calcium-left-out]").getAttribute("data-calcium-left-out").catch(() => "")) ?? "").split(",").includes(leftOutSeries) && outLine.includes("left out on this page") && !outLine.includes("Could not read"));
  expect("the saved file records it as left out", (file.excluded ?? []).some((x) => String(x.series) === leftOutSeries));
}
await page.locator("[data-calcium]").scrollIntoViewIfNeeded();
await page.screenshot({ path: `${out}/01-whole.png`, fullPage: true });

// every ROI, then zoomed to an event: the four displays move together
await page.locator("[data-calcium] summary").click();
await page.locator("[data-calcium]").getByRole("button", { name: "All", exact: true }).click();
await page.screenshot({ path: `${out}/02-every-roi.png`, fullPage: true });
if (file.n > 0) {
  for (let i = 0; i < 6; i++) await page.getByRole("button", { name: "Zoom in", exact: true }).click();
  // the middle of the axis may lie past the last event (a series left out after it): step to whichever neighbor there is
  const next = page.getByRole("button", { name: "event ▶" });
  await ((await next.isEnabled()) ? next : page.getByRole("button", { name: "◀ event" })).click();
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${out}/03-zoomed.png`, fullPage: true });
  await page.getByRole("button", { name: "Whole stream" }).click();
}

// another cell's file, and an older version of the format
await choose(otherCell, ["refused"]);
const refusal = await calcium();
console.log("  another cell:", refusal.split("\n").find((l) => l.includes("20010101z"))?.slice(0, 200));
expect("an imaging file exported with another cell is refused, and says which", (await state()) === "refused" && refusal.includes("the spike file of 20010101z") && (await page.locator('canvas[aria-label="Calcium against time"]').count()) === 0);
await page.screenshot({ path: `${out}/04-another-cell.png`, fullPage: true });
await choose(good, ["drawn"]);
await choose(version2, ["none-ever"]);
const old = await page.locator("[data-calcium-problem]").innerText().catch(() => "");
console.log("  version 2:", old.slice(0, 160));
expect("a version 2 file is not read, and the one drawn stays", old.includes("only version 3") && (await state()) === "drawn");

// the same cell with other events: a series left out of the join
const joinedBoxes = page.locator('input[aria-label^="Join series"]:not([disabled]):checked');
if ((await joinedBoxes.count()) > 0) {
  const boxes = page.getByRole("checkbox", { name: await joinedBoxes.last().getAttribute("aria-label"), exact: true });
  await boxes.last().uncheck();
  await page.waitForFunction(() => document.querySelector("[data-calcium]")?.getAttribute("data-calcium") === "refused", null, { timeout: 30000 }).catch(() => {});
  const changed = await calcium();
  const sameEvents = (await state()) === "drawn";
  console.log("  a series left out:", sameEvents ? "the events are the same (that series had none), so it stays drawn" : changed.split("\n").find((l) => l.includes("not those"))?.slice(0, 200));
  expect("with a series left out, the file is refused when the events differ", sameEvents || changed.includes("The events here are not those"));
  await page.screenshot({ path: `${out}/05-other-events.png`, fullPage: true });
  await boxes.last().check();
  await page.waitForFunction(() => document.querySelector("[data-calcium]")?.getAttribute("data-calcium") === "drawn", null, { timeout: 30000 });
  expect("and drawn again when the series is put back", (await state()) === "drawn");
}

await page.locator("[data-calcium]").getByRole("button", { name: "Stop showing it" }).click();
expect("'Stop showing it' takes the panel away", (await state()) === "none");

if (real) {
  await choose(real, ["drawn", "refused"]);
  console.log(`a real export, ${basename(real)}: ${await state()}`);
  console.log((await calcium()).split("\n").filter((l) => l.trim()).slice(0, 8).map((l) => "  " + l.slice(0, 260)).join("\n"));
  await page.screenshot({ path: `${out}/06-real.png`, fullPage: true });
}

console.log(errors.length ? `console errors:\n  ${errors.join("\n  ")}` : "no console errors");
if (errors.length) failures.push("console errors");
await browser.close();
if (failures.length) {
  console.log(`FAILED: ${failures.length}`);
  process.exit(1);
}
console.log(`all as expected; pictures in ${out}/ (${stem})`);

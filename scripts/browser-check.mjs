// Drive the built app in the installed Chrome on a real recording, and save
// screenshots. This is the only check that the pages work in a browser; the
// unit tests draw them to text and cannot click or see a canvas.
//
//   npm run build && npx vite preview --port 4173      (in another terminal)
//   node scripts/browser-check.mjs RECORDING.dat OUTDIR [SERIES] [PRESET.ibt] [PEAK_THRESHOLD_pA]
//
// The recording stays on this machine: Chrome reads it from disk, the same as
// choosing it by hand. It needs a recording with at least SERIES series (default 1).
// It prints what the pages said; read that and look at the screenshots.
//
// Review is checked on the series chosen: the grid is photographed on both y
// scales, one event is turned down, an add on top of an existing event must be
// refused, and the series is confirmed.
//
// Smart concatenate is checked after that: the page is photographed whole and
// zoomed in, the bin and cut widths are changed, and a series is left out and
// put back.
//
// Saving is checked too. A browser's folder dialog cannot be driven, so the
// page is handed the browser's private storage in place of a folder; the spike
// files it writes there are copied to OUTDIR. Compare them with what
// scripts/lp.ts writes for the same recording and settings: the sha256 must match.

import { mkdirSync, writeFileSync } from "node:fs";
import { launchBrowser } from "./launch-browser.mjs";

const [dat, out, series = "1", preset = "lp3.ibt", peak] = process.argv.slice(2);
if (!dat || !out) {
  console.error("usage: node scripts/browser-check.mjs RECORDING.dat OUTDIR [SERIES] [PRESET.ibt] [PEAK_THRESHOLD_pA]");
  process.exit(2);
}
mkdirSync(out, { recursive: true });
const browser = await launchBrowser();
const page = await browser.newPage({ viewport: { width: 1250, height: 1500 } });
const errors = [];
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
page.on("pageerror", (e) => errors.push("page error: " + e.message));

await page.addInitScript(() => {
  window.showDirectoryPicker = () => navigator.storage.getDirectory();
});
await page.goto(process.env.CEREBRO_URL ?? "http://localhost:4173/");
await page.setInputFiles('input[type="file"][accept=".dat"]', dat);
await page.waitForSelector("text=Go to detection", { timeout: 30000 });
console.log("collector asks:", await page.locator(".todo li").allTextContents());
await page.screenshot({ path: `${out}/1-collector.png` });

// answer every flagged gap "same cell", then confirm the proposed t = 0
for (const b of await page.getByRole("button", { name: "Same cell" }).all()) await b.click();
await page.locator('input[type="radio"]').first().check();
console.log("collector says:", await page.locator(".card .ready").allTextContents());
await page.screenshot({ path: `${out}/2-collector-ready.png` });

await page.getByRole("button", { name: "Go to detection" }).click();
while (await page.locator(".side .fold-toggle[aria-expanded=\"false\"]").count()) await page.locator(".side .fold-toggle[aria-expanded=\"false\"]").first().click(); // the folded sections, opened so their controls can be reached
await page.selectOption('select[aria-label="Preset"]', preset);
await page.getByRole("button", { name: `series ${series}`, exact: true }).click();
await page.waitForFunction(() => !document.body.innerText.includes("Reading series"), null, { timeout: 120000 });
if (peak) await page.fill('input[aria-label="Peak threshold"]', peak);
await page.waitForTimeout(500);
console.log("at the start of the series:", await page.locator("text=In view:").allTextContents());
await page.screenshot({ path: `${out}/3-detection.png` });

const t = Date.now();
await page.getByRole("button", { name: "Detect this series" }).click();
await page.waitForFunction(() => /[1-9]\d* of \d+ series detected/.test(document.body.innerText), null, { timeout: 300000 });
console.log(`whole series detected in ${((Date.now() - t) / 1000).toFixed(1)} s`);
console.log("series table:", await page.locator("section.card table tbody tr").allTextContents());

const next = page.getByRole("button", { name: "event ▶" });
if (await next.isEnabled()) {
  await next.click();
  for (let i = 0; i < 9; i++) await page.getByRole("button", { name: "Zoom in" }).click();
  await page.waitForTimeout(500);
  console.log("at the first event after the view:", await page.locator("text=In view:").allTextContents());
  await page.screenshot({ path: `${out}/4-event.png` });
} else {
  console.log("no event found to step to");
}
// --- tuning: save the settings, raise the peak threshold, rerun, step through what was lost and through bursts
await page.fill('input[aria-label="Name for the settings"]', "browser-check");
const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Save these settings" }).click()]);
await download.saveAs(`${out}/${download.suggestedFilename()}`);
console.log("settings saved as", download.suggestedFilename(), "-", await page.locator("p.ready").filter({ hasText: "Saved" }).allTextContents());
const peakBox = page.locator('input[aria-label="Peak threshold"]');
const startPeak = await peakBox.inputValue();
await peakBox.fill(String(2 * Number(startPeak)));
await page.waitForTimeout(300);
console.log("with the peak threshold doubled, before a rerun:", await page.locator("p.sub").filter({ hasText: "events that stand" }).allTextContents());
// the plot's section appears in the column once a series is detected, folded
while (await page.locator('.side .fold-toggle[aria-expanded="false"]').count()) await page.locator('.side .fold-toggle[aria-expanded="false"]').first().click();
await page.locator('canvas[aria-label="Amplitude against derivative"]').scrollIntoViewIfNeeded();
await page.screenshot({ path: `${out}/4b-scatter-before-rerun.png` });
await page.getByRole("button", { name: "Detect this series" }).click();
// the series' row shows what the rerun changed as "−lost +gained"; the words are in its hover text
await page.waitForFunction(() => /−\d+ \+\d+/.test(document.querySelector(".side")?.innerText ?? ""), null, { timeout: 300000 });
console.log("after the rerun:", await page.locator(".side tbody tr.current").evaluateAll((rows) => rows.map((r) => `${r.textContent} (${r.title})`)));
await page.selectOption('select[aria-label="Step by"]', "lost");
const lostNext = page.getByRole("button", { name: "lost ▶" });
if (await lostNext.isEnabled()) await lostNext.click();
await page.waitForTimeout(400);
console.log("stepping by lost:", await page.locator("p.sub").filter({ hasText: "in the run before" }).allTextContents());
await page.screenshot({ path: `${out}/4c-lost.png`, fullPage: true });
await page.selectOption('select[aria-label="Step by"]', "burst");
await page.fill('input[aria-label="Burst window in seconds"]', "0.5");
const burstNext = page.getByRole("button", { name: "burst ▶" });
if (await burstNext.isEnabled()) await burstNext.click();
for (let i = 0; i < 9; i++) await page.getByRole("button", { name: "Zoom out", exact: true }).click();
await page.waitForTimeout(400);
console.log("stepping by burst:", await page.locator("p.sub").filter({ hasText: "apart" }).allTextContents());
await page.screenshot({ path: `${out}/4d-burst.png` });
for (let i = 0; i < 9; i++) await page.getByRole("button", { name: "Zoom in", exact: true }).click();
// a click on a point of the scatter shows that event in the trace
const scatter = page.locator('canvas[aria-label="Amplitude against derivative"]');
await scatter.scrollIntoViewIfNeeded();
await page.selectOption('select[aria-label="Step by"]', "event");
// put the settings back, so the rest of the check runs on the starting ones
await page.getByRole("button", { name: /^Back to “/ }).click();
await page.getByRole("button", { name: "Detect every series" }).click();
await page.waitForFunction(() => {
  const m = /(\d+) of (\d+) series detected/.exec(document.body.innerText);
  return m && m[1] === m[2] && !document.body.innerText.includes("detecting…");
}, null, { timeout: 600000 });
console.log("after detecting every series:", (await page.locator("section.card table tbody tr").allTextContents()).filter((r) => r.includes("series ")));

// --- review: the grid on both y scales, an event turned down, an add refused, the series confirmed
const grid = page.locator(".grid-wrap");
await grid.scrollIntoViewIfNeeded();
await page.waitForTimeout(400);
await grid.screenshot({ path: `${out}/5-grid-each-event.png` });
await page.getByRole("button", { name: "Same", exact: true }).click();
await page.waitForTimeout(400);
await grid.screenshot({ path: `${out}/6-grid-same-scale.png` });
console.log("grid says:", await page.locator("text=events stand").allTextContents());
// the scale is a person's to change: step it out three times, then type one
for (let i = 0; i < 3; i++) await page.getByRole("button", { name: "y −" }).click();
await page.waitForTimeout(300);
await grid.screenshot({ path: `${out}/6b-grid-scale-by-hand.png` });
console.log("after stepping the scale out:", await page.locator("text=events stand").allTextContents());
await page.getByRole("button", { name: /^Back to/ }).click();
await page.getByRole("button", { name: "Smallest", exact: true }).click();
await page.waitForTimeout(400);
await grid.screenshot({ path: `${out}/7-grid-smallest-first.png` });
await page.getByRole("button", { name: "Time", exact: true }).click();
const cells = page.locator(".grid-hits button");
if ((await cells.count()) > 1) {
  console.log("turning down:", await cells.nth(1).getAttribute("aria-label"));
  await cells.nth(1).click();
  // adding where an event already stands must be refused: show the first event, then click on it
  await cells.nth(0).dblclick(); // two clicks toggle it down and back; the double-click shows it
  await page.getByRole("button", { name: "Add a missed event" }).click();
  const raw = page.locator('canvas[aria-label="Raw trace"]');
  await raw.scrollIntoViewIfNeeded();
  const box = await raw.boundingBox();
  await page.mouse.click(box.x + 62 + (box.width - 62) / 2 + 2, box.y + box.height / 2);
  await page.waitForTimeout(300);
  console.log("add on an existing event:", await page.locator("p.flag, p.ready").filter({ hasText: /added/i }).allTextContents());
  await page.getByRole("button", { name: /^Adding/ }).click();
}
await page.fill('input[aria-label="Reviewer"]', "browser-check");
await page.getByRole("button", { name: /^Confirm series/ }).click();
await grid.scrollIntoViewIfNeeded();
await page.waitForTimeout(400);
await page.screenshot({ path: `${out}/8-review.png`, fullPage: true });
console.log("grid says:", await page.locator("text=events stand").allTextContents());
console.log("series table:", (await page.locator("section.card table tbody tr").allTextContents()).filter((r) => r.includes("series ")));

// --- smart concatenate: the series joined, the events against time, the bins, one series left out and put back
await page.getByRole("button", { name: "3 Join and save" }).click();
await page.waitForSelector("text=Events against time", { timeout: 30000 });
console.log("smart conc says:", await page.locator("p.ready").filter({ hasText: "from t = 0" }).allTextContents());
await page.waitForFunction(() => !/Cutting \d+ events|still to be cut/.test(document.body.innerText), null, { timeout: 300000 });
await page.waitForTimeout(500);
console.log("bins:", await page.locator("p.sub").filter({ hasText: "bins of" }).allTextContents());
await page.screenshot({ path: `${out}/9-smartconc.png`, fullPage: true });
const eventsPlot = page.locator('canvas[aria-label="Events against time"]');
await page.fill('input[aria-label="Bin size in seconds"]', "30");
await page.fill('input[aria-label="Before the peak in ms"]', "5");
await page.fill('input[aria-label="After the peak in ms"]', "15");
for (let i = 0; i < 16; i++) await page.getByRole("button", { name: "Zoom in", exact: true }).last().click();
await page.getByRole("button", { name: "◀ event" }).last().click();
await page.getByRole("button", { name: "◀ event" }).last().click();
await page.waitForTimeout(400);
await eventsPlot.scrollIntoViewIfNeeded();
await page.screenshot({ path: `${out}/10-smartconc-zoomed.png`, fullPage: true });
await page.getByRole("button", { name: "Whole stream" }).click();
const boxes = page.locator('input[type="checkbox"][aria-label^="Join series"]:not([disabled])');
if ((await boxes.count()) > 0) {
  await boxes.last().uncheck();
  await page.waitForTimeout(300);
  console.log("with the last series left out:", await page.locator("p.ready").filter({ hasText: "from t = 0" }).allTextContents());
  console.log("to be saved:", await page.locator("section.card ul li").allTextContents());
  await page.screenshot({ path: `${out}/11-smartconc-one-left-out.png`, fullPage: true });
  await boxes.last().check();
  await page.waitForTimeout(300);
}
console.log("to be saved:", await page.locator("section.card ul li").allTextContents());
await page.getByRole("button", { name: /Save \d+ spike file/ }).click();
await page.waitForSelector("text=Saved:", { timeout: 60000 });
console.log(await page.locator("text=Saved:").allTextContents());
const files = await page.evaluate(async () => {
  const dir = await navigator.storage.getDirectory();
  const out = [];
  for await (const [name, handle] of dir.entries()) if (name.endsWith(".spikes.json")) out.push([name, await (await handle.getFile()).text()]);
  return out;
});
for (const [name, text] of files) {
  writeFileSync(`${out}/${name}`, text);
  const f = JSON.parse(text);
  console.log(`saved ${name}: n=${f.n} sha256=${f.sha256} t0=series ${f.timeZero.series} ${f.timeZero.localClock} review=${JSON.stringify(f.review)} imaging=${JSON.stringify(f.timeZero.imaging)} commit=${f.provenance.commit}`);
}
console.log("browser errors:", errors);
await browser.close();

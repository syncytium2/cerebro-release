// Drive the detection page's controls in a browser on a real recording:
// the progress bar, the baseline and thresholds at every zoom, the box zoom
// and its menu, the settings columns, and in the review grid the arrow keys,
// accepting and rejecting a page, and the average tags. Screenshots to OUTDIR.
//
//   npx vite preview --port 4173      (in another terminal, after npm run build)
//   node scripts/controls-check.mjs RECORDING.dat OUTDIR [SERIES] [PRESET]

import { mkdirSync } from "node:fs";
import { launchBrowser } from "./launch-browser.mjs";

const [dat, out, series = "1", preset = "lp3.ibt"] = process.argv.slice(2);
if (!dat || !out) {
  console.error("usage: node scripts/controls-check.mjs RECORDING.dat OUTDIR [SERIES] [PRESET]");
  process.exit(2);
}
mkdirSync(out, { recursive: true });
const browser = await launchBrowser();
const page = await browser.newPage({ viewport: { width: 1250, height: 1500 } });
const errors = [];
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
page.on("pageerror", (e) => errors.push("page error: " + e.message));
await page.goto(process.env.CEREBRO_URL ?? "http://localhost:4173/");
await page.setInputFiles('input[type="file"][accept=".dat"]', dat);
await page.waitForSelector("text=Go to detection", { timeout: 30000 });
for (const b of await page.getByRole("button", { name: "Same cell" }).all()) await b.click();
await page.locator('input[type="radio"]').first().check();
await page.getByRole("button", { name: "Go to detection" }).click();
while (await page.locator(".side .fold-toggle[aria-expanded=\"false\"]").count()) await page.locator(".side .fold-toggle[aria-expanded=\"false\"]").first().click(); // the folded sections, opened so their controls can be reached
await page.selectOption('select[aria-label="Preset"]', preset);
await page.getByRole("button", { name: `series ${series}`, exact: true }).click();
await page.waitForFunction(() => !document.body.innerText.includes("Reading series"), null, { timeout: 120000 });
console.log("settings columns:", await page.locator(".params h3").allTextContents(), (await page.locator(".params > div").evaluateAll((cols) => cols.map((c) => [...c.querySelectorAll("label > span:first-child")].map((s) => s.textContent)))));

// --- the lines at every zoom
const says = async () => (await page.locator("[data-view]").allTextContents()).map((t) => t.slice(0, 60));
await page.getByRole("button", { name: "Whole series" }).click();
await page.waitForFunction(() => !document.body.innerText.includes("Working out the derivative"), null, { timeout: 120000 });
await page.waitForTimeout(600);
console.log("whole series in view:", await says());
await page.locator('canvas[aria-label="Raw trace"]').scrollIntoViewIfNeeded();
await page.screenshot({ path: `${out}/1-whole-series.png` });

// --- the progress bar
await page.evaluate(() => {
  window.__seen = [];
  window.__t0 = performance.now();
  window.__timer = setInterval(() => {
    const p = document.querySelector("progress");
    const v = p ? p.value : null;
    if (window.__seen[window.__seen.length - 1]?.v !== v) window.__seen.push({ v, t: Math.round(performance.now() - window.__t0) });
  }, 10);
});
await page.getByRole("button", { name: "Detect this series" }).click();
await page.waitForFunction(() => /[1-9]\d* of \d+ series detected/.test(document.body.innerText), null, { timeout: 300000 });
const seen = await page.evaluate(() => { clearInterval(window.__timer); return window.__seen; });
const shown = seen.filter((x) => x.v !== null);
console.log(`progress bar: ${shown.length} values, ${shown[0]?.v.toFixed(2)} at ${shown[0]?.t} ms to ${shown[shown.length - 1]?.v.toFixed(2)} at ${shown[shown.length - 1]?.t} ms; gone when done: ${(await page.locator("progress").count()) === 0}`);
await page.waitForTimeout(400);
await page.screenshot({ path: `${out}/2-whole-series-detected.png` });

// --- the box zoom: horizontal expand, then vertical expand, then shrink, then autoscale
const raw = page.locator('canvas[aria-label="Raw trace"]');
const widthText = async () => (await page.evaluate(() => document.querySelector('canvas[aria-label="Raw trace"]').getBoundingClientRect().width));
const drag = async (fx1, fy1, fx2, fy2) => {
  const b = await raw.boundingBox();
  await page.mouse.move(b.x + 62 + (b.width - 62) * fx1, b.y + b.height * fy1);
  await page.mouse.down();
  await page.mouse.move(b.x + 62 + (b.width - 62) * fx2, b.y + b.height * fy2, { steps: 6 });
  await page.mouse.up();
};
const view = async () => page.evaluate(() => {
  const m = /(\d+(?:\.\d+)?) (ms|s) wide/.exec(document.body.innerText);
  return m ? m[0] : "?";
});
await drag(0.40, 0.2, 0.45, 0.8);
await page.waitForSelector('[role="menu"]');
console.log("box menu:", await page.locator('[role="menu"] button').allTextContents());
await page.screenshot({ path: `${out}/3-box-and-menu.png` });
await page.getByRole("menuitem", { name: "Horiz expand" }).click();
await page.waitForTimeout(500);
console.log("after horizontal expand of 5 % of the view:", await page.locator("canvas").first().evaluate(() => ""), "autoscale offered:", await page.getByRole("button", { name: "Autoscale y" }).count());
await page.screenshot({ path: `${out}/4-horizontal-expand.png` });
await drag(0.2, 0.55, 0.8, 0.95);
await page.getByRole("menuitem", { name: "Vert expand" }).click();
await page.waitForTimeout(400);
console.log("after vertical expand, autoscale offered:", await page.getByRole("button", { name: "Autoscale y" }).count());
await page.screenshot({ path: `${out}/5-vertical-expand.png` });
await drag(0.3, 0.3, 0.7, 0.7);
await page.getByRole("menuitem", { name: "Shrink", exact: true }).click();
await page.waitForTimeout(400);
await page.screenshot({ path: `${out}/6-shrink.png` });
await page.getByRole("button", { name: "Autoscale y" }).click();
await page.waitForTimeout(300);
console.log("after autoscale, the button is gone:", (await page.getByRole("button", { name: "Autoscale y" }).count()) === 0);
// zoom in until events are detected in the view, to see marks and lines together
await page.getByRole("button", { name: "event ▶" }).click();
for (let i = 0; i < 6; i++) await page.getByRole("button", { name: "Zoom in" }).click();
await page.waitForTimeout(500);
await page.screenshot({ path: `${out}/7-zoomed-in.png` });

// --- the review grid: keys, a page at a time, the average
const grid = page.locator(".grid-wrap");
await grid.scrollIntoViewIfNeeded();
const pageText = async () => (await page.locator("span.sub").filter({ hasText: /Page \d+ of/ }).first().textContent()).trim() + " | " + (await page.locator("span.sub").filter({ hasText: /^\d+ ms$/ }).first().textContent()).trim();
const stand = async () => (await page.locator("span.sub").filter({ hasText: "events stand" }).first().textContent()).replace(/\s+/g, " ").slice(0, 330);
console.log("grid starts at:", await pageText());
await page.keyboard.press("ArrowRight");
await page.keyboard.press("ArrowRight");
await page.keyboard.press("ArrowLeft");
await page.keyboard.press("ArrowUp");
console.log("after right, right, left, up:", await pageText());
await page.keyboard.press("ArrowDown");
await page.keyboard.press("ArrowDown");
console.log("after down, down:", await pageText());
console.log("before:", await stand());
await page.getByRole("button", { name: /^Reject all \d+/ }).click();
console.log("page rejected:", await stand());
await page.waitForTimeout(300);
await grid.screenshot({ path: `${out}/8-page-rejected.png` });
await page.getByRole("button", { name: /^Accept all \d+/ }).click();
console.log("page accepted:", await stand());
const cells = page.locator(".grid-hits button");
await cells.nth(0).click({ modifiers: ["Shift"] });
console.log("shift-click on the first event:", await stand());
await page.getByRole("button", { name: "Average", exact: true }).click();
await cells.nth(1).click();
console.log("average mode, click on the second:", await stand());
await cells.nth(2).click({ modifiers: ["Shift"] });
console.log("average mode, shift-click on the third (rejects it):", await stand());
await page.waitForTimeout(300);
await grid.screenshot({ path: `${out}/9-average-tags.png` });
await page.locator("section.card").filter({ hasText: "Review: series" }).screenshot({ path: `${out}/10-review-card.png` });
console.log("browser errors:", errors);
await browser.close();

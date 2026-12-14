// Drive the two displays and their tie to the review grid in Chrome: the event shown marked in step in the
// grid and both displays, a click on an event in a display turning the grid to it, a cross on an event
// turned down, one time axis under both displays, the smoothed trace in front of the recorded one, and
// the reason on a crossing that was turned away. Screenshots to OUTDIR.
//
//   npx vite preview --port 4173      (in another terminal, after npm run build)
//   node scripts/displays-check.mjs RECORDING.dat OUTDIR [SERIES]

import { mkdirSync } from "node:fs";
import { launchBrowser } from "./launch-browser.mjs";

const [dat, out, series = "1"] = process.argv.slice(2);
if (!dat || !out) {
  console.error("usage: node scripts/displays-check.mjs RECORDING.dat OUTDIR [SERIES]");
  process.exit(2);
}
mkdirSync(out, { recursive: true });
const browser = await launchBrowser();
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
const errors = [];
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
page.on("pageerror", (e) => errors.push("page error: " + e.message));
await page.goto(process.env.CEREBRO_URL ?? "http://localhost:4173/");
await page.setInputFiles('input[type="file"][accept=".dat"]', dat);
await page.getByRole("button", { name: /Go to detection/ }).waitFor({ timeout: 30000 });
for (const b of await page.getByRole("button", { name: "Same cell" }).all()) await b.click();
await page.locator('input[type="radio"]').first().check();
await page.getByRole("button", { name: /Go to detection/ }).click();
await page.getByRole("button", { name: `series ${series}`, exact: true }).click();
await page.waitForFunction(() => !document.body.innerText.includes("Reading series"), null, { timeout: 120000 });
await page.getByRole("button", { name: "Detect this series" }).click();
await page.locator(".grid-wrap").waitFor({ timeout: 300000 });
await page.waitForTimeout(800);

const view = () => page.locator("[data-view]").getAttribute("data-view");
const pageSays = async () => (await page.locator("span.sub").filter({ hasText: /Page \d+ of/ }).first().textContent()).trim();
const focus = () => page.evaluate(() => [...document.querySelectorAll(".grid-hits button.focus")].map((b) => b.getAttribute("aria-label").slice(0, 26)));
const stand = async () => (await page.locator("span.sub").filter({ hasText: "events stand" }).first().textContent()).replace(/\s+/g, " ").slice(0, 34);

// --- in step: the outline in the grid and the two lines in the displays share one phase
const phases = await page.evaluate(() => document.getAnimations().filter((a) => a.animationName === "under-review").map((a) => {
  const t = a.effect.getComputedTiming();
  return { on: a.effect.pseudoElement ? "grid cell" : a.effect.target.dataset.cursor, progress: +t.progress.toFixed(2), duration: t.duration };
}));
console.log("marks of the event shown:", JSON.stringify(phases));
const spread = Math.max(...phases.map((p) => p.progress)) - Math.min(...phases.map((p) => p.progress));
console.log(`in step: ${phases.length === 3 && (spread < 0.03 || spread > 0.97)} (${phases.length} marks, phases within ${spread.toFixed(2)} of a cycle)`);

// --- one axis: the upper display has no room kept for labels, the lower one has
const sizes = await page.evaluate(() => [...document.querySelectorAll("canvas.plot")].map((c) => `${c.getAttribute("aria-label")}: ${Math.round(c.getBoundingClientRect().height)} px`));
console.log("displays:", sizes.join(", "));

// --- a cross on an event turned down
const cell = page.locator(".grid-hits button").nth(1);
const cb = await cell.boundingBox();
await page.mouse.click(cb.x + cb.width / 2, cb.y + 8); // the strip: show it
await page.waitForTimeout(300);
await page.mouse.click(cb.x + cb.width / 2, cb.y + cb.height * 0.6); // the body: turn it down
await page.waitForTimeout(300);
console.log("second event shown, then turned down:", await cell.getAttribute("aria-label"), "|", await stand());
for (let i = 0; i < 4; i++) await page.getByRole("button", { name: "Zoom in", exact: true }).click();
await page.waitForTimeout(500);
await page.screenshot({ path: `${out}/1-turned-down-is-a-cross.png` });

// --- the smoothed trace in front of the recorded one, and the same for the derivative
await page.selectOption('select[aria-label="Trace shown"]', "both");
await page.selectOption('select[aria-label="Derivative shown"]', "both");
for (let i = 0; i < 4; i++) await page.getByRole("button", { name: "Zoom in", exact: true }).click();
await page.waitForTimeout(500);
console.log("view with both layers:", await view());
await page.screenshot({ path: `${out}/2-smoothed-in-front.png` });
await page.selectOption('select[aria-label="Trace shown"]', "smoothed");
await page.selectOption('select[aria-label="Derivative shown"]', "raw");
await page.waitForTimeout(400);
await page.screenshot({ path: `${out}/3-smoothed-trace-unsmoothed-derivative.png` });
await page.selectOption('select[aria-label="Trace shown"]', "raw");
await page.selectOption('select[aria-label="Derivative shown"]', "smoothed");

// --- the reason on a crossing that was turned away: the ticks along the top of the lower display
await page.getByRole("button", { name: "Whole series" }).click();
await page.keyboard.press("Home");
// a 2 s view somewhere with crossings: step through the start of the series until a tick answers
const deriv = page.locator('canvas[aria-label="Derivative"]');
let tipText = null;
for (let start = 0; start < 40 && !tipText; start += 2) {
  const go = page.locator('input[aria-label="Go to time in seconds"]');
  await go.fill(String(start + 1));
  await go.press("Enter");
  for (let i = 0; i < 12; i++) {
    const w = (await view()).split(" ").map(Number);
    if (w[1] - w[0] <= 2.5) break;
    await page.getByRole("button", { name: "Zoom in", exact: true }).click();
  }
  await page.waitForTimeout(400);
  const b = await deriv.boundingBox();
  for (let x = b.x + 64; x < b.x + b.width - 2 && !tipText; x += 3) {
    await page.mouse.move(x, b.y + 6);
    if (await page.locator(".plot-tip").count()) tipText = await page.locator(".plot-tip").first().textContent();
  }
}
console.log("on a tick of the lower display:", tipText);
if (tipText) await page.screenshot({ path: `${out}/4-reason-on-a-tick.png` });

// --- a click on an event in the upper display turns the grid to it
await page.getByRole("button", { name: "Whole series" }).click();
await page.waitForTimeout(600);
const before = { page: await pageSays(), focus: await focus(), view: await view() };
// the last event of the series: its place in the whole-series view, from the grid's last page
const last = await page.evaluate(() => {
  const m = /Page \d+ of (\d+)/.exec(document.body.innerText);
  return m ? Number(m[1]) : 1;
});
for (let i = 1; i < last; i++) await page.keyboard.press("ArrowRight");
await page.waitForTimeout(400);
const lastLabel = await page.locator(".grid-hits button").last().getAttribute("aria-label");
const lastT = Number(/Event at ([\d.]+) s/.exec(lastLabel)[1]);
for (let i = 1; i < last; i++) await page.keyboard.press("ArrowLeft");
await page.getByRole("button", { name: "Whole series" }).click();
await page.waitForTimeout(600);
const [v1, v2] = (await view()).split(" ").map(Number);
const raw = page.locator('canvas[aria-label="Raw trace"]');
const rb = await raw.boundingBox();
await page.mouse.click(rb.x + 62 + ((lastT - v1) / (v2 - v1)) * (rb.width - 62), rb.y + rb.height / 2);
await page.waitForTimeout(500);
console.log(`before: ${before.page}, shown ${before.focus}`);
console.log(`a click in the upper display at ${lastT} s: ${await pageSays()}, shown ${await focus()}, view ${await view()} (was ${v1} ${v2}); ${await stand()}`);
await page.screenshot({ path: `${out}/5-clicked-in-the-display.png` });
console.log("browser errors:", errors);
await browser.close();

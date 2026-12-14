// Drive the range chosen on a distribution in Chrome (Tony, 2026-11-16: "zoom in on right plot (for example small
// amplitude events), show only those events in the 5x5"). Detects a series, then:
//   1. drags across part of the amplitude panel: the panel zooms to that range, the grid shows only the
//      events in it (every one checked) and goes to its first page, and a line above the grid says so;
//   2. turns down the page in view: only the events shown are turned down;
//   3. "Show all" brings back every event; a range on the width panel, then a double-click on it, does too.
// Screenshots to OUTDIR.
//
//   npx vite preview --port 4174      (in another terminal, after npm run build)
//   CEREBRO_URL=http://localhost:4174/ node scripts/range-check.mjs RECORDING.dat OUTDIR [SERIES] [PEAK_pA]
//
// PEAK_pA: the peak threshold, over lp3's, for a series where lp3 finds too few events to fill two pages.

import { mkdirSync } from "node:fs";
import { basename } from "node:path";
import { launchBrowser } from "./launch-browser.mjs";

const [dat, out, series = "1", peakPA] = process.argv.slice(2);
if (!dat || !out) {
  console.error("usage: node scripts/range-check.mjs RECORDING.dat OUTDIR [SERIES] [PEAK_pA]");
  process.exit(2);
}
mkdirSync(out, { recursive: true });
const results = [];
const check = (ok, what) => {
  results.push(ok);
  console.log(`${ok ? "PASS" : "FAIL"}  ${what}`);
};

const stem = basename(dat).replace(/\.dat$/i, "");
const browser = await launchBrowser();
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
const errors = [];
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
page.on("pageerror", (e) => errors.push("page error: " + e.message));
page.on("dialog", (d) => d.accept());
// the browser's private storage stands in for the data folder: the real one is not touched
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
await page.getByRole("button", { name: "Choose the data folder…" }).click();
await page.locator(`button[aria-label="Open ${stem}"]`).click();
await page.locator(".todo li", { hasText: "confirm which series is t = 0" }).first().waitFor({ timeout: 60000 });
for (const b of await page.getByRole("button", { name: "Same cell" }).all()) await b.click();
await page.locator('input[type="radio"]').first().check();
await page.getByRole("button", { name: "Go to detection" }).click();
await idle();
await page.waitForFunction(() => document.querySelector('select[aria-label="Preset"]')?.value !== "", null, { timeout: 30000 });
await page.locator(".side table").first().locator("tbody tr").nth(Number(series) - 1).locator("button").click();
await idle();
if (peakPA) await page.locator('input[aria-label="Peak threshold"]').fill(peakPA);
await page.getByRole("button", { name: "Detect this series" }).click();
await idle();
await page.locator(".grid-wrap").waitFor({ timeout: 60000 }).catch(async (e) => {
  await page.screenshot({ path: `${out}/0-no-grid.png`, fullPage: true });
  console.log(await page.locator("main").innerText().catch(() => ""));
  throw e;
});
await page.waitForTimeout(800);

const pages = async () => Number(/of (\d+)/.exec(await page.locator("span.sub").filter({ hasText: /Page \d+ of/ }).first().textContent())[1]);
const pageNo = async () => Number(/Page (\d+)/.exec(await page.locator("span.sub").filter({ hasText: /Page \d+ of/ }).first().textContent())[1]);
const cells = () => page.evaluate(() => [...document.querySelectorAll(".grid-hits button")].map((b) => b.getAttribute("aria-label")));
const amp = (label) => Math.abs(Number(/, (-?[\d.]+) pA,/.exec(label)[1]));
const banner = page.locator("[data-grid-filter]");
const panel = (title) => page.locator(".viewer-panel").filter({ has: page.locator("strong", { hasText: new RegExp(`^${title}$`) }) });

const allPages = await pages();
check(allPages >= 2, `the series fills ${allPages} pages (two or more are needed to see the grid go back to its first)`);
if (allPages >= 2) await page.getByRole("button", { name: "Page ▶" }).click();
await page.waitForTimeout(200);
console.log(`all events: ${allPages} pages; on page ${await pageNo()}`);

// 1. drag across the low end of the amplitude panel
const plot = panel("Amplitude").locator(".dist-plot");
const box = await plot.boundingBox();
await page.mouse.move(box.x + 32 + (box.width - 36) * 0.4, box.y + box.height / 2);
await page.mouse.down();
await page.mouse.move(box.x + 32 + (box.width - 36) * 0.55, box.y + box.height / 2, { steps: 6 });
await page.mouse.up();
await page.waitForTimeout(500);
const range = (await plot.getAttribute("data-range"))?.split(",").map(Number);
console.log("amplitude range:", range, "|", (await banner.innerText()).replace(/\s+/g, " "));
check(!!range && range[1] > range[0], "a drag across the amplitude panel zooms it to a range");
const shownN = Number(await banner.getAttribute("data-grid-filter"));
const total = Number(/of (\d+) events/.exec(await banner.innerText())[1]);
check(shownN > 0 && shownN < total, `the grid shows ${shownN} of ${total} events, and says so`);
check((await pageNo()) === 1 && (await pages()) === Math.max(1, Math.ceil(shownN / 25)), "the grid went to its first page, with pages for those events alone");
const labels = await cells();
// the grid's label rounds to whole pA above 10 pA (one decimal below), so allow half a pA
const outside = labels.filter((l) => amp(l) < range[0] - 0.5 || amp(l) > range[1] + 0.5);
check(labels.length > 0 && outside.length === 0, `every event on the page lies in the range (${labels.length} cells${outside.length ? `; outside: ${outside.slice(0, 3)}` : ""})`);
check(/ of \d+ from /.test(await panel("Amplitude").locator(".viewer-title").innerText()), "the panel says how many of its values lie in the range");
await page.screenshot({ path: `${out}/1-small-amplitudes.png` });

// 2. turn down the page in view: only those events
const standBefore = await page.evaluate(() => [...document.querySelectorAll(".grid-hits button")].length);
await page.getByRole("button", { name: /^Reject all \d+$/ }).click();
await page.waitForTimeout(400);
const after = await cells();
check(after.every((l) => l.endsWith("rejected")) && after.length === standBefore, `the page's ${standBefore} events are turned down`);
await page.getByRole("button", { name: "Show all" }).click();
await page.waitForTimeout(500);
check((await banner.count()) === 0 && (await pages()) === allPages, "Show all brings back every event");
const rejectedAll = await page.evaluate(async () => {
  // count the turned-down events over every page
  let n = 0;
  const next = () => [...document.querySelectorAll("button")].find((b) => b.textContent === "Page ▶");
  for (;;) {
    n += [...document.querySelectorAll(".grid-hits button")].filter((b) => b.getAttribute("aria-label").endsWith("rejected")).length;
    const b = next();
    if (!b || b.disabled) break;
    b.click();
    await new Promise((r) => setTimeout(r, 30));
  }
  return n;
});
check(rejectedAll === standBefore, `over the whole series, only those ${standBefore} are turned down (${rejectedAll})`);
check((await plot.getAttribute("data-range")) === null, "the amplitude panel is whole again");

// 3. a range on the width panel, then a double-click clears it
const wplot = panel("Width").locator(".dist-plot");
const wb = await wplot.boundingBox();
await page.mouse.move(wb.x + 32 + (wb.width - 36) * 0.3, wb.y + wb.height / 2);
await page.mouse.down();
await page.mouse.move(wb.x + 32 + (wb.width - 36) * 0.9, wb.y + wb.height / 2, { steps: 6 });
await page.mouse.up();
await page.waitForTimeout(500);
check((await banner.count()) === 1 && /width/.test(await banner.innerText()), "a range on the width panel filters the grid too");
await page.screenshot({ path: `${out}/2-width-range.png` });
await wplot.dblclick({ position: { x: 60, y: wb.height / 2 } });
await page.waitForTimeout(400);
check((await banner.count()) === 0, "a double-click on the panel shows all again");

console.log("browser errors:", errors);
check(errors.length === 0, "no browser errors");
console.log(`${results.filter(Boolean).length} of ${results.length} checks pass`);
await browser.close();
process.exit(results.every(Boolean) ? 0 : 1);

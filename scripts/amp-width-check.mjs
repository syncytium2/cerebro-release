// Drive the amplitude-against-width panel in Chrome (Tony, 2026-12-04: "amp (y) vs width (x) for the current series,
// and for all series"). Detects SERIES and OTHER_SERIES of one recording, then:
//   1. "this series" shows the series in view alone, whatever is ticked behind;
//   2. "all series" adds every other detected series of the cell;
//   3. a box dragged across it sets an amplitude and a width range together: the grid shows only the events inside
//      (each checked against the amplitude range), the distributions zoom to the same ranges, and the panel says how
//      many are in the box;
//   4. a double-click on it shows every event again.
// Screenshots to OUTDIR.
//
//   npx vite preview --port 4174      (in another terminal, after npm run build)
//   CEREBRO_URL=http://localhost:4174/ node scripts/amp-width-check.mjs RECORDING.dat OUTDIR [SERIES] [OTHER_SERIES]

import { mkdirSync } from "node:fs";
import { basename } from "node:path";
import { launchBrowser } from "./launch-browser.mjs";

const [dat, out, series = "1", other = "2"] = process.argv.slice(2);
const peakPA = undefined;
if (!dat || !out) {
  console.error("usage: node scripts/amp-width-check.mjs RECORDING.dat OUTDIR [SERIES] [OTHER_SERIES]");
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


const panel = (title) => page.locator(".viewer-panel").filter({ has: page.locator("strong", { hasText: new RegExp(`^${title}$`) }) });
const aw = panel("Amplitude against width");
const awText = async () => (await aw.locator(".viewer-title").innerText()).replace(/\s+/g, " ");
const banner = page.locator("[data-grid-filter]");
const cells = () => page.evaluate(() => [...document.querySelectorAll(".grid-hits button")].map((b) => b.getAttribute("aria-label")));
const amp = (label) => Math.abs(Number(/, (-?[\d.]+) pA,/.exec(label)[1]));

// the other series, detected too, then back to the first
const detectRow = async (n) => {
  await page.locator(".side table").first().locator("tbody tr").nth(Number(n) - 1).locator("button").click();
  await idle();
  if ((await page.getByRole("button", { name: "Detect this series" }).count()) > 0) {
    await page.getByRole("button", { name: "Detect this series" }).click();
    await idle();
  }
  await page.locator(".grid-wrap").waitFor({ timeout: 60000 });
  await page.waitForTimeout(500);
};
await detectRow(other);
const count = async () => Number(await aw.locator("[data-amp-width-count]").getAttribute("data-amp-width-count"));
const otherN = await count();
await detectRow(series);
const thisN = await count();
console.log("this series:", await awText(), "| other series alone:", otherN);
check((await aw.count()) === 1, "the panel is there, under the width distribution");
const ampMedianN = Number(/(\d+) values/.exec(await panel("Amplitude").locator(".viewer-title").innerText())?.[1]);
check(thisN > 0 && thisN === ampMedianN, `it counts the series' ${thisN} standing events, as the amplitude panel does (${ampMedianN})`);
await page.screenshot({ path: `${out}/1-this-series.png` });
await aw.locator(".viewer-panel, .dist-plot").first().screenshot({ path: `${out}/1-panel.png` }).catch(() => {});

// 2. every series
await aw.getByRole("button", { name: "all series" }).click();
await page.waitForTimeout(300);
const allN = await count();
console.log("all series:", await awText());
check(allN === thisN + otherN, `"all series" shows both detected series (${allN} = ${thisN} + ${otherN})`);
await aw.screenshot({ path: `${out}/2-all-series-panel.png` });
await aw.getByRole("button", { name: "this series" }).click();
await page.waitForTimeout(300);

// 3. a box over the lower-left part: small, narrow events
const plot = aw.locator(".dist-plot");
const b = await plot.boundingBox();
await page.mouse.move(b.x + 32 + (b.width - 36) * 0.05, b.y + 4 + (b.height - 19) * 0.45);
await page.mouse.down();
await page.mouse.move(b.x + 32 + (b.width - 36) * 0.6, b.y + 4 + (b.height - 19) * 0.95, { steps: 8 });
await page.mouse.up();
await page.waitForTimeout(500);
const ar = (await panel("Amplitude").locator(".dist-plot").getAttribute("data-range"))?.split(",").map(Number);
const wr = (await panel("Width").locator(".dist-plot").getAttribute("data-range"))?.split(",").map(Number);
console.log("box:", ar, wr, "|", await awText(), "|", (await banner.innerText().catch(() => "")).replace(/\s+/g, " "));
check(!!ar && !!wr && ar[1] > ar[0] && wr[1] > wr[0], "the box sets an amplitude range and a width range, and both distributions zoom to them");
const boxed = await count();
const shownN = Number(await banner.getAttribute("data-grid-filter"));
check(boxed > 0 && boxed === shownN, `the grid shows the ${shownN} events in the box, as the panel counts them (${boxed})`);
const labels = await cells();
const outside = labels.filter((l) => amp(l) < ar[0] - 0.5 || amp(l) > ar[1] + 0.5);
check(labels.length > 0 && outside.length === 0, `every event on the grid's page lies in the amplitude range (${labels.length} cells)`);
await page.screenshot({ path: `${out}/3-box.png` });

// turn down the grid's first page: those events turn orange on the panel and are counted as turned down
await page.getByRole("button", { name: "Show all" }).click().catch(() => {});
await plot.dblclick({ position: { x: 60, y: b.height / 2 } });
await page.waitForTimeout(300);
await page.getByRole("button", { name: /^Reject all \d+$/ }).click();
await page.waitForTimeout(500);
const downText = await awText();
console.log("after turning down a page:", downText);
check(/■ 25 turned down/.test(downText), "the 25 turned down are counted on the panel, in orange");
await aw.screenshot({ path: `${out}/4-turned-down-panel.png` });
const orange = await aw.locator("canvas").evaluate((c) => {
  const g = c.getContext("2d"); const d = g.getImageData(0, 0, c.width, c.height).data; let n = 0;
  for (let i = 0; i < d.length; i += 4) if (d[i] > 200 && d[i + 1] > 120 && d[i + 1] < 190 && d[i + 2] < 110) n++;
  return n;
});
check(orange > 20, `orange dots are drawn (${orange} orange pixels)`);

// 4. double-click shows all
await plot.dblclick({ position: { x: 60, y: b.height / 2 } });
await page.waitForTimeout(400);
check((await banner.count()) === 0 && /^Amplitude against width \d+ events/.test(await awText()), "a double-click on the panel shows every event again");

console.log("browser errors:", errors);
check(errors.length === 0, "no browser errors");
console.log(`${results.filter(Boolean).length} of ${results.length} checks pass`);
await browser.close();
process.exit(results.every(Boolean) ? 0 : 1);

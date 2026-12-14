// Drive the built app in Chrome on a recording that has several stored runs:
// load the runs file, merge the runs of each series into one list, look at the
// review grid with the runs marked, and join the series. Screenshots to OUTDIR.
//
//   npx vite preview --port 4173      (in another terminal, after npm run build)
//   node scripts/runs-check.mjs RECORDING.dat RUNS.json OUTDIR SERIES[,SERIES...] [--detect lp3.ibt] [--every-label] [--leave-out N,N]
//
// SERIES: the series to merge runs for, in order. --detect also runs the
// detector on each with that preset first, so its run is merged in too.
// --every-label takes series whatever their label; --leave-out unticks series
// on the Collector page. The recording and the runs stay on this machine.

import { mkdirSync, writeFileSync } from "node:fs";
import { launchBrowser } from "./launch-browser.mjs";

const args = process.argv.slice(2);
const opt = (name, hasValue = true) => {
  const i = args.indexOf(name);
  if (i < 0) return undefined;
  return hasValue ? args.splice(i, 2)[1] : (args.splice(i, 1), true);
};
const detect = opt("--detect");
const everyLabel = opt("--every-label", false);
const leaveOut = (opt("--leave-out") ?? "").split(",").filter(Boolean);
const [dat, runs, out, seriesArg] = args;
if (!dat || !runs || !out || !seriesArg) {
  console.error("usage: node scripts/runs-check.mjs RECORDING.dat RUNS.json OUTDIR SERIES[,SERIES...] [--detect lp3.ibt] [--every-label] [--leave-out N,N]");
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
await page.waitForSelector("text=label:", { timeout: 30000 });
if (everyLabel) await page.getByRole("button", { name: /^Every label/ }).click();
await page.waitForSelector("text=Go to detection", { timeout: 30000 });
for (const n of leaveOut) await page.locator(`input[aria-label="Use series ${n}"]`).uncheck();
for (const b of await page.getByRole("button", { name: "Same cell" }).all()) await b.click();
await page.locator('input[type="radio"]').first().check();
console.log("collector says:", await page.locator(".card .ready").allTextContents());
await page.screenshot({ path: `${out}/1-collector.png`, fullPage: true });
await page.getByRole("button", { name: "Go to detection" }).click();
while (await page.locator(".side .fold-toggle[aria-expanded=\"false\"]").count()) await page.locator(".side .fold-toggle[aria-expanded=\"false\"]").first().click(); // the folded sections, opened so their controls can be reached
await page.selectOption('select[aria-label="Preset"]', detect ?? "lp3.ibt");
await page.setInputFiles('input[aria-label="Runs file"]', runs);
await page.waitForSelector("text=stored runs");
console.log(await page.locator("p.sub").filter({ hasText: "stored runs" }).allTextContents());

for (const n of seriesArg.split(",")) {
  await page.getByRole("button", { name: `series ${n}`, exact: true }).click();
  await page.waitForFunction(() => !document.body.innerText.includes("Reading series"), null, { timeout: 120000 });
  if (detect) {
    await page.getByRole("button", { name: "Detect this series" }).click();
    await page.waitForFunction((k) => new RegExp(`series ${k}\\s*\\S+\\s*\\d+\\s*lp`).test(document.body.innerText.replace(/\n/g, " ")) || /this run/.test(document.body.innerText), n, { timeout: 300000 });
    await page.waitForSelector("text=this run", { timeout: 300000 });
  }
  console.log(`series ${n} runs:`, await page.locator("section.card").filter({ hasText: "Runs to compare" }).locator("tbody tr").allTextContents());
  await page.getByRole("button", { name: /^Merge / }).click();
  await page.waitForSelector("text=The list under review is the merge");
  console.log(`series ${n}:`, await page.locator("p.ready").filter({ hasText: "The list under review" }).allTextContents());
  await page.getByRole("button", { name: "Disputed", exact: true }).click();
  const grid = page.locator(".grid-wrap");
  await grid.scrollIntoViewIfNeeded();
  await page.waitForTimeout(500);
  await page.locator("section.card").filter({ hasText: "Review: series" }).screenshot({ path: `${out}/2-series${n}-disputed-first.png` });
}
await page.screenshot({ path: `${out}/3-detection.png`, fullPage: true });
console.log("series table:", (await page.locator("section.card table").first().locator("tbody tr").allTextContents()));

await page.getByRole("button", { name: "3 Join and save" }).click();
await page.waitForSelector("text=Events against time", { timeout: 30000 });
await page.waitForFunction(() => !/Cutting \d+ events|still to be cut/.test(document.body.innerText), null, { timeout: 300000 });
await page.waitForTimeout(500);
console.log("smart conc says:", await page.locator("p.ready").filter({ hasText: "from t = 0" }).allTextContents());
await page.screenshot({ path: `${out}/4-smartconc.png`, fullPage: true });
console.log("to be saved:", await page.locator("section.card ul li").allTextContents());
const save = page.getByRole("button", { name: /Save \d+ spike file/ });
if (await save.isEnabled()) {
  await save.click();
  await page.waitForSelector("text=Saved:", { timeout: 60000 });
  const files = await page.evaluate(async () => {
    const dir = await navigator.storage.getDirectory();
    const found = [];
    for await (const [name, handle] of dir.entries()) if (name.endsWith(".spikes.json")) found.push([name, await (await handle.getFile()).text()]);
    return found;
  });
  for (const [name, text] of files) {
    writeFileSync(`${out}/${name}`, text);
    const f = JSON.parse(text);
    console.log(`saved ${name}: n=${f.n} detection.preset=${f.detection.preset} series=${JSON.stringify(f.series.map((s) => ({ series: s.series, events: s.events, runs: s.runs })))}`);
  }
}
console.log("browser errors:", errors);
await browser.close();

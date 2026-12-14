// Drive "Continue review" in Chrome: a data folder with one recording and the
// spike file saved from it, the cell taken up again from the cell list, its
// review put back, the series confirmed, and the next revision saved. Then the
// new file is compared with the old one.
//
//   npx vite preview --port 4173      (in another terminal, after npm run build)
//   node scripts/resume-check.mjs RECORDING.dat SAVED.spikes.json OUTDIR
//
// As in library-check.mjs, the page is given the browser's private storage as
// the data folder. Nothing leaves this machine and the real folder is not touched.

import { mkdirSync, readFileSync } from "node:fs";
import { basename } from "node:path";
import { launchBrowser } from "./launch-browser.mjs";

const [dat, spikes, out] = process.argv.slice(2);
if (!dat || !spikes || !out) {
  console.error("usage: node scripts/resume-check.mjs RECORDING.dat SAVED.spikes.json OUTDIR");
  process.exit(2);
}
mkdirSync(out, { recursive: true });
const stem = basename(dat).replace(/\.dat$/i, "");
const before = JSON.parse(readFileSync(spikes, "utf8"));
const spikeName = basename(spikes);
const browser = await launchBrowser();
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
const errors = [];
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
page.on("pageerror", (e) => errors.push("page error: " + e.message));
await page.addInitScript(() => {
  window.showDirectoryPicker = () => navigator.storage.getDirectory();
});
await page.goto(process.env.CEREBRO_URL ?? "http://localhost:4173/");

await page.evaluate(() => {
  for (const id of ["seed-dat", "seed-spikes"]) {
    const i = document.createElement("input");
    i.type = "file";
    i.id = id;
    document.body.appendChild(i);
  }
});
await page.setInputFiles("#seed-dat", dat);
await page.setInputFiles("#seed-spikes", spikes);
await page.evaluate(async ({ cell, spikeName }) => {
  const root = await navigator.storage.getDirectory();
  for await (const name of root.keys()) await root.removeEntry(name, { recursive: true });
  const put = async (dir, name, file) => {
    const w = await (await dir.getFileHandle(name, { create: true })).createWritable();
    await w.write(file);
    await w.close();
  };
  const lp = await (await root.getDirectoryHandle("lp", { create: true })).getDirectoryHandle(cell.slice(0, 8), { create: true });
  await put(lp, `${cell}.dat`, document.querySelector("#seed-dat").files[0]);
  await put(await root.getDirectoryHandle("spikes", { create: true }), spikeName, document.querySelector("#seed-spikes").files[0]);
  indexedDB.deleteDatabase("cerebro");
}, { cell: stem, spikeName });
await page.reload();

await page.getByRole("button", { name: "Choose the data folder…" }).click();
const again = page.locator(`button[aria-label="Continue review of ${before.cell}"]`);
await again.waitFor({ timeout: 30000 });
console.log("cell list:", await page.locator(".library tbody tr").allTextContents());
await page.screenshot({ path: `${out}/1-cells.png` });
const t0 = Date.now();
await again.click();
await page.locator("[data-restored]").waitFor({ timeout: 600000 });
console.log(`review put back in ${Date.now() - t0} ms (${await page.locator("[data-restored]").getAttribute("data-restored")}):`, await page.locator("[data-restored]").textContent());
console.log("series:", await page.locator(".side table").first().locator("tbody tr").allTextContents());
console.log("settings:", (await page.locator(".side .fold-summary").allTextContents()).join(" | "));
await page.waitForFunction(() => !document.body.innerText.includes("Reading series"), null, { timeout: 120000 });
await page.waitForTimeout(800);
await page.screenshot({ path: `${out}/2-restored.png` });

// confirm each series as it stands, through to the join page
for (let i = 0; i < before.series.length + 1; i++) {
  const next = page.getByRole("button", { name: /(next series|join and save) ▶/ });
  if (!(await next.count())) break;
  const label = (await next.first().textContent()).trim();
  await next.first().click();
  await page.waitForTimeout(300);
  await page.waitForFunction(() => !document.body.innerText.includes("Reading series"), null, { timeout: 120000 });
  if (label.includes("join and save")) break;
}
await page.waitForSelector("text=Events against time", { timeout: 60000 });
const save = page.getByRole("button", { name: /Save \d+ spike file/ });
await save.click();
await page.waitForSelector("text=Saved:", { timeout: 60000 });
console.log(await page.locator("text=Saved:").allTextContents());
await page.screenshot({ path: `${out}/3-saved.png` });

const files = await page.evaluate(async () => {
  const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle("spikes");
  const out = {};
  for await (const [name, h] of dir.entries()) out[name] = await (await h.getFile()).text();
  return out;
});
console.log("spikes folder:", Object.keys(files).sort());
console.log("the file seeded is unchanged:", files[spikeName] === readFileSync(spikes, "utf8"));
const newest = Object.keys(files).filter((n) => n !== spikeName).sort().pop();
if (newest) {
  const after = JSON.parse(files[newest]);
  const same = after.n === before.n && after.times.every((t, i) => t === before.times[i]);
  console.log(`${newest}: revision ${after.revision}, ${after.n} events (was ${before.n}), times identical: ${same}, sha256 identical: ${after.sha256 === before.sha256}`);
  if (!same && after.n === before.n) console.log(`  largest difference between the two files' times: ${Math.max(...after.times.map((t, i) => Math.abs(t - before.times[i])))} s`);
  console.log(`  source: ${JSON.stringify(after.source.kind)} ${after.source.file}; series: ${JSON.stringify(after.series.map((s) => ({ series: s.series, events: s.events, offset_s: s.offset_s, runs: s.runs })))}`);
  console.log(`  was: ${JSON.stringify(before.series.map((s) => ({ series: s.series, events: s.events, offset_s: s.offset_s })))}; imaging ${JSON.stringify(after.timeZero.imaging?.map((x) => x.recording))} (was ${JSON.stringify(before.timeZero.imaging?.map((x) => x.recording))})`);
  console.log(`  review: ${JSON.stringify(after.review)}  (was ${JSON.stringify(before.review)})`);
  console.log(`  series confirmed: ${JSON.stringify(after.series.map((s) => s.confirmed))}; t = 0 series ${after.timeZero.series} (was ${before.timeZero.series}); excluded ${after.excluded.length} (was ${before.excluded.length})`);
  console.log(`  detection the same: ${JSON.stringify(after.detection) === JSON.stringify(before.detection)}; average the same: ${JSON.stringify(after.average?.times) === JSON.stringify(before.average?.times)}`);
} else {
  console.log("no new revision was written");
}
console.log("browser errors:", errors);
await browser.close();

// Drive each series' settings record in Chrome. Steps:
//   1. Take a saved cell up again with "Continue review".
//   2. Mark series 1's settings as checked, with a note.
//   3. Detect the last series again, so its run is logged and its check is taken back.
//   4. Confirm every series and save the next revision.
//   5. Read the new file: a record for each series, the check and note, the run,
//      the turned-down times, and the recording's SHA-256 (compared with Node's).
//   6. Take the new revision up again, to see that the check comes back and the
//      recorded times agree with the review put back.
//
//   npx vite preview --port 4174      (in another terminal, after npm run build)
//   CEREBRO_URL=http://localhost:4174/ node scripts/series-settings-check.mjs RECORDING.dat SAVED.spikes.json OUTDIR
//
// The page is given the browser's private storage as the data folder, as in resume-check.mjs. Nothing leaves
// this machine and the real folder is not touched.

import { createHash } from "node:crypto";
import { createReadStream, mkdirSync, readFileSync } from "node:fs";
import { basename } from "node:path";
import { launchBrowser } from "./launch-browser.mjs";

const [dat, spikes, out] = process.argv.slice(2);
if (!dat || !spikes || !out) {
  console.error("usage: node scripts/series-settings-check.mjs RECORDING.dat SAVED.spikes.json OUTDIR");
  process.exit(2);
}
mkdirSync(out, { recursive: true });
const stem = basename(dat).replace(/\.dat$/i, "");
const before = JSON.parse(readFileSync(spikes, "utf8"));
const spikeName = basename(spikes);
const NOTE = "peak 20: baseline noisy near 700 s";
const results = [];
const check = (ok, what) => {
  results.push(ok);
  console.log(`${ok ? "PASS" : "FAIL"}  ${what}`);
};
const datSha = await new Promise((resolve, reject) => {
  const h = createHash("sha256");
  createReadStream(dat).on("data", (d) => h.update(d)).on("end", () => resolve(h.digest("hex"))).on("error", reject);
});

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

async function continueReview() {
  const again = page.locator(`button[aria-label="Continue review of ${before.cell}"]`);
  // the first time the folder is chosen; after a reload the page may open the folder it remembers by itself
  const choose = page.getByRole("button", { name: "Choose the data folder…" });
  await Promise.race([again.waitFor({ timeout: 30000 }), choose.waitFor({ timeout: 30000 })]);
  if (!(await again.count())) await choose.click().catch(() => {});
  await again.waitFor({ timeout: 30000 });
  const row = (await page.locator(".library tbody tr").allTextContents()).find((t) => t.includes(before.cell)) ?? "";
  await again.click();
  await page.locator("[data-restored]").waitFor({ timeout: 600000 });
  await page.waitForFunction(() => !document.body.innerText.includes("Reading series"), null, { timeout: 120000 });
  await page.waitForTimeout(800);
  return { row, restored: await page.locator("[data-restored]").getAttribute("data-restored"), text: await page.locator("[data-restored]").textContent() };
}
const fold = (n) => page.locator(".fold", { has: page.locator(`[data-series-settings="${n}"]`) });
async function openFold(n) {
  const f = fold(n);
  if ((await f.locator(".fold-toggle").getAttribute("aria-expanded")) !== "true") await f.locator(".fold-toggle").click();
  return f;
}
const seriesButtons = page.locator(".side table").first().locator("tbody tr button");

// 1. the saved cell taken up again
const first = await continueReview();
console.log(`put back (${first.restored}): ${first.text}`);
check(first.restored === "ok", "the saved review is put back as the file recorded it");

// 2. series 1's settings checked, with a note
await seriesButtons.nth(0).click();
await page.waitForFunction(() => !document.body.innerText.includes("Reading series"), null, { timeout: 120000 });
const f1 = await openFold(before.series[0].series);
console.log("series 1 panel:", (await f1.locator(".series-settings").innerText()).split("\n").slice(0, 3).join(" | "));
check((await f1.locator(".settings-used tr").count()) === 13, "the panel lists all 13 settings the series was detected with");
await f1.getByRole("checkbox").check();
await f1.getByRole("textbox").fill(NOTE);
check((await f1.locator(".fold-sum").textContent()).includes("checked"), "the fold says the settings are checked");
await page.screenshot({ path: `${out}/1-series1-checked.png` });

// 3. the last series detected again: its run is logged, and a check on it would be taken back
const last = before.series.length - 1;
await seriesButtons.nth(last).click();
await page.waitForFunction(() => !document.body.innerText.includes("Reading series"), null, { timeout: 120000 });
const fl = await openFold(before.series[last].series);
await fl.getByRole("checkbox").check();
// a confirmed series' settings are locked: unlock them, as a person would, before detecting again
const unlock = page.getByRole("button", { name: `Unlock series ${before.series[last].series}` });
check((await unlock.count()) === 1 && (await page.getByRole("button", { name: "Detect this series" }).isDisabled()), "the confirmed series is locked until unlocked");
await unlock.click();
await page.getByRole("button", { name: "Detect this series" }).click();
await fold(before.series[last].series).locator(".detection-runs li").first().waitFor({ state: "attached", timeout: 600000 });
await page.waitForTimeout(500);
const flAgain = await openFold(before.series[last].series);
check(!(await flAgain.getByRole("checkbox").isChecked()), "detecting a series again takes its settings check back");
check((await flAgain.locator(".detection-runs li").count()) === 1, "the detection run is listed under the series");
await page.screenshot({ path: `${out}/2-last-detected-again.png` });

// 4. every series confirmed, then saved
await seriesButtons.nth(0).click();
await page.waitForFunction(() => !document.body.innerText.includes("Reading series"), null, { timeout: 120000 });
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
await page.getByRole("button", { name: /Save \d+ spike file/ }).click();
await page.waitForSelector("text=Saved:", { timeout: 120000 });
await page.screenshot({ path: `${out}/3-saved.png` });

// 5. what the new revision says
const files = await page.evaluate(async () => {
  const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle("spikes");
  const o = {};
  for await (const [name, h] of dir.entries()) o[name] = await (await h.getFile()).text();
  return o;
});
const newest = Object.keys(files).filter((n) => n !== spikeName).sort().pop();
check(!!newest && files[spikeName] === readFileSync(spikes, "utf8"), `a new revision was written (${newest}) and the old file is unchanged`);
const after = JSON.parse(files[newest]);
check(after.series.every((s) => s.record), "every series carries a record");
const r1 = after.series[0].record;
check(r1.settingsChecked?.by === "td" && r1.settingsChecked?.note === NOTE, `series ${after.series[0].series}: settings checked by td, with the note`);
check(r1.preset === before.detection.preset && JSON.stringify(r1.settings) === JSON.stringify(before.detection.settings), "series 1's record names the settings the file was detected with");
const rl = after.series[last].record;
check(rl.settingsChecked === null && rl.detections.length === 1 && rl.detections[0].events === rl.detected, `series ${after.series[last].series}: not checked, one run logged (${rl.detections[0]?.events} events)`);
const turnedDown = after.series.reduce((n, s) => n + s.record.rejected_s.length, 0);
const addedBy = after.series.reduce((n, s) => n + s.record.added_s.length, 0);
check(turnedDown === after.review.rejected && addedBy === after.review.added, `the times turned down and added (${turnedDown}, ${addedBy}) match the review's counts`);
check(after.source.sha256 === datSha, `the recording's SHA-256 is Node's (${datSha.slice(0, 12)}…)`);
console.log("series records:", JSON.stringify(after.series.map((s) => ({ series: s.series, events: s.events, detected: s.record.detected, rejected: s.record.rejected_s.length, added: s.record.added_s.length, checked: !!s.record.settingsChecked, runs: s.record.detections.length }))));

// 6. the new revision taken up again
await page.reload();
const second = await continueReview();
console.log(`cell list row: ${second.row}`);
check(/settings checked 1 of \d+ series/.test(second.row), "the cell list says how many series have their settings checked");
console.log(`put back (${second.restored}): ${second.text}`);
check(second.restored === "ok", "the new revision is put back, its recorded turned-down times agreeing");
await seriesButtons.nth(0).click();
await page.waitForFunction(() => !document.body.innerText.includes("Reading series"), null, { timeout: 120000 });
const f1b = await openFold(before.series[0].series);
check((await f1b.getByRole("checkbox").isChecked()) && (await f1b.getByRole("textbox").inputValue()) === NOTE, "series 1's check and note come back with the review");
check((await page.locator(".side table").first().innerText()).includes("settings ✓"), "the series table marks the series with checked settings");
await page.screenshot({ path: `${out}/4-taken-up-again.png` });

console.log("browser errors:", errors);
check(errors.length === 0, "no browser errors");
console.log(`${results.filter(Boolean).length} of ${results.length} checks pass`);
await browser.close();
process.exit(results.every(Boolean) ? 0 : 1);

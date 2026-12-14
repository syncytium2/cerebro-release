// Drive "Start every cell from these" in Chrome (ADR 171b): a recording opened from a data folder starts from lp3;
// tuned settings saved under a name are made the start; presets/start.r1.json is written; the next cell opened starts
// from them and the page says which file set them; the start file is not offered as settings.
//
//   npx vite preview --port 4173      (in another terminal, after npm run build)
//   node scripts/start-settings-check.mjs RECORDING.dat OUTDIR
//
// The data folder is the browser's private storage, with the recording copied to lp/<day>/. Nothing leaves this machine.

import { mkdirSync } from "node:fs";
import { basename } from "node:path";
import { launchBrowser } from "./launch-browser.mjs";

const [dat, out] = process.argv.slice(2);
if (!dat || !out) {
  console.error("usage: node scripts/start-settings-check.mjs RECORDING.dat OUTDIR");
  process.exit(2);
}
mkdirSync(out, { recursive: true });
const stem = basename(dat).replace(/\.dat$/i, "");
const browser = await launchBrowser();
const page = await browser.newPage({ viewport: { width: 1400, height: 1300 } });
const errors = [];
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
page.on("pageerror", (e) => errors.push("page error: " + e.message));
await page.addInitScript(() => {
  window.showDirectoryPicker = () => navigator.storage.getDirectory();
});
const url = process.env.CEREBRO_URL ?? "http://localhost:4173/";
await page.goto(url);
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

const fail = [];
const check = (ok, what) => (ok ? console.log("ok  ", what) : (fail.push(what), console.log("FAIL", what)));
const startLine = () => page.locator("span.sub", { hasText: /(Cells|Recordings) start from/ }).first().textContent();

async function openToDetection() {
  await page.locator(`button[aria-label="Open ${stem}"]`).click();
  // the recording read again: until then the page still shows the last one, and a choice made there is lost
  await page.locator(".todo li", { hasText: "confirm which series is t = 0" }).first().waitFor({ timeout: 60000 });
  for (const b of await page.getByRole("button", { name: "Same cell" }).all()) await b.click();
  await page.locator('input[type="radio"]').first().check();
  await page.getByRole("button", { name: "Go to detection" }).click();
  while (await page.locator('.side .fold-toggle[aria-expanded="false"]').count()) await page.locator('.side .fold-toggle[aria-expanded="false"]').first().click();
  await page.waitForFunction(() => !document.body.innerText.includes("Reading series"), null, { timeout: 120000 });
  await page.waitForSelector('input[aria-label="Peak threshold"]', { timeout: 30000 });
  await page.waitForFunction(() => document.querySelector('select[aria-label="Preset"]')?.value !== "", null, { timeout: 30000 });
}

await page.getByRole("button", { name: "Choose the data folder…" }).click();
await page.waitForSelector(`button[aria-label="Open ${stem}"]`, { timeout: 30000 });
await openToDetection();
const button = page.getByRole("button", { name: "Start every cell from these" });
check((await page.locator('select[aria-label="Preset"]').inputValue()) === "lp3.ibt", "with no start file the page starts from lp3");
check(/lp3 \(the app's own start\)/.test(await startLine()), `it says so: ${await startLine()}`);
check(await button.isDisabled(), "the button is off while lp3 is already the start");

await page.fill('input[aria-label="Peak threshold"]', "33");
check(await button.isDisabled(), "the button is off while values are typed over the preset");
check(/save them under a name first/.test(await button.getAttribute("title")), "and its title says to save them first");
await page.fill('input[aria-label="Name for the settings"]', "check tuned");
await page.getByRole("button", { name: "Save these settings" }).click();
await page.waitForSelector("text=is in the list above");
check(await button.isEnabled(), "once saved under a name, the button is on");
await button.click();
await page.waitForSelector("text=Every cell opened from now on starts from");
check(/check tuned \(presets\/start\.r1\.json, set \d{4}-\d\d-\d\d by td\)/.test(await startLine()), `the page names the new start: ${await startLine()}`);
await page.screenshot({ path: `${out}/1-start-set.png`, fullPage: true });

const written = await page.evaluate(async () => {
  const p = await (await navigator.storage.getDirectory()).getDirectoryHandle("presets");
  const names = [];
  for await (const n of p.keys()) names.push(n);
  return { names: names.sort(), start: JSON.parse(await (await (await p.getFileHandle("start.r1.json")).getFile()).text()) };
});
check(written.names.join() === "check-tuned.json,start.r1.json" || written.names.includes("start.r1.json"), `presets holds ${written.names.join(", ")}`);
check(written.start.preset.startsWith("folder:presets/") && written.start.name === "check tuned" && /^v\d+$/.test(written.start.version?.version ?? ""), "the start file names the settings, and carries the version");

// the next cell: open the list again and the same recording
await page.getByRole("button", { name: /^1 (Cells|Recordings)$/ }).click();
if (await page.getByRole("button", { name: /^Choose another (cell|recording)$/ }).count()) await page.getByRole("button", { name: /^Choose another (cell|recording)$/ }).click();
page.once("dialog", (d) => d.accept());
await openToDetection();
check((await page.locator('select[aria-label="Preset"]').inputValue()).startsWith("folder:presets/"), "the next cell opened starts from the new start");
check((await page.locator('input[aria-label="Peak threshold"]').inputValue()) === "33", "with its values");
const options = await page.locator('select[aria-label="Preset"] option').allTextContents();
check(!options.some((o) => /start\.r\d/.test(o)), "the start file is not offered as settings");
await page.screenshot({ path: `${out}/2-next-cell.png`, fullPage: true });

check(errors.length === 0, `no errors in the page${errors.length ? ": " + errors.join("; ") : ""}`);
await browser.close();
process.exit(fail.length ? 1 : 0);

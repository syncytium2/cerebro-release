// Drive the cell list in Chrome: a data folder with one recording and its runs
// file, opened by cell name, merged, settings and spike file saved back into
// the folder, and the folder remembered on the next visit.
//
//   npx vite preview --port 4173      (in another terminal, after npm run build)
//   node scripts/library-check.mjs RECORDING.dat RUNS.json OUTDIR [--plain]
//
// A browser's folder dialog cannot be driven, so the page is given the
// browser's private storage as the data folder, with the recording copied to
// lp/<day>/ and the runs file to runs/ inside it. Nothing leaves this machine.
// --plain: a folder of recordings instead (ADR 37ed): the recording two folders
// down, at recordings/<day>/, a copy of it at old/ (a name found twice), and the
// runs file at cerebro/runs/; everything saved must land under cerebro/.

import { mkdirSync } from "node:fs";
import { basename } from "node:path";
import { launchBrowser } from "./launch-browser.mjs";

const plain = process.argv.includes("--plain");
const [dat, runs, out] = process.argv.slice(2).filter((a) => a !== "--plain");
if (!dat || !runs || !out) {
  console.error("usage: node scripts/library-check.mjs RECORDING.dat RUNS.json OUTDIR");
  process.exit(2);
}
mkdirSync(out, { recursive: true });
const stem = basename(dat).replace(/\.dat$/i, "");
const browser = await launchBrowser();
const page = await browser.newPage({ viewport: { width: 1250, height: 1400 } });
const errors = [];
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
page.on("pageerror", (e) => errors.push("page error: " + e.message));
await page.addInitScript(() => {
  window.showDirectoryPicker = () => navigator.storage.getDirectory();
});
const url = process.env.CEREBRO_URL ?? "http://localhost:4173/";
await page.goto(url);

// build the data folder in the browser's private storage
await page.evaluate(() => {
  for (const id of ["seed-dat", "seed-runs"]) {
    const i = document.createElement("input");
    i.type = "file";
    i.id = id;
    document.body.appendChild(i);
  }
});
await page.setInputFiles("#seed-dat", dat);
await page.setInputFiles("#seed-runs", runs);
await page.evaluate(async ({ cell, plain }) => {
  const root = await navigator.storage.getDirectory();
  for await (const name of root.keys()) await root.removeEntry(name, { recursive: true });
  const put = async (dir, name, file) => {
    const w = await (await dir.getFileHandle(name, { create: true })).createWritable();
    await w.write(file);
    await w.close();
  };
  const dat = document.querySelector("#seed-dat").files[0];
  const runs = document.querySelector("#seed-runs").files[0];
  if (plain) {
    const recs = await (await root.getDirectoryHandle("recordings", { create: true })).getDirectoryHandle(cell.slice(0, 8), { create: true });
    await put(recs, `${cell}.dat`, dat);
    await put(await root.getDirectoryHandle("old", { create: true }), `${cell}.dat`, dat);
    await put(await (await root.getDirectoryHandle("cerebro", { create: true })).getDirectoryHandle("runs", { create: true }), `${cell}.runs.json`, runs);
  } else {
    const lp = await (await root.getDirectoryHandle("lp", { create: true })).getDirectoryHandle(cell.slice(0, 8), { create: true });
    await put(lp, `${cell}.dat`, dat);
    await put(await root.getDirectoryHandle("runs", { create: true }), `${cell}.runs.json`, runs);
  }
  indexedDB.deleteDatabase("cerebro");
}, { cell: stem, plain });
await page.reload();

await page.getByRole("button", { name: "Choose the data folder…" }).click();
await page.waitForSelector(`button[aria-label="Open ${stem}"]`, { timeout: 30000 });
// what each recording holds, read from its header after the list is up
await page.waitForFunction(() => { const e = document.querySelector("[data-holds-read]"); const [a, b] = (e?.getAttribute("data-holds-read") ?? "0/1").split("/"); return a === b; }, null, { timeout: 30000 });
const holdsProblems = await page.locator("[data-holds-problem]").allTextContents();
console.log("what the recording holds:", await page.locator(".library [data-holds] summary").allTextContents(), holdsProblems.length ? `| PROBLEMS: ${holdsProblems.join("; ")}` : "");
await page.locator(".library [data-holds] summary").first().click();
console.log("its series:", await page.locator(".library [data-holds] li").allTextContents());
await page.screenshot({ path: `${out}/0-holds.png` });
if (holdsProblems.length) process.exitCode = 1;
console.log("cell list:", await page.locator(".library tbody tr").allTextContents());
console.log("folder notes:", await page.locator("[data-folder-layout], [data-folder-dups]").allTextContents());
await page.screenshot({ path: `${out}/1-cells.png` });
await page.locator(`button[aria-label="Open ${stem}"]`).click();
await page.waitForSelector("text=Go to detection", { timeout: 30000 });
for (const b of await page.getByRole("button", { name: "Same cell" }).all()) await b.click();
await page.locator('input[type="radio"]').first().check();
await page.getByRole("button", { name: "Go to detection" }).click();
while (await page.locator(".side .fold-toggle[aria-expanded=\"false\"]").count()) await page.locator(".side .fold-toggle[aria-expanded=\"false\"]").first().click(); // the folded sections, opened so their controls can be reached
await page.waitForFunction(() => !document.body.innerText.includes("Reading series"), null, { timeout: 120000 });
await page.waitForSelector('input[aria-label="Peak threshold"]', { timeout: 30000 });
console.log("preset chosen:", await page.locator('select[aria-label="Preset"]').inputValue(), "| reviewer:", await page.locator('input[aria-label="Reviewer"]').count());
console.log("runs:", await page.locator("section.card").filter({ hasText: "Runs to compare" }).locator("p.sub, p.flag").first().allTextContents());
console.log("runs of the series:", await page.locator("section.card").filter({ hasText: "Runs to compare" }).locator("tbody tr").allTextContents());
await page.getByRole("button", { name: /^Merge / }).click();
await page.waitForSelector("text=The list under review is the merge");
console.log(await page.locator("p.ready").filter({ hasText: "The list under review" }).allTextContents());
console.log("reviewer starts as:", await page.locator('input[aria-label="Reviewer"]').inputValue());

await page.fill('input[aria-label="Peak threshold"]', "33");
await page.fill('input[aria-label="Name for the settings"]', "check tuned");
await page.getByRole("button", { name: "Save these settings" }).click();
await page.waitForSelector("text=is in the list above");
console.log(await page.locator("p.ready").filter({ hasText: "Saved" }).allTextContents());
console.log("preset list now ends with:", (await page.locator('select[aria-label="Preset"] option').allTextContents()).slice(-2), "| chosen:", await page.locator('select[aria-label="Preset"]').inputValue());
await page.screenshot({ path: `${out}/2-detection.png`, fullPage: true });

await page.getByRole("button", { name: "3 Join and save" }).click();
await page.waitForSelector("text=Events against time", { timeout: 30000 });
const save = page.getByRole("button", { name: /Save \d+ spike file/ });
console.log("save button:", await save.textContent());
await save.click();
await page.waitForSelector("text=Saved:", { timeout: 60000 });
console.log(await page.locator("text=Saved:").allTextContents());
// saving again with nothing changed must write nothing
await save.click();
await page.waitForSelector("text=nothing written", { timeout: 60000 });
console.log(await page.locator("text=Saved:").allTextContents());
// after a change (the last series left out or put back, or an event turned down) it must be the next revision, not a replacement
await page.getByRole("button", { name: /◀ Detection/ }).first().click();
await page.locator(".grid-hits button").nth(0).click();
await page.getByRole("button", { name: "3 Join and save" }).click();
await save.click();
await page.waitForFunction(() => /Saved: \S+\.r2\./.test(document.body.innerText), null, { timeout: 60000 });
console.log(await page.locator("text=Saved:").allTextContents());

const listing = await page.evaluate(async () => {
  const root = await navigator.storage.getDirectory();
  const found = [];
  const walk = async (dir, prefix) => {
    for await (const [name, h] of dir.entries()) {
      if (h.kind === "directory") await walk(h, `${prefix}${name}/`);
      else found.push(`${prefix}${name} (${(await h.getFile()).size} bytes)`);
    }
  };
  await walk(root, "");
  return found.sort();
});
console.log("the data folder now holds:", listing);
if (plain) {
  const outside = listing.filter((f) => !f.startsWith("cerebro/") && !/\.dat /.test(f));
  if (outside.length) {
    console.error("FAIL: saved outside cerebro/:", outside);
    process.exitCode = 1;
  }
}

// the next visit: the folder is remembered and the cell shows its spike file
await page.reload();
await page.waitForSelector(`button[aria-label="Open ${stem}"]`, { timeout: 30000 });
await page.waitForFunction(() => /r2, \d+ events/.test(document.body.innerText), null, { timeout: 30000 });
console.log("after a reload, without choosing the folder again:", await page.locator(".library tbody tr").allTextContents());
await page.screenshot({ path: `${out}/3-cells-after.png` });
console.log("browser errors:", errors);
await browser.close();

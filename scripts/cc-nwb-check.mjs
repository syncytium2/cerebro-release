// Drives the current-clamp page (cc.html) in Chrome on real NWB files, the way a person meets an unfamiliar set:
// open, look at what is flagged, choose how to read each flagged record, analyse, look at each record and its AP.
//
//   node scripts/cc-nwb-check.mjs OUTDIR READING FILE.nwb...
//
// READING is what is chosen for every record that contradicts itself: one of the page's readings ("file",
// "stored mV, pA", "file V, stored pA", "stored mV, file A") or "leave out". Records that do not contradict
// themselves are read as the file says. Prints, per record, the flags and notes shown and the first AP's numbers, and
// saves a picture of each record, its AP and the tables. Fails on a page error or a record the page could not read.
// Needs `npm run build` and `npx vite preview --port PORT`; CEREBRO_URL gives the address (default
// http://localhost:4173/).

import { mkdirSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { launchBrowser } from "./launch-browser.mjs";

const [out, reading, ...files] = process.argv.slice(2);
if (!out || !reading || !files.length) {
  console.error("usage: node scripts/cc-nwb-check.mjs OUTDIR READING FILE.nwb...");
  process.exit(2);
}
mkdirSync(out, { recursive: true });
const url = (process.env.CEREBRO_URL ?? "http://localhost:4173/") + "cc.html";
const browser = await launchBrowser();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
const fail = (why) => { console.error(`FAIL: ${why}`); process.exitCode = 1; };
const shot = (name) => page.screenshot({ path: `${out}/${name}.png`, fullPage: true });
const log = [];
const say = (s) => (console.log(s), log.push(s));

await page.goto(url);
const t0 = Date.now();
await page.setInputFiles('input[aria-label="Choose files"]', files);
await page.waitForFunction(() => document.querySelectorAll(".rec button").length > 0 || document.querySelector(".side .flag"), null, { timeout: 600_000 });
await page.waitForFunction(() => !/Reading|Loading/.test(document.querySelector(".side")?.textContent ?? ""), null, { timeout: 600_000 });
say(`opened ${files.length} files in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
for (const p of await page.locator(".side p.flag:not(.sub)").allTextContents()) (say(`problem: ${p}`), fail(`could not read: ${p}`));
const names = await page.locator(".rec button").allTextContents();
await shot("0-opened");

// choose a reading for each record that contradicts itself, then a preset, then analyse
for (let i = 0; i < names.length; i++) {
  await page.locator(".rec button").nth(i).click();
  if (await page.getByText("Read as:").count()) await page.locator("li", { hasText: "Read as:" }).locator("select").selectOption(reading);
}
await page.selectOption('select[aria-label="Settings preset"]', "Lab, other cells (2 V/s)");
await page.getByRole("button", { name: "Analyse all records" }).click();
await page.waitForTimeout(500);

for (const [i, n] of names.entries()) {
  const tag = String(i + 1).padStart(2, "0");
  await page.locator(".rec button").nth(i).click();
  await page.waitForTimeout(200);
  const title = await page.locator(".rec").nth(i).getAttribute("title");
  const red = await page.locator("ul.todo li.bad").allTextContents();
  const notes = await page.locator('ul[aria-label="Notes on the file"] li').allTextContents();
  say(`\n${n}`);
  for (const r of [...new Set(red)]) say(`  red: ${r}`);
  for (const r of notes) say(`  note: ${r}`);
  if (title && !red.length) say(`  hover: ${title.split("\n").join(" | ")}`);
  await shot(`${tag}-${n.slice(0, 40)}-record`);
  if (await page.getByRole("button", { name: "Zoom to AP" }).count()) {
    await page.getByRole("button", { name: "Zoom to AP" }).click();
    await page.waitForTimeout(200);
    const legend = await page.locator("p.legend").first().textContent().catch(() => "");
    say(`  AP: ${legend}`);
    await shot(`${tag}-${n.slice(0, 40)}-ap`);
    await page.locator('canvas[aria-label="membrane potential"]').dblclick();
  } else say("  no AP to zoom to");
}

const rows = await page.$$eval('[data-table="ap"] .ccres table tr', (trs) => trs.map((tr) => [...tr.children].map((c) => c.textContent).join(" | ")));
say("\nAP table:");
for (const r of rows) say(`  ${r}`);
const qrows = await page.$$eval('[data-table="qc"] .ccres table tr', (trs) => trs.map((tr) => [...tr.children].map((c) => c.textContent).join(" | ")));
say("QC table:");
for (const r of qrows) say(`  ${r}`);
await page.getByRole("tab", { name: /^Summary/ }).click().catch(() => {});
await shot("zz-summary");

await browser.close();
if (errors.length) fail("page errors:\n  " + errors.join("\n  "));
writeFileSync(`${out}/log.txt`, [`files: ${files.map((f) => basename(f)).join(", ")}`, `reading for flagged records: ${reading}`, ...log, ...errors.map((e) => `page error: ${e}`)].join("\n") + "\n");
console.log(`pictures and log in ${out}`);

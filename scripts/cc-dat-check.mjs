// Drives the current-clamp page (cc.html) in Chrome on PatchMaster bundles: opens the .dat files, lists the records
// (one per current-clamp series, src/core/hekaSweeps.ts) and what was left out, analyses them with a lab preset, and
// saves pictures of the record view and the tables.
//
//   node scripts/cc-dat-check.mjs OUTDIR FILE.dat... [--preset NAME]
//
// Needs `npm run build` and `npx vite preview --port PORT`; CEREBRO_URL gives the address (default
// http://localhost:4173/).

import { mkdirSync, writeFileSync } from "node:fs";
import { launchBrowser } from "./launch-browser.mjs";
import { toolVersion } from "./toolVersion.ts";

const v = toolVersion();
const line = `cc-dat-check, cerebro ${v.version ?? "version unknown"}, ${v.versionDate ?? "date unknown"} (born ${v.born ?? "unknown"})`;
if (process.argv.includes("--version")) {
  console.log(line);
  process.exit(0);
}
const args = process.argv.slice(2);
const pi = args.indexOf("--preset");
const preset = pi >= 0 ? args.splice(pi, 2)[1] : "Lab, GnRH (1 V/s)";
const [out, ...dats] = args;
if (!out || !dats.length) {
  console.error("usage: node scripts/cc-dat-check.mjs OUTDIR FILE.dat... [--preset NAME]");
  process.exit(2);
}
mkdirSync(out, { recursive: true });
console.log(line);
const url = (process.env.CEREBRO_URL ?? "http://localhost:4173/") + "cc.html";
const browser = await launchBrowser();
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
const shot = (name) => page.screenshot({ path: `${out}/${name}.png` });
const fail = (why) => { console.error(`FAIL: ${why}`); process.exitCode = 1; };

await page.goto(url);
await page.setInputFiles('input[aria-label="Choose files"]', dats);
await page.locator('canvas[aria-label="membrane potential"]').waitFor({ state: "visible", timeout: 120000 });
await shot("1-opened");
const records = await page.locator(".rec button").allTextContents();
console.log(`${records.length} records: ${records.join(", ")}`);
if (!records.length) fail("no records listed");
const red = await page.locator(".rec button.bad").allTextContents();
console.log(`red on opening (flagged; hover in the page for why): ${red.join(", ") || "none"}`);
const problems = await page.locator("p.flag").allTextContents();
console.log(`problems opening files: ${problems.length}${problems.length ? `\n  ${problems.slice(0, 10).join("\n  ")}` : ""}`);
await page.selectOption('select[aria-label="Settings preset"]', preset);
await page.getByRole("button", { name: "Analyse all records" }).click();
await page.waitForSelector(".ccres table", { timeout: 120000 });
await shot("2-analysed");
const ap = await page.$$eval('[data-table="ap"] .ccres table tr', (trs) => trs.map((tr) => [...tr.children].map((c) => c.textContent)));
writeFileSync(`${out}/ap-table.tsv`, `# ${line}\n` + ap.map((r) => r.join("\t")).join("\n") + "\n");
console.log(`AP table: ${ap.length - 1} rows\n  ${ap.slice(0, 6).map((r) => r.join(" | ")).join("\n  ")}`);
if (await page.getByRole("button", { name: "Zoom to AP" }).count()) {
  await page.getByRole("button", { name: "Zoom to AP" }).first().click();
  await shot("3-ap");
}
if (errors.length) fail(`page errors:\n  ${errors.join("\n  ")}`);
await browser.close();

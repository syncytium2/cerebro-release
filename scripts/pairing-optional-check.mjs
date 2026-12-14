// Drives optional pairing in Chrome (ADR 98fb): with no table, with a start table chosen by hand, and with a
// row that does not pair.
//
//   npx vite preview --port 4173      (in another terminal, after npm run build or npm run build:public)
//   node scripts/pairing-optional-check.mjs RECORDING.dat OUTDIR SERIES "YYYY-MM-DD HH:MM:SS"
//
// SERIES and the time are a series of the recording and a time within 6 s of its start (the cells page shows the
// starts). The script writes two small tables into OUTDIR and chooses them on the cells page as a person would. It
// prints what the page says and exits 1 when something expected is missing. CEREBRO_URL names another address.

import { mkdirSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { launchBrowser } from "./launch-browser.mjs";
import { toolVersion } from "./toolVersion.ts";

const v = toolVersion();
const line = `pairing-optional-check ${v.version ?? "version unknown"}, ${v.versionDate ?? "date unknown"} (born ${v.born ?? "unknown"})`;
if (process.argv.includes("--version")) {
  console.log(line);
  process.exit(0);
}
const [dat, out, series, start] = process.argv.slice(2);
if (!dat || !out || !series || !start) {
  console.error('usage: node scripts/pairing-optional-check.mjs RECORDING.dat OUTDIR SERIES "YYYY-MM-DD HH:MM:SS"');
  process.exit(2);
}
console.log(line);
mkdirSync(out, { recursive: true });
const stem = basename(dat).replace(/\.dat$/i, "");
const good = join(out, "starts.tsv");
writeFileSync(good, `name\tstart\nvideo_A\t${start}\n`);
const late = new Date(Date.parse(start.replace(" ", "T") + "Z") + 60000).toISOString().slice(0, 19).replace("T", " ");
const bad = join(out, "starts-late.csv");
writeFileSync(bad, `file,start,recording\nvideo_late,${late},${stem}.dat\n`);
const notOne = join(out, "not-a-table.tsv");
writeFileSync(notOne, "a\tb\n1\t2\n");

const failures = [];
const expect = (what, ok) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures.push(what);
};

const browser = await launchBrowser();
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
const errors = [];
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
page.on("pageerror", (e) => errors.push("page error: " + e.message));
const text = () => page.evaluate(() => document.body.innerText);
const source = () => page.locator("[data-pairing]").getAttribute("data-pairing");

await page.goto(process.env.CEREBRO_URL ?? "http://localhost:4173/");
const atStart = await source();
console.log("pairing at the start:", atStart, "|", (await page.locator("[data-pairing]").innerText()).slice(0, 110));
await page.setInputFiles('input[type="file"][accept=".dat"]', dat);
await page.getByRole("button", { name: /Go to detection/ }).waitFor({ timeout: 30000 });
if (atStart === "none") {
  expect("with no table, the cells page asks for the series of each cell and t = 0, and does not speak of imaging", (await text()).includes("tick the series that belong to it and confirm which one is t = 0") && !/imaging/i.test(await page.locator("main, body").first().innerText()));
  await page.screenshot({ path: `${out}/01-no-table.png` });
}

// a table that is not one is refused, and says why
await page.setInputFiles('input[aria-label="Pairing table"]', notOne);
await page.waitForTimeout(300);
expect("a file that is not a pairing table is refused with the reason", (await text()).includes("needs the columns name (or file) and start"));
expect("and the pairing in use is unchanged", (await source()) === atStart);

// a start table chosen by hand
await page.setInputFiles('input[aria-label="Pairing table"]', good);
await page.waitForFunction(() => document.querySelector("[data-pairing]")?.getAttribute("data-pairing") === "chosen by hand");
const row = page.locator("tr", { hasText: "video_A started with this series" });
expect("the table is in use, chosen by hand", (await text()).includes("Pairing: starts.tsv (chosen by hand), 1 start time"));
expect(`video_A is paired with one series`, (await row.count()) === 1);
const rowText = (await row.count()) ? (await row.first().innerText()).replace(/\s+/g, " ") : "";
console.log("  the row:", rowText.slice(0, 160));
expect(`that series is series ${series}`, new RegExp(`^\\s*${series}\\s`).test(rowText));
expect("t = 0 is proposed there", /proposed|t = 0/.test(rowText));
await page.screenshot({ path: `${out}/02-start-table.png` });

// a row that names this recording and does not pair says why
await page.setInputFiles('input[aria-label="Pairing table"]', bad);
await page.waitForSelector("[data-unpaired]");
const why = await page.locator("[data-unpaired]").innerText();
console.log("  unpaired:", why);
expect("a row that does not pair says why", why.includes("video_late") && why.includes("no series started within 6 s"));
await page.screenshot({ path: `${out}/03-unpaired.png` });

// back to the good table, then on to the join page: what the saved file will say
await page.setInputFiles('input[aria-label="Pairing table"]', good);
await page.waitForFunction(() => !document.querySelector("[data-unpaired]"));
for (const b of await page.getByRole("button", { name: "Same cell" }).all()) await b.click();
await row.first().locator('input[type="radio"]').check();
await page.getByRole("button", { name: /Go to detection/ }).click();
await page.getByRole("button", { name: "Detect every series" }).click();
await page.waitForFunction(() => /(\d+) of \1 series detected/.test(document.body.innerText), null, { timeout: 600000 });
await page.getByRole("button", { name: "3 Join and save" }).click();
await page.waitForTimeout(800);
const says = (await text()).split("\n").find((l) => l.includes("video_A")) ?? "";
console.log("  the save page:", says.slice(0, 260));
expect("the save page says the file will be on video_A's clock", says.includes(`video_A started with series ${series}, which is t = 0`));
await page.screenshot({ path: `${out}/04-join.png` });

// stop using it
await page.getByRole("button", { name: /^1 (Cells|Recordings)$/ }).click();
await page.getByRole("button", { name: "Stop using it" }).click();
await page.waitForTimeout(300);
expect("'Stop using it' goes back to the pairing the page started with", (await source()) === atStart);

console.log(errors.length ? `console errors:\n  ${errors.join("\n  ")}` : "no console errors");
if (errors.length) failures.push("console errors");
await browser.close();
if (failures.length) {
  console.log(`FAILED: ${failures.length}`);
  process.exit(1);
}
console.log("all as expected");

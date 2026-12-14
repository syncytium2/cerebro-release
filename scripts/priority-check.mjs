// Drive the priority list and its reminder in Chrome (ADR 705a). The data folder holds one recording and a spike
// file saved from it. The cell list is read three times:
//   1. with no tables/ folder: the built-in list, said to be undated;
//   2. with tables/priority.r1.txt made before the spike file: marked due, the cell named as saved since;
//   3. with tables/priority.r2.txt made after it: current, and r2's names used rather than r1's.
//
//   npx vite preview --port 4174      (in another terminal, after npm run build)
//   CEREBRO_URL=http://localhost:4174/ node scripts/priority-check.mjs RECORDING.dat SAVED.spikes.json OUTDIR
//
// The page is given the browser's private storage as the data folder. Nothing leaves this machine and the real
// folder is not touched.

import { mkdirSync, readFileSync } from "node:fs";
import { basename } from "node:path";
import { launchBrowser } from "./launch-browser.mjs";

const [dat, spikes, out] = process.argv.slice(2);
if (!dat || !spikes || !out) {
  console.error("usage: node scripts/priority-check.mjs RECORDING.dat SAVED.spikes.json OUTDIR");
  process.exit(2);
}
mkdirSync(out, { recursive: true });
const stem = basename(dat).replace(/\.dat$/i, "");
const saved = JSON.parse(readFileSync(spikes, "utf8"));
const created = Date.parse(saved.provenance.created);
const before = new Date(created - 3600e3).toISOString();
const after = new Date(created + 3600e3).toISOString();
const results = [];
const check = (ok, what) => {
  results.push(ok);
  console.log(`${ok ? "PASS" : "FAIL"}  ${what}`);
};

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
await page.evaluate(async ({ cell, name }) => {
  const root = await navigator.storage.getDirectory();
  for await (const n of root.keys()) await root.removeEntry(n, { recursive: true });
  const put = async (dir, n, file) => {
    const w = await (await dir.getFileHandle(n, { create: true })).createWritable();
    await w.write(file);
    await w.close();
  };
  const lp = await (await root.getDirectoryHandle("lp", { create: true })).getDirectoryHandle(cell.slice(0, 8), { create: true });
  await put(lp, `${cell}.dat`, document.querySelector("#seed-dat").files[0]);
  await put(await root.getDirectoryHandle("spikes", { create: true }), name, document.querySelector("#seed-spikes").files[0]);
  indexedDB.deleteDatabase("cerebro");
}, { cell: stem, name: basename(spikes) });
await page.reload();

const putList = (name, text) => page.evaluate(async ({ name, text }) => {
  const t = await (await navigator.storage.getDirectory()).getDirectoryHandle("tables", { create: true });
  const w = await (await t.getFileHandle(name, { create: true })).createWritable();
  await w.write(text);
  await w.close();
}, { name, text });
const reminder = page.locator("[data-tables-reminder]");
const row = () => page.locator(".library tbody tr", { hasText: stem }).first().innerText();
async function listAgain() {
  await page.getByRole("button", { name: "List again" }).click();
  await page.waitForTimeout(800);
}

// 1. no tables/ folder
await page.getByRole("button", { name: "Choose the data folder…" }).click();
await reminder.waitFor({ timeout: 30000 });
await page.waitForTimeout(800);
console.log("1:", await reminder.innerText());
check((await reminder.getAttribute("data-tables-reminder")) === "undated" && /built into the app/.test(await reminder.innerText()), "with no list in the folder, the built-in one is used and said to be undated");

// 2. a list made before the spike file was saved
await putList("priority.r1.txt", `# cerebro priority list r1: names only, never why\n# made ${before}\n# by check\n${stem}\n`);
await listAgain();
await page.waitForFunction(() => document.querySelector("[data-tables-reminder]")?.getAttribute("data-tables-reminder") === "due", null, { timeout: 30000 });
console.log("2:", await reminder.innerText());
check(/1 cell saved since/.test(await reminder.innerText()) && (await reminder.innerText()).includes(saved.cell), `made before the save, it is due and names ${saved.cell}`);
check(/tables\/priority\.r1\.txt/.test(await reminder.innerText()), "it says which file the list is");
check((await row()).includes("priority"), "the cell named in the list is marked as priority");
await page.screenshot({ path: `${out}/1-due.png` });

// 3. a newer list, made after the save, without the cell
await putList("priority.r2.txt", `# cerebro priority list r2: names only, never why\n# made ${after}\n# by check\nsomething-else\n`);
await listAgain();
await page.waitForFunction(() => document.querySelector("[data-tables-reminder]")?.getAttribute("data-tables-reminder") === "current", null, { timeout: 30000 });
console.log("3:", await reminder.innerText());
check(/priority\.r2\.txt/.test(await reminder.innerText()) && /No cell saved since/.test(await reminder.innerText()), "the newest list is used, and nothing was saved since");
check(!(await row()).includes("priority"), "the cell no longer in the list is no longer marked");
await page.screenshot({ path: `${out}/2-current.png` });

console.log("browser errors:", errors);
check(errors.length === 0, "no browser errors");
console.log(`${results.filter(Boolean).length} of ${results.length} checks pass`);
await browser.close();
process.exit(results.every(Boolean) ? 0 : 1);

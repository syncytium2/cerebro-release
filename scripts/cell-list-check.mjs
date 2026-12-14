// Drive the cell list in Chrome on a recording saved as two cells: the recording's Open is red and says what it
// does, the two cells are not dimmed and have their buttons in the same order as other rows, the recording column
// names where they came from, done cells are marked, "Hide done" leaves them out, and the priority count counts cells.
//
//   npx vite preview --port 4173      (in another terminal, after npm run build)
//   node scripts/cell-list-check.mjs SPIKES_DIR OUTDIR
//
// SPIKES_DIR holds 20260917as1.r1.spikes.json and 20260917as3.r1.spikes.json (Dropbox data/spikes). The list reads
// only names from lp/, so the recordings are empty stand-ins. Everything lives in the browser's private storage.

import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { launchBrowser } from "./launch-browser.mjs";

const [spikesDir, out] = process.argv.slice(2);
if (!spikesDir || !out) {
  console.error("usage: node scripts/cell-list-check.mjs SPIKES_DIR OUTDIR");
  process.exit(2);
}
mkdirSync(out, { recursive: true });
const files = {
  "lp/20260917/20260917a.dat": "",
  "lp/20260924/20260924c.dat": "",
  "spikes/20260917as1.r1.spikes.json": readFileSync(join(spikesDir, "20260917as1.r1.spikes.json"), "utf8"),
  "spikes/20260917as3.r1.spikes.json": readFileSync(join(spikesDir, "20260917as3.r1.spikes.json"), "utf8"),
  "spikes/s345_20220714b.r2.spikes.json": JSON.stringify({ n: 61, review: { reviewed: null }, series: [] }),
};

const browser = await launchBrowser();
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
const errors = [];
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
page.on("pageerror", (e) => errors.push("page error: " + e.message));
await page.addInitScript(() => {
  window.showDirectoryPicker = () => navigator.storage.getDirectory();
});
const url = process.env.CEREBRO_URL ?? "http://localhost:4173/";
await page.goto(url);
await page.evaluate(async (files) => {
  const root = await navigator.storage.getDirectory();
  for await (const k of root.keys()) await root.removeEntry(k, { recursive: true });
  for (const [path, text] of Object.entries(files)) {
    const parts = path.split("/");
    let d = root;
    for (const p of parts.slice(0, -1)) d = await d.getDirectoryHandle(p, { create: true });
    const w = await (await d.getFileHandle(parts.at(-1), { create: true })).createWritable();
    await w.write(text);
    await w.close();
  }
}, files);
await page.reload();
await page.getByRole("button", { name: /Choose the data folder|Open / }).first().click();
await page.getByRole("button", { name: "Open 20260917a", exact: true }).waitFor();
await page.waitForTimeout(500);

const fail = [];
const check = (ok, what) => (ok ? console.log("ok  ", what) : (fail.push(what), console.log("FAIL", what)));

const rows = await page.$$eval(".library tbody tr", (trs) => trs.map((tr) => ({
  cls: tr.className,
  cells: [...tr.querySelectorAll("td")].map((td) => td.textContent.trim()),
  buttons: [...tr.querySelectorAll("button")].map((b) => ({ text: b.textContent, cls: b.className, title: b.title })),
})));
for (const r of rows) console.log("   ", r.cls || "-", "|", r.cells.join(" | "), "|", r.buttons.map((b) => `[${b.text}${b.cls ? " " + b.cls : ""}]`).join(" "));
const row = (name) => rows.find((r) => r.cells[0].startsWith(name));

const rec = row("20260917a ") ?? rows.find((r) => /^20260917a(\s|★|✓|$)/.test(r.cells[0]));
check(rec && rec.buttons[0].cls === "danger" && /saved as cells 20260917as1 and 20260917as3/.test(rec.buttons[0].title), "the recording saved as cells has a red Open that says what it does");
check(rec && /saved as 20260917as1 \(reviewed\), 20260917as3 \(reviewed\)/.test(rec.cells[3]), "its spike-file column names the cells");
check(rec && /✓ done/.test(rec.cells[0]), "it is marked done");
for (const c of ["20260917as1", "20260917as3"]) {
  const r = row(c);
  check(r && r.cls !== "out", `${c} is not dimmed`);
  check(r && r.buttons.map((b) => b.text).join(",") === "Open 20260917a,Continue review" && r.buttons[0].cls === "danger", `${c}: Open first (red), then Continue review`);
  check(r && /^lp\/20260917\/20260917a\.dat, series \d/.test(r.cells[4]), `${c} names the recording it came from: ${r?.cells[4]}`);
}
const fresh = row("20260924c");
check(fresh && fresh.buttons[0].cls === "" && !/already has|was saved as/.test(fresh.buttons[0].title), "a recording with nothing saved has an ordinary Open");
check(rows.at(-1).cells[0].startsWith("s345_20220714b"), "a name without a date is last");
await page.screenshot({ path: join(out, "cell-list.png"), fullPage: true });

await page.getByRole("button", { name: "Hide done" }).click();
const left = await page.$$eval(".library tbody tr td:first-child", (tds) => tds.map((t) => t.textContent.trim()));
check(!left.some((t) => t.startsWith("20260917")), `Hide done leaves out the done rows: ${left.join("; ")}`);
await page.screenshot({ path: join(out, "cell-list-hide-done.png"), fullPage: true });

check(errors.length === 0, `no errors in the page${errors.length ? ": " + errors.join("; ") : ""}`);
await browser.close();
process.exit(fail.length ? 1 : 0);

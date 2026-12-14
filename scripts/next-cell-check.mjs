// Drive the next-cell button and the "not saved" flag in Chrome: a data folder with two recordings and the spike
// file saved from each. The first cell is taken up with "Continue review"; the flag must stay off while the page
// holds what the file holds, come on after a change, and the button must ask before leaving that change. Then it
// opens the second cell, whose review comes back with the flag off, and says it is the last cell.
//
//   npx vite preview --port 4173      (in another terminal, after npm run build)
//   node scripts/next-cell-check.mjs A.dat A.spikes.json B.dat B.spikes.json OUTDIR
//
// The cell list's order decides which is first (newest first). As in resume-check.mjs, the page is given the browser's
// private storage as the data folder; nothing leaves this machine and the real folder is not touched.

import { mkdirSync, readFileSync } from "node:fs";
import { basename } from "node:path";
import { launchBrowser } from "./launch-browser.mjs";

const [datA, spikesA, datB, spikesB, out] = process.argv.slice(2);
if (!out) {
  console.error("usage: node scripts/next-cell-check.mjs A.dat A.spikes.json B.dat B.spikes.json OUTDIR");
  process.exit(2);
}
mkdirSync(out, { recursive: true });
// the two cells, in the order the cell list shows them (read from the list below)
let cellA = JSON.parse(readFileSync(spikesA, "utf8")).cell;
let cellB = JSON.parse(readFileSync(spikesB, "utf8")).cell;
const results = [];
const check = (what, ok, detail = "") => {
  results.push(ok);
  console.log(`${ok ? "PASS" : "FAIL"} ${what}${detail ? `: ${detail}` : ""}`);
};

const browser = await launchBrowser();
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
const errors = [];
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
page.on("pageerror", (e) => errors.push("page error: " + e.message));
await page.addInitScript(() => {
  window.showDirectoryPicker = () => navigator.storage.getDirectory();
});
await page.goto(process.env.CEREBRO_URL ?? "http://localhost:4173/");

const seeds = [[datA, spikesA], [datB, spikesB]];
await page.evaluate((n) => {
  for (let i = 0; i < n; i++) {
    const el = document.createElement("input");
    el.type = "file";
    el.id = `seed-${i}`;
    document.body.appendChild(el);
  }
}, seeds.length * 2);
for (let i = 0; i < seeds.length; i++) {
  await page.setInputFiles(`#seed-${2 * i}`, seeds[i][0]);
  await page.setInputFiles(`#seed-${2 * i + 1}`, seeds[i][1]);
}
await page.evaluate(async (names) => {
  const root = await navigator.storage.getDirectory();
  for await (const name of root.keys()) await root.removeEntry(name, { recursive: true });
  const put = async (dir, name, file) => {
    const w = await (await dir.getFileHandle(name, { create: true })).createWritable();
    await w.write(file);
    await w.close();
  };
  const spikes = await root.getDirectoryHandle("spikes", { create: true });
  for (let i = 0; i < names.length; i++) {
    const [stem, spikeName] = names[i];
    const lp = await (await root.getDirectoryHandle("lp", { create: true })).getDirectoryHandle(stem.slice(0, 8), { create: true });
    await put(lp, `${stem}.dat`, document.querySelector(`#seed-${2 * i}`).files[0]);
    await put(spikes, spikeName, document.querySelector(`#seed-${2 * i + 1}`).files[0]);
  }
  indexedDB.deleteDatabase("cerebro");
}, seeds.map(([d, s]) => [basename(d).replace(/\.dat$/i, ""), basename(s)]));
await page.reload();

const restored = async () => {
  await page.locator("[data-restored]").waitFor({ timeout: 600000 });
  await page.waitForFunction(() => !document.body.innerText.includes("Reading series"), null, { timeout: 120000 });
  await page.waitForTimeout(800);
  return page.locator("[data-restored]").getAttribute("data-restored");
};
const flagOn = async () => (await page.locator("[data-unsaved]").count()) > 0;
const nextButton = page.locator("[data-next-cell]");

await page.getByRole("button", { name: "Choose the data folder…" }).click();
await page.locator(`button[aria-label="Continue review of ${cellA}"]`).waitFor({ timeout: 30000 });
await page.locator(`button[aria-label="Continue review of ${cellB}"]`).waitFor({ timeout: 30000 });
const order = await page.locator('button[aria-label^="Continue review of "]').evaluateAll((bs) => bs.map((b) => b.getAttribute("aria-label").replace("Continue review of ", "")));
[cellA, cellB] = order;
console.log("cell list order:", order.join(", "));
await page.locator(`button[aria-label="Continue review of ${cellA}"]`).click();
check(`${cellA}: review put back`, (await restored()) === "ok");
await page.screenshot({ path: `${out}/1-first-cell.png` });
check(`${cellA}: no "not saved" while the page holds what the file holds`, !(await flagOn()));
check("the button names the next cell", (await nextButton.textContent()).includes(cellB), await nextButton.textContent());

// a change: the series in view taken back from confirmed
await page.getByRole("button", { name: "Take back" }).first().click();
await page.waitForTimeout(400);
check(`${cellA}: "not saved" after a change`, await flagOn());
await page.screenshot({ path: `${out}/2-changed.png` });

// the button asks; answered no, the page stays
let asked = null;
page.once("dialog", (d) => { asked = d.message(); void d.dismiss(); });
await nextButton.click();
await page.waitForTimeout(600);
check("the button asks before leaving a change", asked !== null, asked ?? "");
check(`answered no, ${cellA} stays`, (await page.locator(".topbar .where").textContent()).includes(cellA));

// answered yes, the next cell
page.once("dialog", (d) => void d.accept());
await nextButton.click();
await page.waitForFunction((c) => document.querySelector(".topbar .where")?.textContent?.includes(c), cellB, { timeout: 60000 });
check(`${cellB}: review put back`, (await restored()) === "ok");
await page.screenshot({ path: `${out}/3-next-cell.png` });
check(`${cellB}: no "not saved" on arrival`, !(await flagOn()));
check(`${cellB}: the page is detect and review`, (await page.locator(".topbar button.on").textContent()).includes("Detect and review"));
check("after the last cell the button says so", (await nextButton.textContent()).includes("Last cell") && (await nextButton.isDisabled()), await nextButton.textContent());

check("no browser errors", errors.length === 0, errors.join(" | "));
console.log(`${results.filter(Boolean).length} of ${results.length} checks pass`);
await browser.close();
process.exit(results.every(Boolean) ? 0 : 1);

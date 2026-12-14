// Drive the average in the viewer against the review grid's scale, in Chrome: with the grid's y on "Same" the average
// spans the same pA as each cell and follows y + and y −; on "Each" it fits itself; Wider and Narrower change its time
// window with the grid's. Saves a picture at each step and prints the average's scale as its labels give it.
//
//   npx vite preview --port 4173      (in another terminal, after npm run build)
//   node scripts/average-scale-check.mjs RECORDING.dat OUTDIR SERIES

import { mkdirSync } from "node:fs";
import { basename } from "node:path";
import { launchBrowser } from "./launch-browser.mjs";

const [dat, out, series] = process.argv.slice(2);
if (!dat || !out || !series) {
  console.error("usage: node scripts/average-scale-check.mjs RECORDING.dat OUTDIR SERIES");
  process.exit(2);
}
mkdirSync(out, { recursive: true });
const browser = await launchBrowser();
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
const errors = [];
page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); if (process.env.DEBUG) console.log("console:", m.type(), m.text().slice(0, 300)); });
page.on("crash", () => console.log("CRASH; errors so far:", errors));
page.on("pageerror", (e) => errors.push("page error: " + e.message));
await page.addInitScript(() => {
  window.showDirectoryPicker = () => navigator.storage.getDirectory();
});
await page.goto(process.env.CEREBRO_URL ?? "http://localhost:4173/");
// the data folder in the browser's private storage, as in start-settings-check.mjs
const stem = basename(dat).replace(/\.dat$/i, "");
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
}, stem);
await page.reload();
await page.getByRole("button", { name: "Choose the data folder…" }).click();
await page.locator(`button[aria-label="Open ${stem}"]`).click();
await page.waitForSelector("text=Go to detection", { timeout: 60000 });
for (const b of await page.getByRole("button", { name: "Same cell" }).all()) await b.click();
await page.locator('input[type="radio"]').first().check();
await page.getByRole("button", { name: /Go to detection/ }).click();
await page.waitForSelector('input[aria-label="Peak threshold"]', { timeout: 60000 });
await page.getByRole("button", { name: "Detect every series" }).click();
const t0 = Date.now();
for (;;) {
  await page.waitForTimeout(1000);
  const m = /(\d+) of (\d+) series detected/.exec(await page.evaluate(() => document.querySelector(".side")?.textContent ?? ""));
  if (m && m[1] === m[2] && !(await page.evaluate(() => document.body.innerText.includes("detecting…")))) break;
  if (Date.now() - t0 > 600000) throw new Error("detection did not finish in ten minutes");
}
await page.locator(".side table").first().locator("tbody tr").filter({ hasText: `series ${series}` }).first().click();
await page.waitForSelector('canvas[aria-label="Average event"]', { timeout: 60000 });
if (!(await page.getByRole("button", { name: /Viewer/ }).getAttribute("class"))?.includes("on")) await page.getByRole("button", { name: /Viewer/ }).click().catch(() => {});
await page.waitForTimeout(800);

const shot = async (name, what) => {
  await page.waitForTimeout(500);
  const box = await page.locator('canvas[aria-label="Average event"]').boundingBox();
  const grid = await page.locator(".grid-wrap canvas, canvas").first().boundingBox();
  await page.screenshot({ path: `${out}/${name}.png`, fullPage: false });
  console.log(name, "|", what, "| grid says:", (await page.locator("text=/cells span/").first().textContent().catch(() => "")).trim().slice(0, 120), "| average at", JSON.stringify(box && { x: Math.round(box.x), y: Math.round(box.y) }), JSON.stringify(grid && { w: Math.round(grid.width) }));
};
await shot("1-each", "y Each: the average fits itself");
await page.getByRole("button", { name: "Same", exact: true }).click();
await shot("2-same", "y Same: the average spans the cells' pA");
await page.getByRole("button", { name: "y +" }).click();
await page.getByRole("button", { name: "y +" }).click();
await shot("3-same-magnified", "y + twice: the average magnified with the cells");
await page.getByRole("button", { name: "Wider" }).click();
await page.getByRole("button", { name: "Wider" }).click();
await shot("4-wider", "Wider twice: the average over the cells' window");
console.log("browser errors:", errors);
await browser.close();

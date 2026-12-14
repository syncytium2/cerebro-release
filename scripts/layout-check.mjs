// Drive the app's pages in a browser on a real recording and save a picture of
// each: the cells page, detection with its column of series and settings (dark
// and light, column shown and hidden), a detected series with the review grid,
// "Confirm, next series", and the join-and-save page with the bar that leads
// back to the cells. For looking at the layout; nothing is saved.
//
//   npx vite preview --port 4173      (in another terminal, after npm run build)
//   node scripts/layout-check.mjs RECORDING.dat OUTDIR [SERIES] [WIDTHxHEIGHT]

import { mkdirSync } from "node:fs";
import { launchBrowser } from "./launch-browser.mjs";

const [dat, out, series = "1", size = "1600x900"] = process.argv.slice(2);
if (!dat || !out) {
  console.error("usage: node scripts/layout-check.mjs RECORDING.dat OUTDIR [SERIES] [WIDTHxHEIGHT]");
  process.exit(2);
}
const [width, height] = size.split("x").map(Number);
mkdirSync(out, { recursive: true });
const browser = await launchBrowser();
const page = await browser.newPage({ viewport: { width, height } });
const errors = [];
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
page.on("pageerror", (e) => errors.push("page error: " + e.message));
const shot = (name) => page.screenshot({ path: `${out}/${name}.png` }); // the window as a person sees it, not the whole page
const scrollY = () => page.evaluate(() => Math.round(window.scrollY));

await page.goto(process.env.CEREBRO_URL ?? "http://localhost:4173/");
console.log("theme at start:", await page.evaluate(() => document.documentElement.dataset.theme), "background:", await page.evaluate(() => getComputedStyle(document.body).backgroundColor));
await page.setInputFiles('input[type="file"][accept=".dat"]', dat);
await page.getByRole("button", { name: /Go to detection/ }).waitFor({ timeout: 30000 });
for (const b of await page.getByRole("button", { name: "Same cell" }).all()) await b.click();
await page.locator('input[type="radio"]').first().check();
await shot("01-cells");
console.log("go to detection is in the window without scrolling:", await page.getByRole("button", { name: /Go to detection/ }).isVisible(), "scroll", await scrollY());
await page.getByRole("button", { name: /Go to detection/ }).click();
await page.getByRole("button", { name: `series ${series}`, exact: true }).click();
await page.waitForFunction(() => !document.body.innerText.includes("Reading series"), null, { timeout: 120000 });
await page.waitForTimeout(1500);
await shot("02-detect-dark");
console.log("settings rows:", await page.locator(".params label").count(), "| column width:", await page.locator(".side").evaluate((e) => Math.round(e.getBoundingClientRect().width)));

await page.getByRole("button", { name: "Detect every series" }).click();
await page.waitForFunction(() => /(\d+) of \1 series detected/.test(document.body.innerText), null, { timeout: 600000 });
await page.waitForTimeout(500);
await shot("03-detected");
console.log("series list:", (await page.locator(".side table").first().innerText()).replace(/\s+/g, " "));
const review = page.locator("section.card").filter({ hasText: "Review: series" });
const box = await review.boundingBox();
console.log(`review card: top ${Math.round(box.y)}, height ${Math.round(box.height)} in a ${height} window`);
await review.scrollIntoViewIfNeeded();
await page.evaluate(() => document.querySelector(".grid-wrap")?.scrollIntoView({ block: "end" }));
await page.waitForTimeout(300);
await shot("04-review");
console.log("page bar still in the window while reviewing:", await page.locator(".topbar").isVisible(), "| series column:", await page.locator(".side").isVisible());

// one screen: with the grid scrolled to the bottom of the window, is the raw trace still in it?
const fits = await page.evaluate(() => {
  const top = document.querySelector('canvas[aria-label="Raw trace"]').getBoundingClientRect().top;
  const bottom = document.querySelector(".grid-wrap").getBoundingClientRect().bottom;
  return { needs: Math.round(bottom - top), window: window.innerHeight, pageScrolls: document.documentElement.scrollHeight - window.innerHeight };
});
console.log(`trace top to grid bottom: ${fits.needs} px in a ${fits.window} px window; the page scrolls by ${fits.pageScrolls} px`);
const view = () => page.locator("[data-view]").getAttribute("data-view");
const lead = async () => (await page.locator(".grid-hits button").first().getAttribute("aria-label")).slice(0, 26);
console.log("view before paging:", await view(), "| first on the page:", await lead());
await page.keyboard.press("ArrowRight");
await page.waitForTimeout(300);
console.log("view after page ▶:", await view(), "| first on the page:", await lead());
// the strip along the top of a cell shows that event in the traces and changes nothing; the one shown blinks
{
  const standNow = async () => (await page.locator("span.sub").filter({ hasText: "events stand" }).first().textContent()).replace(/\s+/g, " ").slice(0, 40);
  const blinking = () => page.evaluate(() => ({
    cells: [...document.querySelectorAll(".grid-hits button.focus")].map((b) => b.getAttribute("aria-label").slice(0, 26)),
    lines: [...document.querySelectorAll(".plot-cursor")].map((c) => `${c.dataset.cursor} at ${Math.round(c.getBoundingClientRect().left)} px`),
    animated: [...document.querySelectorAll(".plot-cursor")].map((c) => getComputedStyle(c).animationName),
  }));
  console.log("after the page turn, blinking:", JSON.stringify(await blinking()));
  const seventh = page.locator(".grid-hits button").nth(6);
  const sb = await seventh.boundingBox();
  const before = await standNow();
  await page.mouse.click(sb.x + sb.width * 0.5, sb.y + 8);
  await page.waitForTimeout(300);
  console.log("a click on the strip of the 7th cell:", (await seventh.getAttribute("aria-label")).slice(0, 26), "| view:", await view(), "| stand before and after:", before, "/", await standNow());
  console.log("blinking now:", JSON.stringify(await blinking()));
  await page.screenshot({ path: `${out}/strip-shown.png` });
  await page.mouse.click(sb.x + sb.width * 0.5, sb.y + sb.height * 0.6);
  await page.waitForTimeout(200);
  console.log("a click in the body of the same cell:", (await seventh.getAttribute("aria-label")).slice(0, 60), "| stand:", await standNow());
  await page.mouse.click(sb.x + sb.width * 0.5, sb.y + sb.height * 0.6);
  await page.waitForTimeout(200);
}
// add from the grid: one click marks, a second on the mark adds
await page.getByRole("button", { name: "Add a missed event" }).click();
const cell = page.locator(".grid-hits button").nth(2);
const cb = await cell.boundingBox();
const stand = async () => (await page.locator("span.sub").filter({ hasText: "events stand" }).first().textContent()).replace(/\s+/g, " ").slice(0, 60);
console.log("before adding:", await stand());
await page.mouse.click(cb.x + cb.width * 0.8, cb.y + cb.height * 0.5);
await page.waitForTimeout(200);
console.log("after one click:", await stand(), "|", (await page.locator(".tools .ready").first().textContent()).slice(0, 80));
await shot("04b-add-marked");
await page.mouse.click(cb.x + cb.width * 0.8, cb.y + cb.height * 0.5);
await page.waitForTimeout(300);
console.log("after the second click:", await stand(), "|", await page.locator(".tools .ready, .tools .flag").first().textContent());
await page.getByRole("button", { name: /^Adding a missed event/ }).click();
await page.keyboard.press("ArrowLeft");
await page.getByRole("button", { name: "Whole series" }).click();
await page.waitForTimeout(300);
await shot("04c-whole-series-axis");

const where = () => page.locator(".main .tools strong").first().textContent();
console.log("before confirm:", await where());
await page.getByRole("button", { name: /^Confirm, / }).click();
await page.waitForFunction(() => !document.body.innerText.includes("Reading series"), null, { timeout: 120000 });
await page.waitForTimeout(600);
console.log("after 'Confirm, next series':", await where(), "| series list:", (await page.locator(".side table").first().innerText()).replace(/\s+/g, " "));
await shot("05-next-series");

await page.getByRole("button", { name: "◧ Settings", exact: true }).click();
await page.waitForTimeout(400);
await shot("06-column-hidden");
await page.getByRole("button", { name: "◧ Settings", exact: true }).click();
await page.getByRole("button", { name: "Light", exact: true }).click();
await page.waitForTimeout(500);
await shot("07-light");
console.log("light background:", await page.evaluate(() => getComputedStyle(document.body).backgroundColor));
await page.getByRole("button", { name: "Dark", exact: true }).click();

await page.getByRole("button", { name: "3 Join and save" }).click();
await page.waitForFunction(() => !document.body.innerText.includes("Cutting"), null, { timeout: 300000 });
await page.waitForTimeout(800);
await page.evaluate(() => window.scrollTo(0, 0));
await shot("08-join");
console.log("save button in the window without scrolling:", await page.getByRole("button", { name: /^Save \d+ spike file/ }).isVisible());
await page.getByRole("button", { name: /^1 (Cells|Recordings)$/ }).click();
await page.waitForTimeout(300);
await shot("09-back-to-cells");
console.log("back on the cells page:", await page.getByRole("button", { name: /Choose other files/ }).isVisible());
await page.getByRole("button", { name: "2 Detect and review" }).click();
console.log("detection kept its results:", (await page.locator(".side table").first().innerText()).replace(/\s+/g, " "));

console.log(errors.length ? `console errors:\n${errors.join("\n")}` : "no console errors");
await browser.close();

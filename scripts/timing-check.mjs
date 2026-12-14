// How long the page is busy, with nothing to show for it, after a recording with many events
// is detected, when the review pages are turned, and when the cell is joined.
//
//   npx vite preview --port 4173      (in another terminal, after npm run build)
//   node scripts/timing-check.mjs RECORDING.dat SERIES

import { launchBrowser } from "./launch-browser.mjs";

const [dat, series = "1"] = process.argv.slice(2);
if (!dat) {
  console.error("usage: node scripts/timing-check.mjs RECORDING.dat SERIES");
  process.exit(2);
}
const browser = await launchBrowser();
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
page.on("crash", () => console.log("the page crashed"));
page.on("pageerror", (e) => console.log("page error:", e.message.slice(0, 300)));
await page.goto(process.env.CEREBRO_URL ?? "http://localhost:4173/");
await page.setInputFiles('input[type="file"][accept=".dat"]', dat);
await page.getByRole("button", { name: /Go to detection/ }).waitFor({ timeout: 30000 });
for (const b of await page.getByRole("button", { name: "Same cell" }).all()) await b.click();
await page.locator('input[type="radio"]').first().check();
await page.getByRole("button", { name: /Go to detection/ }).click();
await page.getByRole("button", { name: `series ${series}`, exact: true }).click();
await page.waitForFunction(() => !document.body.innerText.includes("Reading series"), null, { timeout: 120000, polling: 500 });
await page.waitForTimeout(3000);

// stretches of 50 ms or more in which the page could not respond, measured from inside it
await page.evaluate(() => {
  window.__long = [];
  new PerformanceObserver((l) => {
    for (const e of l.getEntries()) window.__long.push(Math.round(e.duration));
  }).observe({ entryTypes: ["longtask"] });
});
const long = async (what) => {
  const tasks = await page.evaluate(() => window.__long.splice(0));
  console.log(`${what}: ${tasks.length} long tasks, longest ${Math.max(0, ...tasks)} ms, total ${tasks.reduce((a, b) => a + b, 0)} ms`);
};
const side = () => page.evaluate(() => (document.querySelector(".side")?.textContent ?? "").replace(/\s+/g, " "));

let t = Date.now();
await page.getByRole("button", { name: "Detect every series" }).click();
for (;;) {
  await page.waitForTimeout(500);
  const m = /(\d+) of (\d+) series detected/.exec(await side());
  if (m && m[1] === m[2]) break;
  if (Date.now() - t > 600000) throw new Error("detection did not finish in ten minutes");
}
console.log(`every series detected in ${Date.now() - t} ms: ${(await side()).slice(0, 150)}`);
await page.locator(".grid-wrap").waitFor({ timeout: 600000 });
await page.waitForTimeout(1500);
await long("detection and first drawing");
for (let i = 0; i < 5; i++) {
  await page.keyboard.press("ArrowRight");
  await page.waitForTimeout(300);
}
await long("five pages turned");
await page.locator(".grid-hits button").nth(3).click();
await page.waitForTimeout(800);
await long("one event turned down");
await page.getByRole("button", { name: "Whole series" }).click();
await page.waitForTimeout(1500);
await long("whole series shown");
t = Date.now();
await page.getByRole("button", { name: "3 Join and save" }).click();
for (;;) {
  await page.waitForTimeout(500);
  const text = await page.evaluate(() => document.body.innerText);
  if (!text.includes("Cutting") && text.includes("bins of")) break;
  if (Date.now() - t > 600000) throw new Error("the join page was not ready in ten minutes");
}
console.log(`join page ready in about ${Date.now() - t} ms`);
await page.waitForTimeout(1500);
await long("join page");
await browser.close();

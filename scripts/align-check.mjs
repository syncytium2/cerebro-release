// Drives the viewer's average through its three alignments (peak, 50% rise, max rise as Igor) in Chrome on a real
// recording, with the other series drawn behind, and saves a picture of the viewer for each.
//   npx vite preview --port 4173      (in another terminal, after npm run build)
//   node scripts/align-check.mjs RECORDING.dat OUTDIR [SERIES] [OTHER_SERIES]
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { launchBrowser } from "./launch-browser.mjs";
import { toolVersion } from "./toolVersion.ts";

const v = toolVersion();
const line = `align-check, cerebro ${v.version ?? "version unknown"}, ${v.versionDate ?? "date unknown"} (born ${v.born ?? "unknown"})`;
if (process.argv.includes("--version")) {
  console.log(line);
  process.exit(0);
}
console.log(line);

const [dat, out, series = "1", other] = process.argv.slice(2);
if (!dat || !out) {
  console.error("usage: node scripts/align-check.mjs RECORDING.dat OUTDIR [SERIES] [OTHER_SERIES]");
  process.exit(2);
}
mkdirSync(out, { recursive: true });
const browser = await launchBrowser();
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
const errors = [];
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
page.on("pageerror", (e) => errors.push("page error: " + e.message));
await page.goto(process.env.CEREBRO_URL ?? "http://localhost:4173/");
await page.setInputFiles('input[type="file"][accept=".dat"]', dat);
await page.getByRole("button", { name: /Go to detection/ }).waitFor({ timeout: 30000 });
for (const b of await page.getByRole("button", { name: "Same cell" }).all()) await b.click();
await page.locator('input[type="radio"]').first().check(); // the proposed t = 0
await page.getByRole("button", { name: /Go to detection/ }).click();
const detect = async (s) => {
  await page.getByRole("button", { name: `series ${s}`, exact: true }).click();
  await page.waitForFunction(() => !document.body.innerText.includes("Reading series"), null, { timeout: 120000 });
  await page.getByRole("button", { name: "Detect this series" }).click();
  await page.locator(".grid-wrap").waitFor({ timeout: 300000 });
  await page.waitForTimeout(800);
};
if (other) await detect(other);
await detect(series);
const choice = page.getByRole("combobox", { name: "Line the events of the average up on" });
const viewer = page.locator("aside.viewer");
const panel = viewer.locator(".viewer-panel").last();
for (const [value, label] of [["peak", "peak"], ["rise50", "rise50"], ["maxRise", "maxrise"]]) {
  await choice.selectOption(value);
  await page.waitForTimeout(3000); // the other series' averages are worked out in the worker
  const title = await panel.locator(".viewer-title").innerText();
  console.log(`${label}: ${title.replace(/\s+/g, " ")}`);
  await viewer.screenshot({ path: join(out, `viewer-${label}.png`) });
  await panel.screenshot({ path: join(out, `average-${label}.png`) });
}
console.log(errors.length ? `errors:\n${errors.join("\n")}` : "no page errors");
await browser.close();

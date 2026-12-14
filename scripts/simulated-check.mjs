// Drives the "Use simulated data" switch on both pages of the built app (Tony, 2026-12-13): on the APs page the two
// model neurons open as records, analyse without a flag, and go away when the switch is turned off; on the Events
// page the simulated loose-patch cell opens as a recording, is detected, and goes away. Exits 1 when something
// expected is missing. Look at the pictures.
//
//   node scripts/simulated-check.mjs OUTDIR [URL]        (default http://localhost:4173/)
//   node scripts/simulated-check.mjs --version

import { mkdirSync } from "node:fs";
import { launchBrowser } from "./launch-browser.mjs";
import { toolVersion } from "./toolVersion.ts";

const v = toolVersion();
const line = `simulated-check, cerebro ${v.version}, ${v.versionDate} (born ${v.born})`;
if (process.argv.includes("--version")) { console.log(line); process.exit(0); }
const [out, url = "http://localhost:4173/"] = process.argv.slice(2);
if (!out) { console.error("usage: node scripts/simulated-check.mjs OUTDIR [URL]"); process.exit(2); }
mkdirSync(out, { recursive: true });
console.log(line);
let failed = 0;
const expect = (what, ok) => { console.log(`${ok ? "ok  " : "FAIL"} ${what}`); if (!ok) failed++; };

const browser = await launchBrowser();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
await ctx.addInitScript(() => { try { localStorage.setItem("cerebro-intro", "seen"); } catch { /* the app, not the intro */ } });
const errors = [];
const open = async (path) => {
  const page = await ctx.newPage();
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push("page error: " + e.message));
  await page.goto(url + path);
  return page;
};
const sw = (page) => page.locator("button[data-simulated]");

{ // APs (current clamp)
  const page = await open("cc.html");
  expect("APs: the switch is there, and off", (await sw(page).getAttribute("data-simulated")) === "off");
  await sw(page).click();
  await page.locator('canvas[aria-label="membrane potential"]').waitFor({ state: "visible", timeout: 60000 });
  const names = await page.locator(".rec button").allInnerTexts();
  expect(`APs: on, two records open (${names.join(", ")})`, names.length === 2 && names.every((n) => n.startsWith("simulated-")));
  expect("APs: the page says the data is simulated", (await page.locator("[data-simulated-note]").innerText()).startsWith("Simulated data."));
  await page.selectOption('select[aria-label="Settings preset"]', "Lab, other cells (2 V/s)"); // settings are a person's choice, simulated data or not
  await page.getByRole("button", { name: "Analyse all records" }).click();
  await page.waitForSelector(".ccres table");
  expect("APs: neither record is flagged", (await page.locator(".rec .bad, .rec .flagged").count()) === 0);
  await page.screenshot({ path: `${out}/aps-simulated.png` });
  await sw(page).click();
  expect("APs: off, the records are gone", (await page.locator(".rec button").count()) === 0 && (await sw(page).getAttribute("data-simulated")) === "off");
  await page.close();
}
{ // Events (loose patch)
  const page = await open("");
  expect("Events: the switch is there, and off", (await sw(page).getAttribute("data-simulated")) === "off");
  await sw(page).click();
  await page.getByRole("button", { name: /Go to detection/ }).waitFor({ timeout: 60000 });
  expect("Events: on, the simulated cell is open as a recording", (await page.getByText("simulated-cell.dat").count()) >= 1);
  expect("Events: the page says the data is simulated", (await page.locator("[data-simulated-note]").innerText()).startsWith("Simulated data."));
  await page.screenshot({ path: `${out}/events-simulated.png` });
  await page.locator('input[type="radio"]').first().check(); // which series is t = 0 is a person's answer, simulated data or not
  await page.getByRole("button", { name: /Go to detection/ }).click();
  await page.getByRole("button", { name: "Detect every series" }).click();
  await page.waitForFunction(() => /(\d+) of \1 series detected/.test(document.body.innerText), null, { timeout: 900000 });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${out}/events-simulated-detected.png` });
  expect("Events: every series of it is detected", true);
  await page.getByRole("button", { name: /^1 / }).first().click();
  await sw(page).click();
  expect("Events: off, the recording is gone", (await page.getByRole("button", { name: /Go to detection/ }).count()) === 0 && (await sw(page).getAttribute("data-simulated")) === "off");
  await page.close();
}
await browser.close();
if (errors.length) { console.log("console errors:\n  " + errors.join("\n  ")); failed++; } else console.log("no console errors");
console.log(failed ? `${failed} FAILED` : `all as expected; pictures in ${out}/`);
process.exit(failed ? 1 : 0);

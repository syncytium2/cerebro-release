// Drives the live tour in Chrome (ADR 42bc, amended 2026-12-14) and saves a picture of every part.
//
//   npx vite preview --outDir dist-public --port 4173      (after npm run build:public; or the lab build)
//   node scripts/tour-check.mjs OUTDIR [URL] [--lab]
//
// On the public build, "/" must open at a first visit set up on simulated data and showing the 5 by 5 review, with
// the tour's card over it, and not again once the card is closed. With --lab (the lab's build), "/" must open without
// it, and "/?tour" with it. Either way the three tabs (Detection, APs, VGIC) are opened, every part is run with "Try
// this", and the page must then show what the part says. Exits 1 when something expected is missing. Look at the
// pictures.

import { mkdirSync } from "node:fs";
import { launchBrowser } from "./launch-browser.mjs";
import { toolVersion } from "./toolVersion.ts";
import { TOUR_TABS } from "../src/app/tour/live.ts";

const v = toolVersion();
const line = `tour-check, cerebro ${v.version ?? "version unknown"}, ${v.versionDate ?? "date unknown"} (born ${v.born ?? "unknown"})`;
const args = process.argv.slice(2);
if (args.includes("--version")) {
  console.log(line);
  process.exit(0);
}
const lab = args.includes("--lab");
const [out, given] = args.filter((a) => a !== "--lab");
if (!out) {
  console.error("usage: node scripts/tour-check.mjs OUTDIR [URL] [--lab]");
  process.exit(2);
}
console.log(line);
mkdirSync(out, { recursive: true });
let url = given ?? process.env.CEREBRO_URL ?? "http://localhost:4173/";
if (!url.endsWith("/")) url += "/";

const failures = [];
const expect = (what, ok) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures.push(what);
};
const browser = await launchBrowser();
const errors = [];
const asked = [];
const open = async (width, height = 900) => {
  const page = await (await browser.newContext({ viewport: { width, height } })).newPage();
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push("page error: " + e.message));
  // the tour sends a person from one page to the other with simulated work open: the browser must not ask before leaving
  page.on("dialog", (d) => { asked.push(`${d.type()}: ${d.message()}`); void d.accept(); });
  return page;
};
const app = (page) => page.locator('input[type="file"][accept=".dat"]').first();
const card = (page) => page.locator("[data-live-tour]");
const part = (page) => card(page).getAttribute("data-part");
const settled = (page, seconds = 600) => page.locator('[data-live-tour][data-busy="no"]').waitFor({ timeout: seconds * 1000 });
// "Try this", then wait until the card says what to look for, or fail with what the card said
const tryThis = async (page, lookFor) => {
  await page.locator("[data-tour-try]").click();
  try {
    await card(page).getByText(lookFor).waitFor({ timeout: 120000 });
    return true;
  } catch {
    console.log("     the card said: " + (await card(page).innerText().catch(() => "(nothing)")).replace(/\n+/g, " | "));
    return false;
  }
};
// what the page must show once a part is done
const SHOWS = {
  review: async (p) => (await p.locator(".grid-hits button").count()) === 25 && (await p.locator('.grid-hits button[aria-pressed="true"]').count()) === 0,
  join: async (p) => (await p.locator('input[aria-label^="Join series"]').first().isVisible()),
  recording: async (p) => (await p.getByText("simulated-cell.dat").first().isVisible()) && (await p.locator('button[data-simulated="on"]').isVisible()),
  aps: async (p) => (await p.locator(".ccres table").first().isVisible()) && (await p.locator('canvas[aria-label="membrane potential"]').isVisible()),
  inspect: async (p) => (await p.locator('button[role="tab"][aria-selected="true"]', { hasText: "Inspect APs" }).count()) === 1,
};
const runTab = async (page, tab) => {
  let n = 0;
  for (const p of tab.parts) {
    n++;
    if ((await part(page)) !== p.id) { expect(`${tab.label} part ${n} (${p.id}) is the one shown`, false); return false; }
    const done = await tryThis(page, p.lookFor);
    await page.waitForTimeout(600);
    expect(`${tab.label} ${n}, ${p.title}: Try this does it, and the page shows it`, done && (await SHOWS[p.id](page)));
    await page.screenshot({ path: `${out}/${tab.id}-${n}-${p.id}.png` });
    if (!done) return false;
    await page.locator("[data-tour-next]").click();
  }
  return true;
};

{
  const page = await open(1440);
  await page.goto(url);
  if (lab) {
    await app(page).waitFor({ state: "attached", timeout: 15000 });
    expect("the lab's build opens without the tour", (await card(page).count()) === 0);
    await page.goto(url + "?tour");
  }
  await card(page).waitFor({ timeout: 15000 });
  const t0 = Date.now();
  // While the page is set up the window is covered: sampled every 50 ms until the cover comes off, no sample may
  // show the page under it, and the page must already be whole (25 events in the grid) when it does come off.
  const watched = await page.evaluate(() => new Promise((done) => {
    let samples = 0, uncovered = 0;
    const tick = setInterval(() => {
      const cover = document.querySelector("[data-tour-cover]");
      if (!cover) {
        clearInterval(tick);
        done({ samples, uncovered, grid: document.querySelectorAll(".grid-hits button").length });
        return;
      }
      samples++;
      const r = cover.getBoundingClientRect();
      if (r.width < window.innerWidth || r.height < window.innerHeight || getComputedStyle(cover).opacity !== "1") uncovered++;
    }, 50);
  }));
  expect(`the window is covered while the page is set up (${watched.samples} samples), and the review is whole when the cover comes off`,
    watched.samples > 3 && watched.uncovered === 0 && watched.grid === 25);
  await page.locator(".grid-hits button").first().waitFor({ state: "visible", timeout: 600000 });
  await settled(page);
  {
    // still once shown: everything is where it was 0.7 s later
    // (the event in view pulses by design, so places are compared, not pictures)
    const places = () => page.evaluate(() => [...document.querySelectorAll(".grid-wrap, canvas, .topbar, [data-live-tour], .dist-plot")].map((e) => { const r = e.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map(Math.round).join(","); }).join(";"));
    const a = await places();
    await page.waitForTimeout(700);
    expect("once shown, nothing on the page moves or changes size", a === (await places()) && a.split(";").length > 5);
    // the odd events stand apart in amplitude against width: the largest is well clear of the usual ones
    const labels = await page.locator(".grid-hits button").evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")));
    console.log(`     first events: ${labels.slice(0, 3).join(" | ")}`);
  }
  const [detection, aps] = TOUR_TABS;
  expect(`it opens on the 5 by 5 review of simulated data, with nothing pressed by the person (${((Date.now() - t0) / 1000).toFixed(1)} s after the card)`,
    (await page.locator(".grid-hits button").count()) === 25 && (await page.locator(".grid-wrap").isVisible()) && (await part(page)) === "review");
  expect("the tabs are Detection, APs and VGIC, Detection chosen",
    (await card(page).locator('[role="tab"]').allInnerTexts()).join(",") === "Detection,APs,VGIC" && (await card(page).locator('[role="tab"][aria-selected="true"]').innerText()) === "Detection");
  const words = await card(page).innerText();
  expect("the card says the data is simulated and what Try this will press", words.includes("Simulated data.") && words.includes(detection.parts[0].tryThis));
  await page.locator("[data-tour-more] summary").click();
  expect("opened, it says what the tour pressed to get here", (await card(page).innerText()).includes(detection.arrived));
  await page.locator("[data-tour-more] summary").click();
  {
    const box = await card(page).boundingBox();
    expect(`the card is a corner of the window, not the window (${Math.round(box.width)} by ${Math.round(box.height)} of 1440 by 900)`, box.width <= 380 && box.height <= 300);
    const bar = await page.locator(".topbar").boundingBox();
    expect(`the top bar is one line at 1440 (${Math.round(bar.height)} px)`, bar.height < 45);
    const g = await page.locator(".grid-wrap").boundingBox();
    const over = Math.max(0, Math.min(g.x + g.width, box.x + box.width) - Math.max(g.x, box.x)) * Math.max(0, Math.min(g.y + g.height, box.y + box.height) - Math.max(g.y, box.y));
    console.log(`     the card covers ${Math.round((100 * over) / (g.width * g.height))}% of the review grid`);
  }
  await page.screenshot({ path: `${out}/0-opens.png` });
  await page.locator("[data-tour-fold]").click();
  expect("folded, the card is one small button", (await card(page).boundingBox()).height < 50);
  await page.screenshot({ path: `${out}/0-opens-folded.png` });
  await page.locator("[data-tour-show]").click();

  if (await runTab(page, detection)) {
    expect("after Detection's last part the card offers APs", (await page.locator("[data-tour-onward]").innerText()).includes("APs"));
    await page.locator("[data-tour-onward]").click();
    await page.waitForURL((u) => u.pathname === "/cc.html", { timeout: 15000 });
    await card(page).waitFor({ timeout: 15000 });
    await page.locator(".ccres table").first().waitFor({ timeout: 180000 });
    await settled(page);
    expect("the APs tab opens on the two model neurons, analysed", (await page.locator(".rec button").count()) === 2 && (await page.locator("[data-tour-arrived]").textContent()) === aps.arrived);
    await page.screenshot({ path: `${out}/aps-0-opens.png` });
    if (await runTab(page, aps)) {
      expect("after the last part: your own data", (await part(page)) === "end" && (await page.locator("[data-tour-own]").count()) === 1);
      await page.screenshot({ path: `${out}/end.png` });
      await page.locator('[data-tour-tab="vgic"]').click();
      expect("the VGIC tab says there is no page yet, and offers nothing to try", (await page.locator("[data-tour-vgic]").innerText()).includes("no page yet") && (await page.locator("[data-tour-try]").count()) === 0);
      await page.screenshot({ path: `${out}/vgic.png` });
      await page.locator('[data-tour-tab="aps"]').click();
      await page.locator('[data-tour-tab="aps"][aria-selected="true"]').waitFor();
      for (let i = 0; i < aps.parts.length; i++) await page.locator("[data-tour-next]").click();
      await page.locator("[data-tour-own]").click();
      expect("the simulated data is put away and the tour closed", (await card(page).count()) === 0 && (await page.locator('button[data-simulated="off"]').count()) === 1 && (await page.locator(".rec button").count()) === 0);
    }
  }
  await page.goto(url);
  await app(page).waitFor({ state: "attached", timeout: 15000 });
  await page.waitForTimeout(1500);
  expect("once closed, the tour does not open again and nothing is opened by itself", (await card(page).count()) === 0 && (await page.locator('button[data-simulated="off"]').count()) === 1);
  await page.locator("[data-tour-link]").click();
  await card(page).waitFor({ timeout: 15000 });
  await page.locator(".grid-hits button").first().waitFor({ state: "visible", timeout: 600000 });
  await settled(page);
  expect("Tour in the top bar brings it back, on the review", (await part(page)) === "review" && new URL(page.url()).pathname === "/");
  // the Detection tab's own tab button, from the APs page, comes back here
  await settled(page);
  await page.locator('[data-tour-tab="aps"]').click();
  await page.waitForURL((u) => u.pathname === "/cc.html", { timeout: 15000 });
  await page.locator(".ccres table").first().waitFor({ timeout: 180000 });
  await settled(page);
  expect("the APs tab, pressed on the Events page, goes to the APs page and sets it up", (await page.locator('[data-tour-tab="aps"][aria-selected="true"]').count()) === 1);
  await page.context().close();
}

{ // the old address, light theme, and a narrow window
  const page = await open(800, 700);
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto(url + "tour.html");
  await card(page).waitFor({ timeout: 15000 });
  await page.locator(".grid-hits button").first().waitFor({ state: "visible", timeout: 600000 });
  await settled(page);
  expect("/tour.html leads to the app with the tour open on the review", new URL(page.url()).pathname === "/" && (await part(page)) === "review");
  expect("a narrow window does not scroll sideways", await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
  await page.screenshot({ path: `${out}/narrow.png` });
  await page.context().close();
}

await browser.close();
expect(`the browser asked nothing on the way (${asked.length ? asked.join("; ") : "no dialog"})`, asked.length === 0);
if (errors.length) { console.log("console errors:\n  " + errors.join("\n  ")); failures.push("console errors"); } else console.log("no console errors");
console.log(failures.length ? `${failures.length} FAILED:\n  ${failures.join("\n  ")}` : `all as expected; pictures in ${out}/`);
process.exit(failures.length ? 1 : 0);

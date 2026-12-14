// Drives the AP inspector on the current-clamp page (cc.html, "Inspect APs, one at a time") in Chrome: steps through
// APs and sweeps with the keys, changes settings and sees the marks follow, copies one AP's threshold (every field,
// and as a sentence), the list (TSV, Markdown) and the derivation, keeps the list in a file as it grows, reloads and
// finds the list again, keyed by the files' SHA-256, and times each step from inside the page. Saves pictures.
//
//   node scripts/ap-inspect-check.mjs SYNTHETIC_DIR OUTDIR [NWB_FILE...]
//
// SYNTHETIC_DIR: from `node scripts/synthetic-cc.ts` (model cells with APs every 40 ms, one stored with a ×2 gain so
// its peaks pass +60 mV). NWB_FILE: real recordings, opened all together as a person opens a set, timed from choosing
// them to the first AP shown, then stepped AP by AP and record by record. Needs `npm run build` and
// `npx vite preview --port PORT`; CEREBRO_URL gives the address (default http://localhost:4173/). READ_STORED=1 reads
// NWB records that contradict themselves as their stored numbers in mV and pA, so they can be stepped through too;
// without it they are listed and skipped. Each timed step waits at most 15 s, and a record with no AP is not stepped.
//
// The file the list is kept in is the browser's own save dialog, which a headless browser cannot answer: the check
// puts a stand-in for showSaveFilePicker into the page that keeps what is written in memory, and reads it back.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { launchBrowser } from "./launch-browser.mjs";

const [synth, out, ...nwb] = process.argv.slice(2);
if (!synth || !out) {
  console.error("usage: node scripts/ap-inspect-check.mjs SYNTHETIC_DIR OUTDIR [NWB_FILE...]");
  process.exit(2);
}
mkdirSync(out, { recursive: true });
const url = (process.env.CEREBRO_URL ?? "http://localhost:4173/") + "cc.html";
const browser = await launchBrowser();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
await ctx.grantPermissions(["clipboard-read", "clipboard-write"], { origin: new URL(url).origin });
// a save dialog that answers itself: what the page writes is kept in window.__written
await ctx.addInitScript(() => {
  window.__written = {};
  window.showSaveFilePicker = async (o) => {
    const name = o?.suggestedName ?? "list.csv";
    window.__written[name] ??= "";
    return {
      kind: "file",
      name,
      getFile: async () => new File([window.__written[name]], name),
      createWritable: async () => { let t = ""; return { write: async (x) => void (t += x), close: async () => void (window.__written[name] = t) }; },
      queryPermission: async () => "granted",
      requestPermission: async () => "granted",
    };
  };
});
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
const shot = (name, full = true) => page.screenshot({ path: `${out}/${name}.png`, fullPage: full });
const fail = (why) => { console.error(`FAIL: ${why}`); process.exitCode = 1; };
const timings = [];
const timed = (what, ms) => (timings.push([what, ms]), console.log(`${what}: ${ms.toFixed(0)} ms`));
const median = (xs) => xs.slice().sort((a, b) => a - b)[Math.floor(xs.length / 2)];

const pos = () => page.locator('[aria-label="AP position"]').textContent();
const thr = () => page.locator('[aria-label="Threshold"]').textContent();
const sweepSel = () => page.locator('select[aria-label="Sweep"]').inputValue();
const clip = () => page.evaluate(() => navigator.clipboard.readText());
const at = () => page.evaluate(() => [document.querySelector('[aria-label="AP position"]')?.textContent ?? "", document.querySelector('select[aria-label="Sweep"]')?.value ?? "", document.querySelector('[data-inspector] strong')?.textContent ?? ""].join("|"));
// time from an action to the next painted frame after the page's text says it is done
async function until(action, done) {
  const t0 = Date.now();
  await action();
  await page.waitForFunction(done.fn, done.arg, { timeout: 15000, polling: "raf" });
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  return Date.now() - t0;
}
const moved = (before) => ({
  fn: (b) => [document.querySelector('[aria-label="AP position"]')?.textContent ?? "", document.querySelector('select[aria-label="Sweep"]')?.value ?? "", document.querySelector('[data-inspector] strong')?.textContent ?? ""].join("|") !== b
    || /no later sweep|No AP after|Searched/.test(document.querySelector('[aria-label="Message"]')?.textContent ?? ""),
  arg: before,
});
const press = async (key) => until(() => page.keyboard.press(key), moved(await at()));

// QUIRKY=path/quirky.nwb (tools/make_quirky_nwb.py, with its .answers.json beside it): spike classes, rheobase, the
// bridge view, I·Rs removed, peak against current and the copied fields, against the file's known answers.
// SPEED=dir (make_quirky_nwb.py --speed): all its cells opened at once, and the steps timed. With either set, only
// these run.
const val = (sel) => page.locator(sel).first().textContent().catch(() => "");
async function openNwb(paths) {
  await page.goto(url);
  const t0 = Date.now();
  await page.setInputFiles('input[aria-label="Choose files"]', paths);
  await page.waitForSelector(".rec button", { timeout: 300000 });
  const b = page.getByRole("button", { name: "Read their stored numbers as mV and pA" });
  if (await b.count()) await b.click();
  await page.getByRole("tab", { name: /Inspect APs/ }).click();
  await page.waitForFunction(() => /mV$|no threshold/.test(document.querySelector('[aria-label="Threshold"]')?.textContent ?? ""), null, { timeout: 300000, polling: "raf" });
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  return Date.now() - t0;
}
if (process.env.QUIRKY || process.env.SPEED) {
  if (process.env.QUIRKY) {
    const q = process.env.QUIRKY;
    const ans = JSON.parse(readFileSync(q.replace(/\.nwb$/, ".answers.json"), "utf8"));
    timed("quirky: chosen to first AP", await openNwb([q]));
    const opt = await page.locator('select[aria-label="Sweep"] option:checked').textContent();
    console.log(`opens on: ${opt}; ${await pos()}; class "${await val('[aria-label="Spike class"]')}"; threshold ${await thr()}; corrected "${await val('[aria-label="Corrected threshold"]')}"`);
    console.log(`Rs: "${await val('[aria-label="Rs source"]')}"; ${await val('[aria-label="Current at threshold"]')}`);
    console.log(`peak slope: ${await val('[aria-label="Peak slope"]')}`);
    if (!opt.includes(`+${ans.rheobase_pA} pA`) || !/\(rheobase\)/.test(opt)) fail(`did not open on the rheobase sweep (+${ans.rheobase_pA} pA)`);
    if (!/evoked/.test(await val('[aria-label="Spike class"]'))) fail("the rheobase AP is not evoked");
    const options = await page.locator('select[aria-label="Sweep"] option').allTextContents();
    console.log("sweep menu:\n  " + options.join("\n  "));
    for (const sw of ans.sweeps) {
      const o = options.find((x) => x.startsWith(`sweep ${sw.sweep_number},`)) ?? "";
      const want = sw.aps.length ? `${sw.aps.length} ${sw.aps[0].class.replace(" step", "")}` : /no stimulus/.test(sw.note ?? "") ? "no stimulus" : "no AP";
      if (!o.includes(want)) fail(`sweep ${sw.sweep_number}: menu "${o}" does not say "${want}"`);
    }
    await shot("q1-rheobase");
    // the rheobase AP with Rs set to the known value: the corrected threshold is the true one
    await page.locator('input[aria-label="Rs MOhm"]').fill(String(ans.rs_MOhm));
    await page.locator("body").click({ position: { x: 5, y: 5 } });
    const c20 = await val('[aria-label="Corrected threshold"]');
    console.log(`Rs ${ans.rs_MOhm} by hand: corrected threshold "${c20}" (true ${ans.threshold_true_mV}); "${await val('[aria-label="Current at threshold"]')}"`);
    await page.keyboard.press("c");
    await page.getByText(/^Copied every field/).waitFor();
    const f = Object.fromEntries((await clip()).trim().split("\n").map((l) => l.split("\t")));
    for (const k of ["spike_class", "step_pA", "current_at_threshold_pA", "rs_MOhm", "rs_source", "threshold_corrected_mV", "peak_corrected_mV", "file_sha256", "sweep_number", "method", "cerebro"]) if (!(k in f)) fail(`copied fields lack ${k}`);
    console.log(`copied: class ${f.spike_class}, step ${f.step_pA} pA, I ${f.current_at_threshold_pA} pA, Rs ${f.rs_MOhm} (${f.rs_source}), thr ${f.threshold_mV} → ${f.threshold_corrected_mV}, peak ${f.peak_mV} → ${f.peak_corrected_mV}`);
    if (Math.abs(Number(f.peak_corrected_mV) - ans.peak_true_mV) > 1.5) fail(`corrected peak ${f.peak_corrected_mV} is not near ${ans.peak_true_mV}`);
    await page.locator('button', { hasText: "median jump" }).click();
    // the bridge view
    timed("B bridge view shown", await until(() => page.keyboard.press("b"), { fn: () => !!document.querySelector("[data-bridge]"), arg: null }));
    console.log(`bridge: ${await val('[aria-label="Bridge medians"]')}`.slice(0, 200));
    await page.locator("[data-bridge]").scrollIntoViewIfNeeded();
    await shot("q2-bridge", false);
    await page.evaluate(() => window.scrollTo(0, 0));
    // a rebound AP and a spontaneous one: classed, no correction
    for (const sw of ans.sweeps.filter((x) => x.aps.length && x.aps[0].class !== "evoked").slice(0, 2).concat(ans.sweeps.filter((x) => x.aps[0]?.class === "before step"))) {
      const i = options.findIndex((x) => x.startsWith(`sweep ${sw.sweep_number},`));
      await page.locator('select[aria-label="Sweep"]').selectOption(String(i));
      await page.locator("body").click({ position: { x: 5, y: 5 } });
      await page.waitForFunction((c) => (document.querySelector('[aria-label="Spike class"]')?.textContent ?? "").includes(c), sw.aps[0].class, { timeout: 5000 }).catch(() => fail(`sweep ${sw.sweep_number}: class is not ${sw.aps[0].class}`));
      console.log(`sweep ${sw.sweep_number}: class "${await val('[aria-label="Spike class"]')}", threshold ${await thr()}, ${await val('[aria-label="Current at threshold"]')}`);
      await shot(`q3-sweep${sw.sweep_number}`, false);
    }
    timed("R to the rheobase AP", await press("r"));
    console.log(`R: ${await page.locator('select[aria-label="Sweep"] option:checked').textContent()}, ${await pos()}, ${await val('[aria-label="Spike class"]')}`);
    await page.locator('[aria-label="Peak against current"]').scrollIntoViewIfNeeded();
    await shot("q4-peak-vs-current", false);
  }
  if (process.env.SPEED) {
    const d = process.env.SPEED;
    const fs = readdirSync(d).filter((n) => n.endsWith(".nwb")).sort().map((n) => join(d, n));
    timed(`speed: ${fs.length} files chosen to first AP`, await openNwb(fs));
    console.log(`first: ${await at()}; Rs "${await val('[aria-label="Rs source"]')}"`);
    const st = [];
    for (let i = 0; i < 15; i++) st.push(await press("ArrowRight"));
    timed(`speed: → next AP, median of 15 (max ${Math.max(...st)})`, median(st));
    const sw = [];
    for (let i = 0; i < 5; i++) sw.push(await press("ArrowDown"));
    timed(`speed: ↓ next sweep, median of 5 (max ${Math.max(...sw)})`, median(sw));
    const rc = [];
    for (let i = 0; i < Math.min(8, fs.length - 1); i++) {
      rc.push(await until(() => page.keyboard.press("]"), { fn: (b) => (document.querySelector("[data-inspector] strong")?.textContent ?? "") !== b && /mV$/.test(document.querySelector('[aria-label="Threshold"]')?.textContent ?? ""), arg: await page.locator("[data-inspector] strong").first().textContent() }));
      console.log(`  ${await at()}: Rs "${await val('[aria-label="Rs source"]')}"`);
    }
    timed(`speed: ] next cell to its rheobase AP, median of ${rc.length} (max ${Math.max(...rc)})`, median(rc));
    timed("speed: B bridge view shown", await until(() => page.keyboard.press("b"), { fn: () => !!document.querySelector("[data-bridge]"), arg: null }));
    const bt = [];
    for (let i = 0; i < 5; i++) bt.push(await press("ArrowRight"));
    timed(`speed: → next AP with the bridge view open, median of 5 (max ${Math.max(...bt)})`, median(bt));
    timed("speed: ] next cell with the bridge view open", await until(() => page.keyboard.press("]"), { fn: (b) => (document.querySelector("[data-inspector] strong")?.textContent ?? "") !== b, arg: await page.locator("[data-inspector] strong").first().textContent() }));
    const box = page.locator('[aria-label="Peak against current"] input[type="checkbox"]');
    timed("speed: peaks − I·Rs toggled, plot redrawn", await until(() => box.click(), { fn: () => /corrected peaks/.test(document.querySelector('[aria-label="Peak slope"]')?.textContent ?? ""), arg: null }));
    console.log(`peak slope: ${await val('[aria-label="Peak slope"]')}`);
    await page.evaluate(() => window.scrollTo(0, 0));
    await shot("s1-speed", false);
  }
  console.log("\ntimings (ms):");
  for (const [w, m] of timings) console.log(`  ${m.toFixed(0).padStart(6)}  ${w}`);
  await browser.close();
  if (errors.length) fail("page errors:\n  " + errors.join("\n  "));
  console.log(`pictures in ${out}`);
  process.exit();
}

await page.goto(url);
const files = readdirSync(synth).filter((n) => /\.cc\.(json|f32)$/.test(n)).map((n) => join(synth, n));
await page.setInputFiles('input[aria-label="Choose files"]', files);
await page.waitForSelector(".rec button");
await page.getByRole("button", { name: "Read their stored numbers as mV and pA" }).click();
const hintRecord = await page.locator('[aria-label="Keys for this view"]').textContent();

// no Analyse: the inspector works straight from the opened records, with its settings in view, on the first AP of
// the rheobase sweep
timed("Inspect tab to the first AP shown (model-bridge-10MOhm, 10 kHz)", await until(
  async () => {
    await page.locator(".rec button", { hasText: "model-bridge-10MOhm" }).click();
    await page.getByRole("tab", { name: /Inspect APs/ }).click();
  },
  { fn: () => /mV$/.test(document.querySelector('[aria-label="Threshold"]')?.textContent ?? ""), arg: null },
));
const opened = await page.locator('select[aria-label="Sweep"] option:checked').textContent();
console.log(`first AP: ${opened}, ${await pos()}, threshold ${await thr()}`);
if (!/\(rheobase\)/.test(opened) || !/AP 1 of/.test(await pos())) fail("the inspector did not open on the first AP of the rheobase sweep");
const hintInspect = await page.locator('[aria-label="Keys for this view"]').textContent();
console.log(`left key hint: record view "${hintRecord.slice(0, 40)}…", inspector "${hintInspect.slice(0, 60)}…"`);
if (hintRecord === hintInspect || !/AP inspector keys/.test(hintInspect)) fail("the left panel's key hint did not change to the inspector's keys");
const preset = await page.locator('select[aria-label="Inspector preset"]').inputValue();
console.log(`settings shown: preset "${preset}", d1 ${await page.locator('input[aria-label="d1 cutoff V/s"]').inputValue()} V/s, d2 ${await page.locator('input[aria-label="d2 cutoff V/s²"]').inputValue()} V/s², box2way ${await page.locator('input[aria-label="box2way samples"]').inputValue()}`);
if (!preset) fail("no preset is shown");
for (const l of ["inspect membrane potential", "inspect dV/dt", "inspect d2V/dt2", "inspect phase plot"]) {
  if (!(await page.locator(`canvas[aria-label="${l}"]`).count())) fail(`no "${l}" panel`);
}
const agreeText = await page.locator('[aria-label="Method agreement"]').textContent();
console.log(`agreement: ${agreeText.slice(0, 140)}`);
if (!/spread [\d.]+ mV/.test(agreeText)) fail("the spread across methods is not stated in mV");
await shot("1-first-ap");

// the keys on the page, and the ? overlay
if (!(await page.locator('[aria-label="Keys"] kbd').count())) fail("the keyboard map is not on the page");
await page.keyboard.press("?");
await page.getByRole("dialog", { name: "Inspector keys" }).waitFor();
await shot("1b-help", false);
await page.keyboard.press("Escape");
if (await page.getByRole("dialog", { name: "Inspector keys" }).count()) fail("Esc did not close the help");

// AP by AP with →, then on into the next sweep; each step timed to the painted frame
const before = await pos();
const ms = [];
for (let i = 0; i < 12; i++) ms.push(await press("ArrowRight"));
timed(`→ next AP, median of ${ms.length} (max ${Math.max(...ms)})`, median(ms));
console.log(`after 12 × →: ${before} → ${await pos()}, sweep ${await page.locator('select[aria-label="Sweep"] option:checked').textContent()}`);
await shot("2-after-arrows");
const sweepNow = await sweepSel();
timed("↓ next sweep", await until(() => page.keyboard.press("ArrowDown"), { fn: (s) => document.querySelector('select[aria-label="Sweep"]')?.value !== s, arg: sweepNow }));
if ((await sweepSel()) === sweepNow) fail("↓ did not change the sweep");
timed("R back to the rheobase sweep", await press("r"));

// method 2 (d2) by key, then a cutoff changed live: the threshold moves at once
await page.keyboard.press("2");
const d2a = await thr();
timed("d2 cutoff 10000 → 40000 V/s², threshold updated", await until(
  () => page.locator('input[aria-label="d2 cutoff V/s²"]').fill("40000"),
  { fn: (t) => document.querySelector('[aria-label="Threshold"]')?.textContent !== t, arg: d2a },
));
const d2b = await thr();
console.log(`d2 threshold: ${d2a} at 10000 V/s², ${d2b} at 40000 V/s²`);
if (d2a === d2b) fail("the d2 threshold did not move with its cutoff");
await shot("3-d2-40000");
timed("box2way 7 → 15 samples, threshold updated", await until(
  () => page.locator('input[aria-label="box2way samples"]').fill("15"),
  { fn: (t) => document.querySelector('[aria-label="Threshold"]')?.textContent !== t, arg: d2b },
));
await page.locator('input[aria-label="box2way samples"]').fill("7");
await page.locator('input[aria-label="d2 cutoff V/s²"]').fill("10000");
await page.locator("body").click({ position: { x: 5, y: 5 } });

// keep the list in a file, before the first copy
await page.getByRole("button", { name: "Keep the list in a file" }).click();
await page.getByText(/Written to/).waitFor();

// copy: every field, then the sentence
await page.keyboard.press("c");
await page.getByText(/^Copied every field/).waitFor();
const f = Object.fromEntries((await clip()).trim().split("\n").map((l) => l.split("\t")));
for (const k of ["threshold_mV", "file", "sweep", "sweep_number", "ap_index", "peak_time_s", "method", "param: cutoff", "param: box2way smoothing", "param: search back to", "param: peak window", "sampling_rate_Hz", "response_unit_as_stored", "methods_spread_mV", "cerebro"]) {
  if (!f[k]) fail(`the copied AP has no ${k}`);
}
if (!f.file_sha256 && !f.opened_sha256) fail("the copied AP names no SHA-256 of its file");
console.log(`copied (${Object.keys(f).length} fields): threshold ${f.threshold_mV} mV, ${f.method}, ${f["param: cutoff"]}, ${f.file}, sweep ${f.sweep_number}, AP ${f.ap_index} of ${f.aps_in_sweep}, ${f.sampling_rate_Hz} Hz, spread ${f.methods_spread_mV} mV, ${f.cerebro}`);
await page.keyboard.press("1");
await page.keyboard.press("s");
await page.getByText(/^Copied the sentence/).waitFor();
const sent = await clip();
console.log(`sentence: ${sent.trim()}`);
if (!/^Threshold −?\d+\.\d\d mV by 1st derivative cutoff \(cutoff \d/.test(sent)) fail("the sentence does not start with the threshold and its method");
if (!(await page.locator('[aria-label="In the list"]').count())) fail("the AP does not say it is in the list");
await press("ArrowRight");
await page.keyboard.press("c");

// N: the next AP that needs attention, skipping those already in the list
const attn = [];
for (let i = 0; i < 3; i++) {
  attn.push(await press("n"));
  console.log(`N → ${await at()}: ${(await page.locator('[aria-label="Message"]').textContent()).slice(0, 160)}`);
}
timed(`N next AP needing attention, median of 3 (max ${Math.max(...attn)})`, median(attn));
await shot("3b-attention");

// a zoom kept for the AP shape: zoom on this AP, step, and the next AP like it opens zoomed alike
const vm = page.locator('canvas[aria-label="inspect membrane potential"]');
const box = await vm.boundingBox();
await page.mouse.move(box.x + box.width * 0.35, box.y + 30);
await page.mouse.down();
await page.mouse.move(box.x + box.width * 0.6, box.y + box.height - 40, { steps: 4 });
await page.mouse.up();
await page.getByRole("menuitem", { name: "Horiz expand" }).click();
await press("ArrowLeft");
const keptZoom = await page.getByText(/zoom kept from the last AP of this shape/).count();
console.log(`zoom kept for the next AP of the same shape: ${keptZoom ? "yes" : "no"}`);
await shot("3c-zoom-kept");
await page.keyboard.press("z");

// a record whose peaks pass +60 mV (stored at ×2 gain): flagged, and drawn whole
await page.locator(".rec button", { hasText: "model-gain-x2" }).click();
await page.locator('[aria-label="AP flags"]').waitFor();
const flags = await page.locator('[aria-label="AP flags"]').textContent();
console.log(`model-gain-x2 flags: ${flags}`);
if (!/above \+60 mV/.test(flags)) fail("a peak above +60 mV is not flagged");
await page.keyboard.press("c");
await shot("4-peak-above-60");

// the list: copies as TSV and Markdown, the derivation, saves as CSV, and is in the kept file
const rows = await page.locator("[data-aplist] tbody tr").count();
console.log(`list: ${rows} rows`);
if (rows !== 4) fail(`the list has ${rows} rows, not 4`);
await page.getByRole("button", { name: "Copy list", exact: true }).click();
const listText = await clip();
console.log(`copied list (TSV): ${listText.trim().split("\n").length} lines, ${listText.split("\n")[0].split("\t").length} columns`);
await page.keyboard.press("m");
await page.getByText(/^Copied the list of \d+ as a Markdown/).waitFor();
const md = await clip();
writeFileSync(join(out, "aps.md"), md);
console.log(`Markdown: ${md.split("\n")[0]}`);
if (!/^\| file \| SHA-256/.test(md)) fail("the Markdown table has no header");
await page.keyboard.press("d");
await page.getByText(/^Copied the derivation/).waitFor();
const der = await clip();
writeFileSync(join(out, "derivation.txt"), der);
console.log(`derivation: ${der.split("\n").length} lines; "${der.split("\n").find((l) => /^M1\./.test(l))?.slice(0, 120)}…"`);
for (const want of ["Methods used", "Recordings", "sampling rate", "Vm as stored", "APs (time in s"]) if (!der.includes(want)) fail(`the derivation does not state "${want}"`);
const [dl] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Save list as CSV" }).click()]);
await dl.saveAs(join(out, "aps.csv"));
const csv = readFileSync(join(out, "aps.csv"), "utf8");
console.log(`saved ${dl.suggestedFilename()}: ${csv.trim().split("\n").length} lines; first: ${csv.split("\n")[0].trim()}`);
await page.waitForTimeout(400);
const written = await page.evaluate(() => window.__written);
const [wname, wtext0] = Object.entries(written)[0] ?? ["", ""];
const wtext = wtext0.replace(/^\uFEFF/, "");
console.log(`kept file ${wname}: ${wtext.trim().split("\n").length} lines (${wtext.split("\n").filter((l) => /^[^#]/.test(l)).length - 1} rows)`);
if (wtext.split("\n").filter((l) => /^[^#]/.test(l)).length - 1 !== 4) fail("the kept file does not hold the 4 rows");
await page.locator("[data-aplist]").scrollIntoViewIfNeeded();
await shot("5-list");
await page.getByRole("button", { name: "Light" }).click();
await page.evaluate(() => window.scrollTo(0, 0));
await shot("6-light");
await page.getByRole("button", { name: "Dark" }).click();

// a reload keeps the list; with other files open it is kept apart, and says which files it is from
await page.reload();
await page.setInputFiles('input[aria-label="Choose files"]', files);
await page.waitForSelector(".rec button");
await page.getByRole("button", { name: "Read their stored numbers as mV and pA" }).click();
await page.getByRole("tab", { name: /Inspect APs/ }).click();
const afterReload = await page.locator("[data-aplist] tbody tr").count();
console.log(`after a reload, the same files: ${afterReload} rows`);
if (afterReload !== 4) fail(`a reload kept ${afterReload} rows, not 4`);
const one = files.filter((p) => p.includes("model-balanced"));
await page.reload();
await page.setInputFiles('input[aria-label="Choose files"]', one);
await page.waitForSelector(".rec button");
await page.getByRole("tab", { name: /Inspect APs/ }).click();
const shownOther = await page.locator("[data-aplist] tbody tr").count();
const away = await page.locator('[aria-label="Rows from other files"]').textContent().catch(() => "");
console.log(`another file open: ${shownOther} rows shown; "${away.slice(0, 150)}"`);
if (shownOther !== 0 || !/4 more rows/.test(away)) fail("rows from files not open are shown as this file's, or not said to be elsewhere");
await shot("6b-other-files");

// closing a tab whose list is in no file asks first
{
  const p2 = await ctx.newPage();
  await p2.goto(url);
  await p2.evaluate(() => indexedDB.deleteDatabase("cerebro-cc"));
  await p2.reload();
  await p2.setInputFiles('input[aria-label="Choose files"]', one);
  await p2.waitForSelector(".rec button");
  await p2.getByRole("tab", { name: /Inspect APs/ }).click();
  await p2.locator('[aria-label="Threshold"]').waitFor();
  await p2.locator("body").click({ position: { x: 5, y: 5 } });
  await p2.keyboard.press("c");
  await p2.getByText(/^Copied every field/).waitFor();
  let asked = false;
  p2.on("dialog", (d) => ((asked = d.type() === "beforeunload"), void d.dismiss()));
  await p2.close({ runBeforeUnload: true });
  await new Promise((r) => setTimeout(r, 500));
  console.log(`closing a tab with a list in no file: ${asked ? "asked first" : "not asked"}`);
  if (!asked) fail("closing the tab with an unsaved list did not ask");
}

if (nwb.length) {
  await page.reload();
  const t0 = Date.now();
  await page.setInputFiles('input[aria-label="Choose files"]', nwb);
  await page.waitForSelector(".rec button", { timeout: 300000 });
  const tOpen = Date.now() - t0;
  const n = await page.locator(".rec button").count();
  // READ_STORED=1: records that contradict themselves are read as their stored numbers in mV and pA (look first)
  if (process.env.READ_STORED && (await page.getByRole("button", { name: "Read their stored numbers as mV and pA" }).count())) {
    await page.getByRole("button", { name: "Read their stored numbers as mV and pA" }).click();
    console.log("records that contradict themselves: read as stored mV and pA (READ_STORED)");
  }
  await page.getByRole("tab", { name: /Inspect APs/ }).click();
  await page.waitForFunction(() => /mV$|no threshold/.test(document.querySelector('[aria-label="Threshold"]')?.textContent ?? "") || /contradicts itself|left out|No AP crosses/.test(document.querySelector("[data-inspector]")?.textContent ?? ""), null, { timeout: 120000, polling: "raf" });
  const tAp = Date.now() - t0;
  timed(`${nwb.length} NWB files chosen to ${n} records listed`, tOpen);
  timed(`${nwb.length} NWB files chosen to first AP shown`, tAp);
  console.log(`first record: ${await at()}, threshold ${await thr().catch(() => "?")}`);
  await shot("7-nwb-first", false);
  const step = [], rec = [], skipped = [];
  for (let r = 0; r < Math.min(n, 12); r++) {
    const readable = (await page.locator('[aria-label="AP position"]').count()) > 0 && !/^no AP/.test(await pos());
    if (readable) for (let i = 0; i < 4; i++) step.push(await press("ArrowRight").catch(() => NaN));
    else skipped.push(await page.locator("[data-inspector] strong").first().textContent().catch(() => "?"));
    console.log(`  ${await at()}: ${await thr().catch(() => "no AP")} · ${(await page.locator('[aria-label="Method agreement"]').textContent().catch(() => "")).slice(0, 70)}`);
    if (r === 0) await shot("7b-nwb-stepped", false);
    if (r + 1 < n) rec.push(await until(() => page.keyboard.press("]"), { fn: (b) => (document.querySelector("[data-inspector] strong")?.textContent ?? "") !== b, arg: await page.locator("[data-inspector] strong").first().textContent() }).catch(() => NaN));
  }
  if (skipped.length) console.log(`  not stepped (no reading chosen, or no AP): ${skipped.join(", ")}`);
  const ok = step.filter(Number.isFinite);
  timed(`NWB → next AP, median of ${ok.length} (max ${Math.max(...ok)})`, median(ok));
  const okr = rec.filter(Number.isFinite);
  if (okr.length) timed(`NWB ] next record to its rheobase AP, median of ${okr.length} (max ${Math.max(...okr)})`, median(okr));
  const nt = [];
  await page.keyboard.press("[");
  for (let i = 0; i < 3; i++) nt.push(await press("n").catch(() => NaN));
  timed(`NWB N next AP needing attention, median of 3 (max ${Math.max(...nt.filter(Number.isFinite))})`, median(nt));
  console.log(`  N: ${(await page.locator('[aria-label="Message"]').textContent().catch(() => "")).slice(0, 160)}`);
  await shot("7c-nwb-attention", false);
}

console.log("\ntimings (ms):");
for (const [w, m] of timings) console.log(`  ${m.toFixed(0).padStart(6)}  ${w}`);
await browser.close();
if (errors.length) fail("page errors:\n  " + errors.join("\n  "));
console.log(`pictures in ${out}`);

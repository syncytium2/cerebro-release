// A headless browser for the checks. The installed Chrome will not start a
// second, automated copy while a person has it open ("Opening in existing
// browser session"), so the Chromium builds the automation library keeps in
// %LOCALAPPDATA%/ms-playwright (on a Mac, ~/Library/Caches/ms-playwright) are tried first, newest first, then Chrome and Edge.
// CEREBRO_BROWSER=chrome (or msedge) forces one of those.

import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright-core";

export async function launchBrowser() {
  const tried = [];
  if (!process.env.CEREBRO_BROWSER) {
    // Windows keeps them in %LOCALAPPDATA%, a Mac in ~/Library/Caches
    const mac = process.platform === "darwin";
    const root = mac ? join(homedir(), "Library", "Caches", "ms-playwright") : join(process.env.LOCALAPPDATA ?? "", "ms-playwright");
    const builds = existsSync(root) ? readdirSync(root).filter((n) => /^chromium-\d+$/.test(n)).sort((a, b) => Number(b.slice(9)) - Number(a.slice(9))) : [];
    const app = (sub, name) => join(sub, `${name}.app`, "Contents", "MacOS", name);
    const subs = mac
      ? ["chrome-mac-arm64", "chrome-mac"].flatMap((d) => [app(d, "Google Chrome for Testing"), app(d, "Chromium")])
      : ["chrome-win64", "chrome-win"].map((d) => join(d, "chrome.exe"));
    for (const build of builds) {
      for (const sub of subs) {
        const executablePath = join(root, build, sub);
        if (!existsSync(executablePath)) continue;
        try {
          return await chromium.launch({ executablePath, headless: true });
        } catch (e) {
          tried.push(`${build}: ${String(e).split("\n")[0]}`);
        }
      }
    }
  }
  for (const channel of process.env.CEREBRO_BROWSER ? [process.env.CEREBRO_BROWSER] : ["chrome", "msedge"]) {
    try {
      return await chromium.launch({ channel, headless: true });
    } catch (e) {
      tried.push(`${channel}: ${String(e).split("\n")[0]}`);
    }
  }
  throw new Error(`no browser could be started:\n  ${tried.join("\n  ")}`);
}

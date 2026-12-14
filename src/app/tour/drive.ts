// How the live tour presses the page's own controls (live.ts): find one, bring it into view, outline it long enough
// to be seen, then click it as a person would. Nothing here knows what a control does.

import type { Action, Find } from "./live.ts";

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const shown = (el: Element) => {
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
};

/** The control a Find names, or null: the first selector with a match, a shown match before a hidden one. */
export function find(f: Find, root: ParentNode = document): HTMLElement | null {
  const re = f.text ? new RegExp(f.text) : null;
  for (const css of f.css) {
    const all = [...root.querySelectorAll<HTMLElement>(css)].filter((el) => !re || re.test((el.textContent ?? "").trim()));
    if (all.length) return all.find(shown) ?? all[0];
  }
  return null;
}

async function waitFor<T>(what: () => T | null | false | undefined, seconds: number, stopped: () => boolean): Promise<T | null> {
  const end = Date.now() + seconds * 1000;
  for (;;) {
    const got = what();
    if (got) return got;
    if (stopped() || Date.now() > end) return null;
    await sleep(120);
  }
}

const OUTLINE = "tour-pressing";

/** Outline a control and bring it into view; the outline is taken off by the returned function. */
export function point(el: HTMLElement): () => void {
  el.scrollIntoView({ block: "center", inline: "nearest", behavior: "auto" });
  el.classList.add(OUTLINE);
  return () => el.classList.remove(OUTLINE);
}

/**
 * Run a part's actions in order. `say` is told what is being pressed or waited for. Resolves to null when all are
 * done, else to a sentence on what could not be done. `stopped` ends it early (the card was closed).
 */
export async function run(actions: Action[], say: (text: string) => void, stopped: () => boolean, dwell = 700): Promise<string | null> {
  for (const a of actions) {
    if (stopped()) return "Stopped.";
    if (a.do === "pause") {
      await sleep(a.ms);
      continue;
    }
    if (a.do === "wait") {
      say(`Waiting for ${a.says}…`);
      if (!(await waitFor(() => find(a.find), a.seconds, stopped))) return `${a.says} did not appear.`;
      continue;
    }
    if (a.do === "click" && a.unless && find(a.unless)) continue;
    say(`Pressing: ${a.says}`);
    // there, and able to be pressed: a button is often disabled until the page has finished the step before
    const el = await waitFor(() => {
      const e = find(a.find);
      return e && !(e as HTMLButtonElement).disabled ? e : null;
    }, 20, stopped);
    if (!el) return `“${a.says}” is not on the page, or cannot be pressed now.`;
    const off = point(el);
    await sleep(shown(el) ? dwell : 0);
    if (a.do === "select") {
      const sel = el as HTMLSelectElement;
      if (![...sel.options].some((o) => o.value === a.value)) {
        off();
        return `“${a.value}” is not among the presets.`;
      }
      sel.value = a.value;
      sel.dispatchEvent(new Event("change", { bubbles: true }));
    } else {
      el.click();
    }
    await sleep(250);
    off();
  }
  return null;
}

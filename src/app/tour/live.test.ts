// The live tour: a tab for each kind of analysis; the card says what the setup pressed and what each part will press;
// none names a recording.

import { describe, expect, it } from "vitest";
import { tabOf, TOUR_AP_PRESET, TOUR_TABS, TOUR_VGIC, tourPage, type Action } from "./live.ts";
import { PRESETS } from "../../core/apQc.ts";

// a choice a person would otherwise make: a named button or switch, or a value chosen
const named = (a: Action): string | null =>
  a.do === "select" ? a.value : a.do === "click" && /^[A-Z]/.test(a.says) && !a.says.includes(":") ? a.says : null;

describe("the live tour", () => {
  it("has the tabs Detection, APs and VGIC, in that order, and opens on Detection", () => {
    expect(TOUR_TABS.map((t) => t.label)).toEqual(["Detection", "APs", "VGIC"]);
    expect(TOUR_TABS.map((t) => t.page)).toEqual(["/", "/cc.html", null]);
    expect(tabOf("/")).toBe(0);
    expect(tabOf("/cc.html")).toBe(1);
  });

  it("Detection opens on the 5 by 5 review: its setup ends on detected events, and its first part is the grid", () => {
    const d = TOUR_TABS[0];
    expect(d.parts[0].id).toBe("review");
    expect(d.parts[0].point.css).toEqual([".grid-wrap"]);
    expect(d.setup.some((a) => a.do === "click" && a.says === "Detect every series")).toBe(true);
  });

  it("each tab with a page says every choice its setup made, and each part every control it will press", () => {
    for (const t of TOUR_TABS.filter((x) => x.page)) {
      expect(t.ready, t.id).not.toBeNull();
      for (const a of t.setup) if (named(a)) expect(t.arrived, `${t.id}: ${named(a)}`).toContain(named(a));
      expect(t.parts.length, t.id).toBeGreaterThan(0);
      for (const p of t.parts) {
        expect(p.tryThis.length, p.id).toBeGreaterThan(20);
        expect(p.lookFor.length, p.id).toBeGreaterThan(20);
        expect(p.body.length, p.id).toBeGreaterThan(0);
        for (const a of p.actions) if (named(a)) expect(p.tryThis, `${p.id}: ${named(a)}`).toContain(named(a));
      }
    }
    expect(new Set(TOUR_TABS.flatMap((t) => t.parts.map((p) => p.id))).size).toBe(TOUR_TABS.flatMap((t) => t.parts).length);
  });

  it("VGIC has no page and says so, without claiming more than the port has", () => {
    const v = TOUR_TABS[2];
    expect(v.parts).toEqual([]);
    expect(TOUR_VGIC).toContain("no page yet");
  });

  it("the preset it chooses on the APs page is one of the page's presets", () => {
    expect(Object.keys(PRESETS)).toContain(TOUR_AP_PRESET);
  });

  it("names no recording of the lab's", () => {
    // a date code with a cell letter (20260924a) is how the lab names a recording
    expect(JSON.stringify(TOUR_TABS) + TOUR_VGIC).not.toMatch(/\b20\d{6}[a-z]\b/);
  });

  it("knows its two pages", () => {
    expect(tourPage("/")).toBe("/");
    expect(tourPage("/index.html")).toBe("/");
    expect(tourPage("/cc.html")).toBe("/cc.html");
    expect(tourPage("/methods.html")).toBeNull();
  });
});

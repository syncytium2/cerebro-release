// Dark or light. Dark is where the app starts (Tony, 2026-11-12); the choice is
// kept in the browser. The canvases read their colours from CSS when they
// draw, so they take `useTheme()` as a reason to draw again.

import { useSyncExternalStore } from "react";

export type Theme = "dark" | "light";
const KEY = "cerebro.theme";
const listeners = new Set<() => void>();

function stored(): Theme {
  try {
    return localStorage.getItem(KEY) === "light" ? "light" : "dark";
  } catch {
    return "dark";
  }
}
let theme: Theme = typeof document === "undefined" ? "dark" : stored();
if (typeof document !== "undefined") document.documentElement.dataset.theme = theme;

export function setTheme(next: Theme): void {
  theme = next;
  document.documentElement.dataset.theme = next;
  try {
    localStorage.setItem(KEY, next);
  } catch {
    // the choice still holds for this visit
  }
  for (const l of listeners) l();
}

export function useTheme(): Theme {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => theme,
    () => "dark" as Theme,
  );
}

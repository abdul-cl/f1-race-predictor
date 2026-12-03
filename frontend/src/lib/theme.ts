// Light and dark themes. The choice lives on <html data-theme>, set before first paint by the
// script in index.html: a saved choice wins, otherwise the device setting (and we keep following
// the device until someone picks a theme themselves).
import { useSyncExternalStore } from "react";

import { reducedMotion } from "./motion";

export type Theme = "light" | "dark";

const KEY = "gc-theme";
const BAR = { light: "#eceef1", dark: "#1f2125" };
const listeners = new Set<() => void>();

export function getTheme(): Theme {
  return typeof document !== "undefined" && document.documentElement.dataset.theme === "light" ? "light" : "dark";
}

function paint(theme: Theme) {
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", BAR[theme]);
  listeners.forEach((fn) => fn());
}

/** Switch theme. With `from` (the switch's position), the new theme wipes out from that point. */
export function setTheme(theme: Theme, from?: { x: number; y: number }) {
  try {
    localStorage.setItem(KEY, theme);
  } catch {
    /* private mode: the choice just isn't remembered */
  }
  const doc = document as Document & { startViewTransition?: (cb: () => void) => { ready: Promise<void> } };
  if (!from || !doc.startViewTransition || reducedMotion()) {
    paint(theme);
    return;
  }
  const radius = Math.hypot(Math.max(from.x, innerWidth - from.x), Math.max(from.y, innerHeight - from.y));
  const t = doc.startViewTransition(() => paint(theme));
  t.ready
    .then(() => {
      document.documentElement.animate(
        { clipPath: [`circle(0px at ${from.x}px ${from.y}px)`, `circle(${radius}px at ${from.x}px ${from.y}px)`] },
        { duration: 520, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)", pseudoElement: "::view-transition-new(root)" },
      );
    })
    .catch(() => {});
}

function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function useTheme(): Theme {
  return useSyncExternalStore(subscribe, getTheme, () => "dark");
}

// follow the device setting until a theme has been picked on the site
if (typeof window !== "undefined" && window.matchMedia) {
  window.matchMedia("(prefers-color-scheme: light)").addEventListener("change", (e) => {
    let saved: string | null = null;
    try {
      saved = localStorage.getItem(KEY);
    } catch {
      /* ignore */
    }
    if (saved !== "light" && saved !== "dark") paint(e.matches ? "light" : "dark");
  });
}

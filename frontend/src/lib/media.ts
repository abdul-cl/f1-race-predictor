import { useEffect, useState } from "react";

/** Phones, tablets and narrow windows: where hover can't be relied on and there's little room. */
export const TOUCH = "(max-width: 767px), (hover: none)";
/** Phone width: too narrow for a full table. */
export const NARROW = "(max-width: 639px)";

/** A live CSS media query: true while it matches. */
export function useMedia(query: string): boolean {
  const [on, setOn] = useState(() => typeof window !== "undefined" && !!window.matchMedia?.(query).matches);
  useEffect(() => {
    const mq = window.matchMedia?.(query);
    if (!mq) return;
    const change = () => setOn(mq.matches);
    change();
    mq.addEventListener("change", change);
    return () => mq.removeEventListener("change", change);
  }, [query]);
  return on;
}

/** A tiny tick under the thumb, where the phone can do it (Android; iPhones ignore it). */
export function tick() {
  try {
    navigator.vibrate?.(4);
  } catch {
    // not allowed yet (no tap on the page so far): nothing to do
  }
}

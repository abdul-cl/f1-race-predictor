import { useEffect, useState } from "react";

/** Whether the header is out of the way, and the scroll position it last judged from. */
export interface ScrollState {
  hidden: boolean;
  lastY: number;
}

/** It never hides this close to the top of the page. */
export const HIDE_AFTER = 120;
/** Moves smaller than this (a trackpad's tremble) don't count either way. */
export const JITTER = 4;

/** The header slides away as you scroll down, and comes back the moment you scroll up. */
export function nextHeaderHidden(s: ScrollState, y: number): ScrollState {
  if (y <= HIDE_AFTER) return { hidden: false, lastY: y };
  if (Math.abs(y - s.lastY) < JITTER) return s;
  return { hidden: y > s.lastY, lastY: y };
}

/** Whether the header should be out of the way right now: only on screens matching `query`
 * (laptops and up); on smaller ones it always stays. */
export function useHideOnScroll(query = "(min-width: 1024px)"): boolean {
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia(query);
    let state: ScrollState = { hidden: false, lastY: window.scrollY };
    let raf = 0;
    const update = () => {
      raf = 0;
      state = nextHeaderHidden(state, window.scrollY);
      setHidden(mq.matches && state.hidden);
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(update);
    };
    const onChange = () => {
      state = { hidden: false, lastY: window.scrollY };
      setHidden(false);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    mq.addEventListener("change", onChange);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("scroll", onScroll);
      mq.removeEventListener("change", onChange);
    };
  }, [query]);
  return hidden;
}

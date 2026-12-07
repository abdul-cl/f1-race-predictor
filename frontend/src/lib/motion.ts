// Motion for the whole site: GSAP (+ ScrollTrigger, Flip, DrawSVG) and Lenis smooth scrolling.
// Lenis runs on GSAP's ticker and reports every scroll to ScrollTrigger, so scroll-driven animations follow
// the smoothed position exactly. With "reduce motion" switched on, Lenis never starts and animations jump
// straight to their end state.
import { useGSAP } from "@gsap/react";
import { gsap } from "gsap";
import { DrawSVGPlugin } from "gsap/DrawSVGPlugin";
import { Flip } from "gsap/Flip";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { SplitText } from "gsap/SplitText";
import Lenis from "lenis";
import "lenis/dist/lenis.css";
import { type RefObject, useEffect, useState } from "react";

gsap.registerPlugin(ScrollTrigger, Flip, DrawSVGPlugin, SplitText, useGSAP);

export { DrawSVGPlugin, Flip, gsap, ScrollTrigger, SplitText, useGSAP };

const QUERY = "(prefers-reduced-motion: reduce)";

export const reducedMotion = (): boolean =>
  typeof window !== "undefined" && !!window.matchMedia?.(QUERY).matches;

/** Live "reduce motion" preference. */
export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(reducedMotion);
  useEffect(() => {
    const mq = window.matchMedia?.(QUERY);
    if (!mq) return;
    const onChange = () => setReduced(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  return reduced;
}

let lenis: Lenis | null = null;

/** Start smooth scrolling once. A long, eased glide: the page keeps a little momentum, like a car off throttle. */
export function startLenis(): Lenis | null {
  if (lenis || reducedMotion()) return lenis;
  lenis = new Lenis({
    duration: 1.15,
    easing: (t) => 1 - Math.pow(1 - t, 4),
    wheelMultiplier: 0.95,
    touchMultiplier: 1.4,
    autoRaf: false,
  });
  lenis.on("scroll", ScrollTrigger.update);
  gsap.ticker.add((time) => lenis?.raf(time * 1000));
  gsap.ticker.lagSmoothing(0);
  return lenis;
}

export const getLenis = () => lenis;

/** Jump to the top (route changes). */
export function scrollToTop(): void {
  if (lenis) lenis.scrollTo(0, { immediate: true, force: true });
  else window.scrollTo(0, 0);
}

/**
 * A table or list comes in the way the timing tower does on TV: row by row from the top, each sliding in
 * from the left. Once, when it scrolls into view, and again whenever `deps` change (a different race).
 */
export function useTowerIn(scope: RefObject<HTMLElement | null>, rows: string, deps: unknown[] = []) {
  useGSAP(
    () => {
      const root = scope.current;
      if (!root || reducedMotion()) return;
      const items = gsap.utils.toArray<HTMLElement>(rows, root);
      if (!items.length) return;
      const tl = gsap.timeline({ scrollTrigger: { trigger: root, start: "top 88%", once: true } });
      items.forEach((row, i) => {
        const parts = row.tagName === "TR" ? Array.from(row.children) : [row];
        tl.from(parts, { x: -18, autoAlpha: 0, duration: 0.45, ease: "power3.out" }, Math.min(i, 24) * 0.035);
      });
    },
    { scope, dependencies: deps, revertOnUpdate: true },
  );
}

const seenOnce = new Map<Element, () => void>();
let watcher: IntersectionObserver | null = null;
/** Call `then` the first time the element comes on screen (one shared observer for the whole page). */
export function onceOnScreen(el: Element, then: () => void): () => void {
  if (typeof IntersectionObserver === "undefined") {
    then();
    return () => {};
  }
  watcher ??= new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        seenOnce.get(e.target)?.();
        seenOnce.delete(e.target);
        watcher?.unobserve(e.target);
      }
    },
    { rootMargin: "0px 0px -8% 0px" },
  );
  seenOnce.set(el, then);
  watcher.observe(el);
  return () => {
    seenOnce.delete(el);
    watcher?.unobserve(el);
  };
}

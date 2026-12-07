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
import { useEffect, useState } from "react";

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

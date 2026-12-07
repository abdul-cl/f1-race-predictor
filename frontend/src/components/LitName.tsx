import { useLayoutEffect, useRef, useState } from "react";

import { tick } from "../lib/media";
import { gsap, reducedMotion, useGSAP } from "../lib/motion";

/**
 * A name written in light, the way the rest of the site draws a race. It starts as a faint outline. A
 * comet in the team's colour races along underneath, and each letter flashes white as the comet reaches
 * it, then cools to a glow in the team colour, as the races in the intro do when the comet reaches
 * them. The comet's trail cools into a line under the name, and once the title is decided a chequered
 * flag sweeps along it. Tap it to run it again. With "reduce motion" the name is simply lit.
 *
 * The name is shrunk to fit its space, so a long surname still sits on one line on a phone.
 */
export function LitName({
  text,
  colour,
  label,
  className = "",
  delay = 0,
  duration = 1,
  chequer = false,
  thin = false,
}: {
  text: string;
  colour: string;
  /** what a tap does, for screen readers */
  label: string;
  className?: string;
  delay?: number;
  duration?: number;
  /** the title is decided: the chequered flag falls once the comet has passed */
  chequer?: boolean;
  /** a slimmer line under it, for the second name */
  thin?: boolean;
}) {
  const root = useRef<HTMLButtonElement>(null);
  const words = useRef<HTMLSpanElement>(null);
  const [run, setRun] = useState(0);

  // fit the name to the room it has, whatever its length
  useLayoutEffect(() => {
    const btn = root.current;
    const name = words.current;
    const room = btn?.parentElement;
    if (!btn || !name || !room) return;
    const fit = () => {
      name.style.fontSize = "";
      const base = parseFloat(getComputedStyle(name).fontSize);
      const need = name.scrollWidth;
      const has = room.clientWidth;
      if (need > has && need > 0) name.style.fontSize = `${Math.floor(((base * has) / need) * 0.98)}px`;
    };
    fit();
    document.fonts?.ready.then(fit);
    const ro = new ResizeObserver(fit);
    ro.observe(room);
    return () => ro.disconnect();
  }, [text]);

  useGSAP(
    () => {
      const el = root.current;
      const name = words.current;
      if (!el || !name) return;
      const letters = gsap.utils.toArray<HTMLElement>("[data-letter]", el);
      const head = el.querySelector<HTMLElement>("[data-head]")!;
      const hot = el.querySelector<HTMLElement>("[data-hot]")!;
      const line = el.querySelector<HTMLElement>("[data-line]")!;
      const flag = el.querySelector<HTMLElement>("[data-flag]");
      const glow = el.querySelector<HTMLElement>("[data-glow]")!;
      letters.forEach((l) => l.classList.remove("lit", "on"));
      if (reducedMotion()) {
        letters.forEach((l) => l.classList.add("on"));
        gsap.set(line, { scaleX: 1 });
        gsap.set([head, hot], { autoAlpha: 0 });
        gsap.set(glow, { opacity: 0.4 });
        if (flag) gsap.set(flag, { clipPath: "inset(0 0% 0 0)" });
        return;
      }
      gsap.set(line, { scaleX: 0 });
      gsap.set([head, hot], { autoAlpha: 0, x: 0 });
      gsap.set(glow, { opacity: 0 });
      if (flag) gsap.set(flag, { clipPath: "inset(0 100% 0 0)" });
      let width = name.offsetWidth || 1;
      let centres: number[] = [];
      let next = 0;
      const pos = { x: -0.06 * width }; // it comes in from just off the left of the name
      const tl = gsap.timeline({ delay });
      tl.to(pos, {
        duration,
        ease: "power2.in", // it gathers speed down the straight
        onStart: () => {
          // measured as it sets off, once the type has settled
          width = name.offsetWidth || 1;
          centres = letters.map((l) => l.offsetLeft + l.offsetWidth / 2);
          gsap.set([head, hot], { autoAlpha: 1 });
        },
        x: () => name.offsetWidth * 1.08,
        onUpdate: () => {
          head.style.transform = `translateX(${pos.x}px)`;
          hot.style.transform = `translateX(${pos.x}px)`;
          line.style.transform = `scaleX(${Math.max(0, Math.min(1, pos.x / width))})`;
          while (next < letters.length && centres[next] <= pos.x) letters[next++].classList.add("lit");
        },
      })
        .to([head, hot], { autoAlpha: 0, duration: 0.25 }, ">-0.08")
        .to(glow, { opacity: 0.45, duration: 0.9, ease: "power2.out" }, "<");
      if (flag) tl.to(flag, { clipPath: "inset(0 0% 0 0)", duration: 0.7, ease: "power2.inOut" }, "<0.05");
      return () => tl.kill();
    },
    { scope: root, dependencies: [run, text, delay, duration], revertOnUpdate: true },
  );

  return (
    <button
      ref={root}
      type="button"
      title="Run it again"
      aria-label={label}
      onClick={() => {
        tick();
        setRun((n) => n + 1);
      }}
      className="lit-name relative isolate inline-block max-w-full cursor-pointer rounded-lg text-left outline-none focus-visible:ring-2 focus-visible:ring-paint focus-visible:ring-offset-4 focus-visible:ring-offset-asphalt-900"
      style={{ ["--team" as string]: colour }}
    >
      <span
        data-glow
        aria-hidden="true"
        className="pointer-events-none absolute -inset-x-[8%] -inset-y-[45%] -z-10 rounded-full opacity-0"
        style={{ background: `radial-gradient(closest-side, color-mix(in srgb, ${colour} 55%, transparent), transparent)` }}
      />
      <span ref={words} aria-hidden="true" className={`display block whitespace-nowrap leading-[0.95] ${className}`}>
        {[...text].map((ch, i) => (
          <span key={i} data-letter className="lit-letter">
            {ch}
          </span>
        ))}
      </span>
      {/* the track the comet runs along: its trail cools into the line, and the flag falls over it */}
      <span aria-hidden="true" className={`relative block ${thin ? "mt-2 h-1.5" : "mt-3 h-2.5"}`}>
        <span
          data-line
          className={`absolute inset-x-0 top-1/2 origin-left -translate-y-1/2 rounded-full ${thin ? "h-[2px]" : "h-[3px]"}`}
          style={{ background: colour, boxShadow: `0 0 12px ${colour}` }}
        />
        {chequer && <span data-flag className="chequer absolute inset-0" />}
        <span
          data-hot
          className="absolute top-1/2 h-[3px] w-[45%] -translate-y-1/2 rounded-full"
          style={{ left: "-45%", background: `linear-gradient(90deg, transparent, ${colour} 70%, #ffffff)` }}
        />
        <span
          data-head
          className="absolute top-1/2 -ml-3 h-2 w-6 -translate-y-1/2 rounded-full bg-white"
          style={{ left: 0, boxShadow: `0 0 10px #ffffff, 0 0 22px ${colour}, 0 0 44px ${colour}` }}
        />
      </span>
    </button>
  );
}

import { useEffect, useRef, useState } from "react";

import { gsap, reducedMotion } from "../lib/motion";

const SEEN = "gc-intro";
// the warp's light, in team colours and timing purple
const LIGHT = ["#b36bff", "#f6f5ef", "#00d7b6", "#ff8000", "#ed1131", "#4781d7", "#f6f5ef"];

/**
 * The first time someone lands on the homepage in a visit: the five start lights come on one by one,
 * go out, and the screen pulls into a vortex of light streaks that clears to reveal the night track.
 * About three seconds; a click, a key or a scroll skips it. Never with "reduce motion", never twice in
 * a visit, and only on the homepage. While it plays, headlines underneath wait for it to finish
 * (see Headline), so their entrance is the last beat of the intro rather than happening out of sight.
 */
export function Intro() {
  const [on, setOn] = useState(() => {
    if (typeof window === "undefined" || window.location.pathname !== "/" || reducedMotion()) return false;
    if (sessionStorage.getItem(SEEN)) return false;
    document.documentElement.dataset.intro = "playing"; // before any headline underneath sets itself up
    return true;
  });
  const root = useRef<HTMLDivElement>(null);
  const lights = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (!on || !root.current || !lights.current || !canvas.current) return;
    sessionStorage.setItem(SEEN, "1");
    const el = root.current;
    const cv = canvas.current;
    const ctx = cv.getContext("2d");
    let raf = 0;
    let ended = false;

    const finish = () => {
      if (ended) return;
      ended = true;
      cancelAnimationFrame(raf);
      delete document.documentElement.dataset.intro;
      window.dispatchEvent(new Event("gc:intro-done"));
      setOn(false);
    };

    // the vortex: streaks flying out from the centre, faster and faster, swirling a little
    const warp = () => {
      if (!ctx) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 1.75);
      const w = window.innerWidth;
      const h = window.innerHeight;
      cv.width = Math.round(w * dpr);
      cv.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const cx = w / 2;
      const cy = h / 2;
      const reach = Math.hypot(cx, cy);
      const streaks = Array.from({ length: 420 }, () => ({
        a: Math.random() * Math.PI * 2,
        r: Math.random() * reach * 0.3,
        v: 0.4 + Math.random() * 1.2,
        c: LIGHT[Math.floor(Math.random() * LIGHT.length)],
        wdt: 0.6 + Math.random() * 1.8,
      }));
      let t0 = 0;
      const frame = (t: number) => {
        if (!t0) t0 = t;
        const s = (t - t0) / 1000; // seconds into the warp
        const speed = 240 + 2600 * s * s; // accelerating
        ctx.globalCompositeOperation = "source-over";
        ctx.fillStyle = "rgba(5,6,8,0.28)"; // motion blur
        ctx.fillRect(0, 0, w, h);
        ctx.globalCompositeOperation = "lighter";
        ctx.lineCap = "round";
        for (const p of streaks) {
          const r0 = p.r;
          p.r += speed * p.v * (1 / 60) * (0.35 + p.r / reach);
          p.a += 0.35 * (1 / 60); // the swirl
          if (p.r > reach * 1.1) {
            p.r = Math.random() * 40;
            continue;
          }
          ctx.strokeStyle = p.c;
          ctx.globalAlpha = Math.min(1, 0.25 + p.r / reach);
          ctx.lineWidth = p.wdt * (0.6 + p.r / reach * 2.2);
          ctx.beginPath();
          ctx.moveTo(cx + Math.cos(p.a) * r0, cy + Math.sin(p.a) * r0);
          ctx.lineTo(cx + Math.cos(p.a) * p.r, cy + Math.sin(p.a) * p.r);
          ctx.stroke();
        }
        ctx.globalAlpha = 1;
        raf = requestAnimationFrame(frame);
      };
      raf = requestAnimationFrame(frame);
    };

    const lamps = lights.current.querySelectorAll<HTMLElement>("[data-lamp]");
    const tl = gsap.timeline({ onComplete: finish });
    lamps.forEach((lamp, i) =>
      tl.to(lamp, { backgroundColor: "#ff2a1f", boxShadow: "0 0 30px 8px rgba(255,42,31,0.6)", duration: 0.06 }, 0.3 + i * 0.3),
    );
    // lights out, and away we go
    tl.to(lamps, { backgroundColor: "#2a0b0a", boxShadow: "0 0 0 0 rgba(0,0,0,0)", duration: 0.05 }, "+=0.6");
    tl.call(warp, [], "<");
    tl.to(lights.current, { scale: 1.6, autoAlpha: 0, duration: 0.35, ease: "power2.in" }, "<");
    tl.to(el, { autoAlpha: 0, scale: 1.08, duration: 0.55, ease: "power2.in" }, "+=0.9");

    const skip = () => {
      tl.kill();
      gsap.to(el, { autoAlpha: 0, duration: 0.25, onComplete: finish });
    };
    el.addEventListener("click", skip);
    window.addEventListener("keydown", skip, { once: true });
    window.addEventListener("wheel", skip, { once: true, passive: true });
    window.addEventListener("touchmove", skip, { once: true, passive: true });
    return () => {
      tl.kill();
      cancelAnimationFrame(raf);
      el.removeEventListener("click", skip);
      window.removeEventListener("keydown", skip);
      window.removeEventListener("wheel", skip);
      window.removeEventListener("touchmove", skip);
      if (!ended) {
        delete document.documentElement.dataset.intro;
        window.dispatchEvent(new Event("gc:intro-done"));
      }
    };
  }, [on]);

  if (!on) return null;
  return (
    <div ref={root} aria-hidden="true" className="fixed inset-0 z-[80] grid cursor-pointer place-items-center bg-asphalt-950">
      <canvas ref={canvas} className="absolute inset-0 h-full w-full" />
      <div ref={lights} className="relative flex gap-[clamp(12px,2.2vw,26px)] rounded-2xl bg-[#0d0f12] px-[clamp(16px,3vw,34px)] py-[clamp(12px,2vw,22px)] ring-1 ring-white/5">
        {[0, 1, 2, 3, 4].map((i) => (
          <span key={i} data-lamp className="intro-lamp" />
        ))}
      </div>
      <p className="absolute bottom-8 text-sm text-asphalt-500">Click to skip</p>
    </div>
  );
}

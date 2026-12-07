import { useEffect, useRef, useState } from "react";
import { NavLink, Outlet, useLocation } from "react-router";

import { getLenis, ScrollTrigger, scrollToTop, startLenis } from "../lib/motion";
import { useOverview } from "../lib/queries";
import { Intro } from "./Intro";
import { NextSession } from "./NextSession";
import { ThemeToggle } from "./ThemeToggle";
import { Wordmark } from "./Wordmark";
import { tick } from "../lib/media";

const LINKS = [
  { to: "/race", label: "Race", note: "Who wins, and everyone's odds" },
  { to: "/qualifying", label: "Qualifying", note: "Who takes pole" },
  { to: "/grid-lab", label: "Grid Lab", note: "Line up your own grid" },
  { to: "/championship", label: "Championship", note: "The title fight, round by round" },
  { to: "/simulator", label: "Simulator", note: "Play out the rest of a season" },
  { to: "/drivers", label: "Drivers", note: "Every driver's season in numbers" },
  { to: "/how-it-works", label: "How it works", note: "Inside the model, and how often it's right" },
];

export function Layout() {
  const [open, setOpen] = useState(false);
  const location = useLocation();
  const streak = useRef<HTMLDivElement>(null);
  const shownPath = useRef(location.pathname);
  useEffect(() => {
    startLenis();
    // Pages fill in as their data arrives. Whenever the page's height changes, let scroll-driven
    // animations re-measure, so a pinned section starts holding still exactly where it now sits.
    const main = document.getElementById("main");
    if (!main || !("ResizeObserver" in window)) return;
    let t = 0;
    const ro = new ResizeObserver(() => {
      window.clearTimeout(t);
      t = window.setTimeout(() => ScrollTrigger.refresh(), 200);
    });
    ro.observe(main);
    return () => {
      ro.disconnect();
      window.clearTimeout(t);
    };
  }, []);
  useEffect(() => {
    if (!open) return;
    const lenis = getLenis();
    lenis?.stop();
    const html = document.documentElement;
    html.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => {
      lenis?.start();
      html.style.overflow = "";
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);
  useEffect(() => {
    setOpen(false);
    scrollToTop();
    // new page, new layout: let scroll-driven animations re-measure once it has rendered
    const id = window.setTimeout(() => ScrollTrigger.refresh(), 300);
    // A streak of light crosses the screen and the new page comes up behind it (only when the page
    // really changed). CSS animations, so they stay smooth while the new page is still busy rendering.
    if (shownPath.current !== location.pathname) {
      shownPath.current = location.pathname;
      for (const [el, cls] of [[streak.current, "run"], [document.getElementById("main"), "page-in"]] as const) {
        if (!el) continue;
        el.classList.remove(cls);
        void el.offsetWidth; // restart the animation
        el.classList.add(cls);
      }
    }
    return () => window.clearTimeout(id);
  }, [location.pathname]);

  return (
    <div className="flex min-h-dvh flex-col">
      <Intro />
      <div ref={streak} aria-hidden="true" className="streak pointer-events-none fixed inset-y-0 left-0 z-[60] w-[42vw]" />
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 btn btn-primary">
        Skip to content
      </a>
      <header className="intro-page sticky top-0 z-40 border-b border-asphalt-750 bg-asphalt-900/90 backdrop-blur">
        <LapProgress path={location.pathname} />
        <div className="wrap flex h-16 items-center gap-6">
          <NavLink to="/" aria-label="Gridcast home" className="shrink-0">
            <Wordmark />
          </NavLink>
          <nav aria-label="Main" className="hidden flex-1 items-center gap-0.5 lg:flex">
            {LINKS.map((l) => (
              <NavLink
                key={l.to}
                to={l.to}
                className={({ isActive }) =>
                  `whitespace-nowrap rounded-md px-2.5 py-2 text-[0.9375rem] font-medium transition-colors ${
                    isActive ? "bg-asphalt-800 text-paint" : "text-asphalt-300 hover:text-paint"
                  }`
                }
              >
                {l.label}
              </NavLink>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-2">
            <div className="hidden md:mr-2 md:block lg:hidden xl:block">
              <NextSession />
            </div>
            <ThemeToggle />
            <button
              type="button"
              className="rounded-md p-2 text-asphalt-300 hover:text-paint lg:hidden"
              aria-expanded={open}
              aria-controls="mobile-nav"
              onClick={() => {
                tick();
                setOpen((o) => !o);
              }}
            >
              <span className="sr-only">{open ? "Close menu" : "Open menu"}</span>
              <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true">
                {open ? (
                  <path d="M5 5l12 12M17 5L5 17" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                ) : (
                  <path d="M3 6h16M3 11h16M3 16h16" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                )}
              </svg>
            </button>
          </div>
        </div>
      </header>
      {open && (
        // the phone menu: the whole screen under the header, each page coming out after the one before it,
        // like cars leaving the pit lane; the page you're on is marked in timing purple
        <nav id="mobile-nav" aria-label="Main" data-lenis-prevent className="menu-sheet fixed inset-x-0 bottom-0 top-16 z-30 overflow-y-auto overscroll-contain bg-asphalt-950 lg:hidden">
          <ul className="wrap pt-3">
            {LINKS.map((l, i) => (
              <li key={l.to} className="menu-item" style={{ animationDelay: `${50 + i * 45}ms` }}>
                <NavLink to={l.to} className="flex items-center gap-4 border-b border-asphalt-800 py-4">
                  {({ isActive }) => (
                    <>
                      <span aria-hidden="true" className={`h-11 w-1 shrink-0 rounded-full ${isActive ? "glow-dot bg-purple" : "bg-asphalt-750"}`} />
                      <span className="min-w-0">
                        <span className={`display block text-[2rem] leading-none ${isActive ? "text-purple" : "text-paint"}`}>{l.label}</span>
                        <span className="mt-1.5 block text-sm text-asphalt-400">{l.note}</span>
                      </span>
                    </>
                  )}
                </NavLink>
              </li>
            ))}
          </ul>
          <div className="wrap menu-item mt-8 pb-12" style={{ animationDelay: `${50 + LINKS.length * 45}ms` }}>
            <NextSession />
          </div>
        </nav>
      )}

      <main id="main" className="intro-page flex-1 overflow-x-clip">
        <Outlet />
      </main>

      <Footer />
    </div>
  );
}

function Footer() {
  const { data } = useOverview();
  const refreshed = data?.data?.last_refresh ? new Date(data.data.last_refresh) : null;
  return (
    <footer className="intro-page mt-24 border-t border-asphalt-750">
      <div className="wrap grid gap-8 py-10 text-sm text-asphalt-400 md:grid-cols-[1fr_1fr]">
        <div className="space-y-3">
          <Wordmark small />
          <p className="max-w-md">
            Race and qualifying predictions from a neural ranking model trained on every Formula 1 weekend since
            2010.
          </p>
          {refreshed && <p>Data last updated {refreshed.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}.</p>}
        </div>
        <div className="space-y-3">
          <p>
            Results, qualifying and schedules from the{" "}
            <a className="underline decoration-asphalt-600 underline-offset-2 hover:text-paint" href="https://github.com/jolpica/jolpica-f1">
              Jolpica F1 API
            </a>
            . Practice laps, team colours and driver photos from{" "}
            <a className="underline decoration-asphalt-600 underline-offset-2 hover:text-paint" href="https://openf1.org">
              OpenF1
            </a>
            .
          </p>
          <p>
            Gridcast is an unofficial fan project and is not associated in any way with the Formula 1 companies. F1,
            FORMULA ONE and related marks are trademarks of Formula One Licensing B.V.
          </p>
        </div>
      </div>
    </footer>
  );
}

/**
 * How far down the page you are, as a lap in three timing sectors along the bottom edge of the header:
 * each sector fills as you read and turns purple once it's done, with a flash, like a sector time on a
 * timing screen. It only moves when you scroll.
 */
function LapProgress({ path }: { path: string }) {
  const fills = useRef<Array<HTMLSpanElement | null>>([]);
  useEffect(() => {
    let raf = 0;
    const update = () => {
      raf = 0;
      const max = document.documentElement.scrollHeight - window.innerHeight;
      const p = max > 80 ? Math.min(1, Math.max(0, window.scrollY / max)) : 0;
      fills.current.forEach((el, i) => {
        if (!el) return;
        const f = Math.min(1, Math.max(0, p * 3 - i));
        el.style.transform = `scaleX(${f})`;
        if ((el.dataset.done === "1") !== (f >= 0.999)) el.dataset.done = f >= 0.999 ? "1" : "";
      });
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
    };
  }, [path]);
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 -bottom-px flex h-[2px] gap-[3px]">
      {[0, 1, 2].map((i) => (
        <span key={i} className="relative flex-1">
          <span ref={(el) => { fills.current[i] = el; }} className="lap-fill absolute inset-0 origin-left" />
        </span>
      ))}
    </div>
  );
}

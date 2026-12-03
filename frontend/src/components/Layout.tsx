import { useEffect, useState } from "react";
import { NavLink, Outlet, useLocation } from "react-router";

import { ScrollTrigger, scrollToTop, startLenis } from "../lib/motion";
import { useOverview } from "../lib/queries";
import { NextSession } from "./NextSession";
import { ThemeToggle } from "./ThemeToggle";
import { Wordmark } from "./Wordmark";

const LINKS = [
  { to: "/race", label: "Race" },
  { to: "/qualifying", label: "Qualifying" },
  { to: "/grid-lab", label: "Grid Lab" },
  { to: "/championship", label: "Championship" },
  { to: "/simulator", label: "Simulator" },
  { to: "/drivers", label: "Drivers" },
  { to: "/how-it-works", label: "How it works" },
];

export function Layout() {
  const [open, setOpen] = useState(false);
  const location = useLocation();
  useEffect(() => {
    startLenis();
  }, []);
  useEffect(() => {
    setOpen(false);
    scrollToTop();
    // new page, new layout: let scroll-driven animations re-measure once it has rendered
    const id = window.setTimeout(() => ScrollTrigger.refresh(), 300);
    return () => window.clearTimeout(id);
  }, [location.pathname]);

  return (
    <div className="flex min-h-dvh flex-col">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 btn btn-primary">
        Skip to content
      </a>
      <header className="sticky top-0 z-40 border-b border-asphalt-750 bg-asphalt-900/90 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-[1240px] items-center gap-6 px-5">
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
              onClick={() => setOpen((o) => !o)}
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
        {open && (
          <nav id="mobile-nav" aria-label="Main" className="border-t border-asphalt-750 px-5 py-3 lg:hidden">
            <div className="mb-3 md:hidden">
              <NextSession />
            </div>
            <ul className="grid grid-cols-2 gap-1">
              {LINKS.map((l) => (
                <li key={l.to}>
                  <NavLink
                    to={l.to}
                    className={({ isActive }) =>
                      `block rounded-md px-3 py-2 ${isActive ? "bg-asphalt-800 text-paint" : "text-asphalt-300"}`
                    }
                  >
                    {l.label}
                  </NavLink>
                </li>
              ))}
            </ul>
          </nav>
        )}
      </header>

      <main id="main" className="flex-1">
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
    <footer className="mt-24 border-t border-asphalt-750">
      <div className="mx-auto grid max-w-[1240px] gap-8 px-5 py-10 text-sm text-asphalt-400 md:grid-cols-[1fr_1fr]">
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

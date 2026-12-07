import type { CSSProperties } from "react";
import { NavLink } from "react-router";

import type { Page } from "../lib/nav";

/**
 * The pages across the desktop header as a strip of timing sectors. Each page has its own segment
 * along the top edge of the bar, mirroring the lap sectors along the bottom: grey, white when you
 * point at it, purple for the page you're on (a purple sector, the fastest). Pointing at a page, or
 * tabbing to it, drops its one-line note under the bar. As the site loads, the segments light up left
 * to right, like cars leaving the pit lane. Phones keep their own menu (Layout).
 */
export function SectorNav({ links }: { links: Page[] }) {
  return (
    <nav aria-label="Main" className="hidden self-stretch lg:flex">
      {links.map((l, i) => {
        const note = `nav-note-${i}`;
        return (
          <NavLink
            key={l.to}
            to={l.to}
            aria-label={l.label}
            aria-describedby={note}
            className="nav-link relative flex items-center px-2 xl:px-3"
            style={{ "--i": i } as CSSProperties}
          >
            {({ isActive }) => (
              <>
                <span aria-hidden="true" className="nav-seg" data-active={isActive || undefined} />
                <span aria-hidden="true" className={`nav-name ${isActive ? "text-purple" : "text-asphalt-300"}`}>
                  {l.label}
                </span>
                {/* the last few notes open leftwards, so they stay on screen */}
                <span id={note} aria-hidden="true" className="nav-note" data-end={i >= links.length - 3 || undefined}>
                  {l.note}
                </span>
              </>
            )}
          </NavLink>
        );
      })}
    </nav>
  );
}

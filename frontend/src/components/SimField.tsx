import { useEffect, useMemo, useRef, useState } from "react";

import type { DriverCard } from "../lib/api";
import { reducedMotion } from "../lib/motion";
import { inHundred } from "../lib/story";

type Entry = DriverCard & { p_win: number };

interface Pile {
  key: string;
  code: string;
  name: string;
  colour: string;
  count: number;
  winner: boolean;
  favourite: boolean;
}

/** One pile per likely winner, biggest first; the long tail shares a grey pile. The actual winner
 *  always gets a pile of their own, even from outside the top. */
function toPiles(entries: Entry[], max: number, winner?: string): Pile[] {
  const sorted = [...entries].sort((a, b) => b.p_win - a.p_win);
  const counts = inHundred(sorted.map((e) => e.p_win));
  const piles: Pile[] = [];
  let rest = 0;
  sorted.forEach((e, i) => {
    const won = e.driver_id === winner;
    if ((i < max && counts[i] >= 2) || won) {
      piles.push({ key: e.driver_id, code: e.code, name: e.name, colour: e.team.colour,
        count: counts[i], winner: won, favourite: i === 0 });
    } else {
      rest += counts[i];
    }
  });
  if (rest > 0) {
    piles.push({ key: "rest", code: "Others", name: "Everyone else", colour: "var(--color-asphalt-500)", count: rest,
      winner: false, favourite: false });
  }
  return piles;
}

/** A fixed shuffle, so the dots land in the same order on every visit: like races finishing one by one. */
function landingOrder(n: number): number[] {
  const order = Array.from({ length: n }, (_, i) => i);
  let s = 20_000;
  const rand = () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  const rank = new Array<number>(n);
  order.forEach((dot, i) => (rank[dot] = i));
  return rank;
}

/**
 * The model's 20,000 simulated races as 100 dots, piled by who won them, in team colours.
 * The dots land pile by pile the first time the field scrolls into view ("reduce motion": they're just there).
 * After the race, the winner's pile stays lit and the rest fade back.
 */
export function SimField({
  entries,
  winner,
  max = 7,
  what = "races",
  count = "20,000",
  won = "won",
  tight = false,
  className = "",
}: {
  entries: Entry[];
  winner?: string;
  max?: number;
  what?: string; // "races", "qualifying sessions", "seasons"
  count?: string; // how many the model simulated, as printed: "20,000"
  won?: string; // the word under the winner's pile: "won", "pole", "champion"
  tight?: boolean; // in a half-width column: closer piles
  className?: string;
}) {
  const wide = useMemo(() => toPiles(entries, max, winner), [entries, max, winner]);
  const narrow = useMemo(() => toPiles(entries, Math.min(max, 3), winner), [entries, max, winner]);
  const ref = useRef<HTMLElement>(null);
  const still = reducedMotion();
  const [run, setRun] = useState(still);

  useEffect(() => {
    if (run || !ref.current) return;
    if (!("IntersectionObserver" in window)) {
      setRun(true);
      return;
    }
    const io = new IntersectionObserver(([e]) => {
      if (e.isIntersecting) {
        setRun(true);
        io.disconnect();
      }
    }, { threshold: 0.35 });
    io.observe(ref.current);
    return () => io.disconnect();
  }, [run]);

  const said = wide.map((p) => `${p.name} ${p.count}`).join(", ");
  return (
    <figure ref={ref} className={className}>
      <div role="img" aria-label={`Out of 100 simulated ${what}: ${said}.`}>
        <Piles piles={wide} run={run} animate={!still} won={won} className={`hidden sm:flex ${tight ? "sm:gap-x-6" : "sm:gap-x-9 xl:gap-x-14"}`} />
        <Piles piles={narrow} run={run} animate={!still} won={won} className="flex sm:hidden" />
      </div>
      <figcaption className="mt-5 text-sm text-asphalt-400">
        Each dot is one in a hundred of the {count} {what} the model simulated{winner ? " beforehand" : ""}.
      </figcaption>
    </figure>
  );
}

function Piles({ piles, run, animate, won, className }: { piles: Pile[]; run: boolean; animate: boolean; won: string; className: string }) {
  const total = piles.reduce((s, p) => s + Math.max(p.count, 1), 0);
  const rank = useMemo(() => landingOrder(total), [total]);
  const decided = piles.some((p) => p.winner);
  let k = 0;
  return (
    <div aria-hidden="true" className={`flex-wrap items-end gap-x-4 gap-y-8 ${className}`}>
      {piles.map((p) => {
        const faded = decided && !p.winner;
        const dots = Math.max(p.count, p.winner ? 1 : 0);
        return (
          <div key={p.key} className="flex flex-col items-start" title={`${p.name}: ${p.count || "less than 1"} in 100`}>
            <div
              className={`flex w-[calc(5*var(--dot)+4*var(--dot-gap))] flex-wrap-reverse content-start gap-[var(--dot-gap)] transition-opacity ${faded ? "opacity-30" : ""}`}
              style={{ ["--dot" as string]: "clamp(0.625rem, 0.3rem + 0.6vw, 1.125rem)", ["--dot-gap" as string]: "0.25rem" }}
            >
              {Array.from({ length: dots }, (_, i) => {
                const delay = rank[k++] * 14;
                const hollow = p.count === 0;
                return (
                  <span
                    key={i}
                    className={`size-[var(--dot)] rounded-full ${run ? (animate ? "dot-in" : "") : "opacity-0"} ${hollow ? "border-2" : "glow-dot"}`}
                    style={{
                      color: p.colour,
                      background: hollow ? undefined : "currentColor",
                      borderColor: hollow ? p.colour : undefined,
                      animationDelay: run && animate ? `${delay}ms` : undefined,
                    }}
                  />
                );
              })}
            </div>
            <span className={`mt-3 text-sm font-bold tracking-wide ${faded ? "text-asphalt-400" : ""}`}>
              {p.code}
              {p.winner && <span className="ml-1.5 font-semibold text-green">{won}</span>}
            </span>
            <span className={`tnum text-sm ${p.favourite && !decided ? "font-semibold text-purple" : "text-asphalt-400"}`}>
              {p.count || "<1"}
            </span>
          </div>
        );
      })}
    </div>
  );
}

import { useState } from "react";

import type { DriverCard } from "../lib/api";
import { pct } from "../lib/format";
import { TeamStripe } from "./ui";

/** One-hue purple ramp: faint = unlikely, bright = likely. */
export function heat(p: number): string {
  const t = Math.min(1, Math.max(0, p));
  // lightness runs away from the surface in either theme: dark -> light on dark, light -> dark on light
  const dL = 0.6 * Math.pow(t, 0.55);
  const C = 0.015 + 0.2 * Math.pow(t, 0.5);
  return `oklch(calc(var(--heat-l0) + var(--heat-dir) * ${dL.toFixed(3)}) ${C.toFixed(3)} 302)`;
}

interface Row {
  driver: DriverCard;
  dist: number[];
  dnf?: number;
  actual?: number | null; // 1-based actual position (completed races)
}

/** Finishing-position probabilities: one row per driver, one column per position. */
export function Heatmap({ rows, caption }: { rows: Row[]; caption: string }) {
  const [hover, setHover] = useState<{ r: number; c: number; x: number; y: number } | null>(null);
  const [table, setTable] = useState(false);
  const n = rows[0]?.dist.length ?? 0;
  const withDnf = rows.some((r) => r.dnf != null);
  const cols = n + (withDnf ? 1 : 0);
  // the ramp tops out at the biggest value on screen (rounded up to 10%), so the shape is readable
  const top = Math.min(1, Math.max(0.1, Math.ceil(Math.max(...rows.flatMap((r) => [...r.dist, r.dnf ?? 0])) * 10) / 10));
  const shade = (p: number) => heat(p / top);

  return (
    <figure>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <figcaption className="text-asphalt-300">{caption}</figcaption>
        <div className="flex items-center gap-4 text-xs text-asphalt-400">
          <span className="flex items-center gap-2">
            0%
            <span className="h-2.5 w-32 rounded-sm" style={{ background: `linear-gradient(90deg, ${[0, 0.05, 0.15, 0.3, 0.5, 0.75, 1].map(heat).join(",")})` }} />
            {Math.round(top * 100)}%{top < 1 ? " or more" : ""}
          </span>
          <button type="button" className="underline underline-offset-2 hover:text-paint" onClick={() => setTable((t) => !t)}>
            {table ? "Show as chart" : "Show as table"}
          </button>
        </div>
      </div>

      {table ? (
        <div className="overflow-x-auto" data-lenis-prevent>
          <table className="tnum w-full text-right text-xs">
            <thead className="text-asphalt-400">
              <tr>
                <th className="py-1 pr-3 text-left font-medium">Driver</th>
                {Array.from({ length: n }, (_, i) => <th key={i} className="px-1 font-medium">P{i + 1}</th>)}
                {withDnf && <th className="px-1 font-medium">DNF</th>}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.driver.driver_id} className="border-t border-asphalt-750">
                  <th scope="row" className="py-1 pr-3 text-left font-semibold">{r.driver.code}</th>
                  {r.dist.map((p, i) => <td key={i} className="px-1">{p >= 0.005 ? Math.round(p * 100) : ""}</td>)}
                  {withDnf && <td className="px-1">{Math.round((r.dnf ?? 0) * 100)}</td>}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-2 text-xs text-asphalt-500">Percentages; blank = under 0.5%.</p>
        </div>
      ) : (
        <div className="relative overflow-x-auto" onMouseLeave={() => setHover(null)}>
          <div className="min-w-[560px]" aria-hidden="true">
            <div className="grid gap-[2px]" style={{ gridTemplateColumns: `4.5rem repeat(${cols}, minmax(0, 1fr))` }}>
              <span />
              {Array.from({ length: n }, (_, i) => (
                <span key={i} className="tnum pb-1 text-center text-[0.68rem] text-asphalt-500">{i + 1}</span>
              ))}
              {withDnf && <span className="pb-1 text-center text-[0.68rem] text-asphalt-500">DNF</span>}
              {rows.map((r, ri) => (
                <div key={r.driver.driver_id} className="contents">
                  <span className="flex items-center gap-1.5 pr-2 text-sm font-semibold">
                    <TeamStripe colour={r.driver.team.colour} className="h-4" />
                    {r.driver.code}
                  </span>
                  {[...r.dist, ...(withDnf ? [r.dnf ?? 0] : [])].map((p, ci) => {
                    const isActual = r.actual != null && r.actual - 1 === ci;
                    return (
                      <span
                        key={ci}
                        onMouseEnter={(e) => {
                          const box = (e.currentTarget.offsetParent as HTMLElement | null)?.getBoundingClientRect();
                          const cell = e.currentTarget.getBoundingClientRect();
                          setHover({ r: ri, c: ci, x: cell.left - (box?.left ?? 0) + cell.width / 2, y: cell.top - (box?.top ?? 0) });
                        }}
                        className={`h-[1.15rem] rounded-[2px] ${hover?.r === ri && hover?.c === ci ? "ring-1 ring-paint" : ""} ${
                          isActual ? "outline-2 -outline-offset-2 outline-paint" : ""
                        }`}
                        style={{ background: shade(p) }}
                      />
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
          {hover && (
            <div
              className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-full rounded-md border border-asphalt-600 bg-asphalt-950 px-2.5 py-1.5 text-sm shadow-lg"
              style={{ left: hover.x, top: hover.y - 6 }}
            >
              <span className="tnum font-semibold">
                {pct(hover.c < n ? rows[hover.r].dist[hover.c] : rows[hover.r].dnf ?? 0)}
              </span>{" "}
              <span className="text-asphalt-300">
                {rows[hover.r].driver.code} {hover.c < n ? `finishes P${hover.c + 1}` : "doesn't finish"}
              </span>
            </div>
          )}
          {rows.some((r) => r.actual != null) && (
            <p className="mt-3 flex items-center gap-2 text-xs text-asphalt-400">
              <span className="inline-block h-3 w-3 rounded-[2px] outline-2 -outline-offset-2 outline-paint" /> Where they actually finished
            </p>
          )}
        </div>
      )}
    </figure>
  );
}

import { scaleLinear } from "d3-scale";
import { area, line } from "d3-shape";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";

import { gsap, ScrollTrigger, useReducedMotion } from "../lib/motion";
import { useWidth } from "../lib/useWidth";

// a line's colour and dashes come from its slot (lib/slots.ts): three colours, solid then dashed
const DASH = "6 4";

/** A short sample of a line, for legends, keys and tooltips: its colour, and its dashes if it has them. */
export function LineKey({ colour, dashed = false, className = "" }: { colour: string; dashed?: boolean; className?: string }) {
  return (
    <svg aria-hidden="true" width="16" height="4" viewBox="0 0 16 4" className={`shrink-0 ${className}`}>
      <path d="M1 2h14" style={{ stroke: colour }} strokeWidth="2.5" strokeLinecap={dashed ? "butt" : "round"} strokeDasharray={dashed ? "4 2.5" : undefined} />
    </svg>
  );
}

export interface Series {
  id: string;
  label: string;
  colour: string;
  /** drawn dashed: a fourth to sixth line, telling itself apart from the solid line in its colour */
  dashed?: boolean;
  points: Array<{ x: number; y: number }>;              // solid: what happened
  projected?: Array<{ x: number; y: number; lo: number; hi: number }>; // dashed median + 10-90% band
}

/** y of a series at data-x `xv`, interpolating between its points (solid, then projected). */
function yAt(s: Series, xv: number): number | null {
  const pts = [...s.points, ...(s.projected ?? [])];
  if (!pts.length || xv < pts[0].x) return null;
  for (let i = 1; i < pts.length; i++) {
    if (xv <= pts[i].x) {
      const a = pts[i - 1];
      const b = pts[i];
      return a.y + ((b.y - a.y) * (xv - a.x)) / Math.max(b.x - a.x, 1e-9);
    }
  }
  return pts[pts.length - 1].y;
}

export function LineChart({
  series,
  height = 340,
  xLabel,
  yLabel,
  xTick = (x) => String(x),
  formatY = (v) => String(Math.round(v)),
  title,
  endLabels = true,
  legend = true,
  animate = true,
}: {
  series: Series[];
  height?: number;
  xLabel: (x: number) => string;
  yLabel: string;
  xTick?: (x: number) => string;
  formatY?: (v: number) => string;
  title: string;
  endLabels?: boolean;
  /** false when something next to the chart already says which line is which */
  legend?: boolean;
  /** draw the frame, then the lines, the first time the chart scrolls into view; redraw the lines when they change */
  animate?: boolean;
}) {
  const reduced = useReducedMotion();
  const motion = animate && !reduced;
  const [ref, width, measured] = useWidth<HTMLDivElement>();
  const [hoverX, setHoverX] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const clipId = `clip-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const frameRef = useRef<SVGGElement>(null);
  const clipRef = useRef<SVGRectElement>(null);
  const headsRef = useRef<SVGGElement>(null);
  const endsRef = useRef<SVGGElement>(null);
  const drawn = useRef(false);
  const tl = useRef<gsap.core.Timeline | null>(null);

  const m = { top: 28, right: endLabels ? 64 : 20, bottom: 30, left: 44 };
  const innerW = Math.max(200, width - m.left - m.right);
  const innerH = height - m.top - m.bottom;

  const allX = useMemo(() => {
    const s = new Set<number>();
    series.forEach((se) => {
      se.points.forEach((p) => s.add(p.x));
      se.projected?.forEach((p) => s.add(p.x));
    });
    return [...s].sort((a, b) => a - b);
  }, [series]);
  // the frame is built for the lines on show; when they change it glides to the new range
  const { top, ticks } = useMemo(() => {
    const maxY = Math.max(1, ...series.flatMap((s) => [...s.points.map((p) => p.y), ...(s.projected ?? []).map((p) => p.hi)]));
    const sc = scaleLinear().domain([0, maxY]).nice(5);
    return { top: sc.domain()[1], ticks: sc.ticks(5) };
  }, [series]);
  const [yTop, setYTop] = useState(top);
  const x = scaleLinear().domain([allX[0] ?? 0, allX[allX.length - 1] ?? 1]).range([0, innerW]);
  const y = scaleLinear().domain([0, yTop]).range([innerH, 0]);
  // straight segments: the data are discrete rounds / seasons, a smoothed curve would invent values in between
  const lineGen = line<{ x: number; y: number }>().x((p) => x(p.x)).y((p) => y(p.y));
  const bandGen = area<{ x: number; lo: number; hi: number }>().x((p) => x(p.x)).y0((p) => y(p.lo)).y1((p) => y(p.hi));

  // end labels, nudged apart with leader lines when they collide
  const ends = series
    .map((s) => {
      const last = s.projected?.length ? s.projected[s.projected.length - 1] : s.points[s.points.length - 1];
      return last ? { id: s.id, label: s.label, y0: y(last.y), x0: x(last.x) } : null;
    })
    .filter(Boolean) as Array<{ id: string; label: string; y0: number; x0: number; y?: number }>;
  ends.sort((a, b) => a.y0 - b.y0);
  ends.forEach((e, i) => {
    e.y = Math.max(e.y0, i ? (ends[i - 1].y as number) + 14 : -Infinity);
  });
  // ...and kept inside the plot: lines that all end at zero stack their labels upwards from the baseline
  for (let i = ends.length - 1; i >= 0; i--) {
    ends[i].y = Math.min(ends[i].y as number, i < ends.length - 1 ? (ends[i + 1].y as number) - 14 : innerH);
  }

  const xStep = Math.max(1, Math.ceil(allX.length / Math.max(2, Math.floor(innerW / 48))));
  const valueAt = (s: Series, xv: number) =>
    s.points.find((p) => p.x === xv)?.y ?? s.projected?.find((p) => p.x === xv)?.y ?? null;

  // ---------------------------------------------------------------- drawing
  // the animation reads the latest geometry through this ref, so a resize mid-draw stays right
  const geo = useRef({ x, y, series, allX, innerW });
  geo.current = { x, y, series, allX, innerW };

  /** Reveal the lines up to fraction `p` of the x range; a dot rides the front of each line. */
  const place = (p: number) => {
    const g = geo.current;
    if (!g.allX.length) return;
    const x0 = g.allX[0];
    const xv = x0 + p * (g.allX[g.allX.length - 1] - x0);
    clipRef.current?.setAttribute("width", String(Math.max(0, g.x(xv) + 6)));
    headsRef.current?.querySelectorAll<SVGCircleElement>("circle[data-id]").forEach((c) => {
      const s = g.series.find((se) => se.id === c.dataset.id);
      const v = s ? yAt(s, xv) : null;
      c.style.opacity = v == null ? "0" : "1";
      if (v != null) {
        c.setAttribute("cx", String(g.x(xv)));
        c.setAttribute("cy", String(g.y(v)));
      }
    });
  };

  const drawLines = () => {
    const state = { p: 0 };
    place(0);
    gsap.set(endsRef.current, { autoAlpha: 0 });
    gsap.set(headsRef.current, { autoAlpha: 1 });
    return gsap
      .timeline()
      .to(state, { p: 1, duration: 1.9, ease: "power1.inOut", onUpdate: () => place(state.p) })
      // drawn: let go of the mask, so a chart that later gets wider isn't cut off
      .call(() => clipRef.current?.setAttribute("width", "100000"))
      .to(headsRef.current, { autoAlpha: 0, duration: 0.25 })
      .to(endsRef.current, { autoAlpha: 1, duration: 0.4 }, "<");
  };

  // before the chart is seen: frame folded away, lines hidden
  useLayoutEffect(() => {
    if (!motion || drawn.current) return;
    const frame = frameRef.current;
    if (!frame) return;
    gsap.set(frame.querySelectorAll("[data-grid]"), { scaleX: 0, transformOrigin: "0% 50%" });
    gsap.set(frame.querySelectorAll("[data-axis]"), { autoAlpha: 0 });
    gsap.set(endsRef.current, { autoAlpha: 0 });
    place(0);
  });

  // first time in view: build the frame, then draw the lines. Not before the chart knows its width:
  // the stand-in width has a different set of axis labels, and the reveal would miss the real ones.
  useEffect(() => {
    if (!motion || !measured) return;
    const el = ref.current;
    if (!el) return;
    const st = ScrollTrigger.create({
      trigger: el,
      start: "top 82%",
      once: true,
      onEnter: () => {
        const frame = frameRef.current;
        if (!frame) return;
        drawn.current = true;
        tl.current?.kill();
        tl.current = gsap
          .timeline()
          .to(frame.querySelectorAll("[data-grid]"), { scaleX: 1, duration: 0.7, stagger: 0.06, ease: "power2.out" })
          .to(frame.querySelectorAll("[data-axis]"), { autoAlpha: 1, duration: 0.35, stagger: 0.012 }, "<0.15")
          .add(drawLines(), "-=0.25");
      },
    });
    return () => st.kill();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [motion, measured]);

  // the lines changed: glide the frame to the new range, then draw them again
  const signature = series.map((s) => `${s.id}:${s.points.length}:${s.points[s.points.length - 1]?.y ?? ""}:${s.projected?.length ?? 0}`).join("|");
  const yTopRef = useRef(yTop);
  yTopRef.current = yTop;
  const shown = useRef({ signature, top });
  useEffect(() => {
    const changed = shown.current.signature !== signature || shown.current.top !== top;
    shown.current = { signature, top };
    // nothing to redraw (first run, or only the motion setting changed), or the first reveal hasn't happened
    if (!motion || !drawn.current || !changed) {
      setYTop(top);
      return;
    }
    tl.current?.kill();
    // if that cut the first reveal short, finish the frame at once
    const frame = frameRef.current;
    if (frame) {
      gsap.set(frame.querySelectorAll("[data-grid]"), { scaleX: 1 });
      gsap.set(frame.querySelectorAll("[data-axis]"), { autoAlpha: 1 });
    }
    place(0);
    gsap.set(endsRef.current, { autoAlpha: 0 });
    const range = { v: yTopRef.current };
    const t = gsap.timeline();
    if (Math.abs(range.v - top) > 1e-9) {
      t.to(range, { v: top, duration: 0.5, ease: "power2.inOut", onUpdate: () => setYTop(range.v) });
    }
    t.add(drawLines());
    tl.current = t;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature, top, motion]);

  useEffect(() => () => {
    tl.current?.kill();
  }, []);

  const onMove = (e: React.PointerEvent<SVGRectElement>) => {
    if (motion && !drawn.current) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const xv = x.invert(e.clientX - rect.left);
    let best = allX[0];
    for (const v of allX) if (Math.abs(v - xv) < Math.abs(best - xv)) best = v;
    setHoverX(best);
  };

  return (
    <figure>
      <figcaption className="sr-only">{title}</figcaption>
      {legend && (
        <ul className="mb-3 flex flex-wrap gap-x-5 gap-y-1.5 text-sm text-asphalt-300" aria-label="Legend">
          {series.map((s) => (
            <li key={s.id} className="flex items-center gap-2">
              <LineKey colour={s.colour} dashed={s.dashed} />
              {s.label}
            </li>
          ))}
          {series.some((s) => s.projected?.length) && (
            <li className="flex items-center gap-2 text-asphalt-400">
              <svg width="16" height="4" aria-hidden="true"><path d="M0 2h16" stroke="currentColor" strokeWidth="2" strokeDasharray="4 3" /></svg>
              Simulated (median, band = 80% of outcomes)
            </li>
          )}
        </ul>
      )}
      <div ref={ref} className="relative w-full rounded-lg bg-chart p-2">
        <svg width={width} height={height} role="img" aria-label={title} className="block overflow-visible">
          {motion && (
            <defs>
              <clipPath id={clipId}>
                <rect ref={clipRef} x={-6} y={-m.top} height={innerH + m.top + m.bottom} />
              </clipPath>
            </defs>
          )}
          <g transform={`translate(${m.left},${m.top})`}>
            <g ref={frameRef}>
              {ticks.map((t) => {
                const ty = y(t);
                if (ty < -0.5) return null; // still above the frame while it glides to a smaller range
                return (
                  <g key={t} transform={`translate(0,${ty})`}>
                    <line data-grid x2={innerW} className="stroke-chart-grid" strokeWidth="1" />
                    <text data-axis x={-8} dy="0.32em" textAnchor="end" className="fill-asphalt-400 text-[11px] tnum">
                      {formatY(t)}
                    </text>
                  </g>
                );
              })}
              <text data-axis x={-m.left + 2} y={-16} className="fill-asphalt-500 text-[11px]">{yLabel}</text>
              {allX.filter((_, i) => i % xStep === 0).map((v) => (
                <text data-axis key={v} x={x(v)} y={innerH + 20} textAnchor="middle" className="fill-asphalt-400 text-[11px] tnum">
                  {xTick(v)}
                </text>
              ))}
            </g>

            <g clipPath={motion ? `url(#${clipId})` : undefined}>
              {series.map((s) =>
                s.projected?.length ? (
                  <path key={`b-${s.id}`} d={bandGen(s.projected) ?? ""} style={{ fill: s.colour }} opacity={0.1} />
                ) : null,
              )}
              {series.map((s) => (
                <g key={s.id}>
                  <path
                    d={lineGen(s.points) ?? ""}
                    fill="none"
                    style={{ stroke: s.colour }}
                    strokeWidth={2}
                    strokeLinejoin="round"
                    strokeLinecap={s.dashed ? "butt" : "round"}
                    strokeDasharray={s.dashed ? DASH : undefined}
                  />
                  {s.projected?.length ? (
                    <path
                      d={lineGen([...(s.points.length ? [s.points[s.points.length - 1]] : []), ...s.projected]) ?? ""}
                      fill="none"
                      style={{ stroke: s.colour }}
                      strokeWidth={2}
                      strokeDasharray="5 4"
                    />
                  ) : null}
                </g>
              ))}
            </g>

            {motion && (
              <g ref={headsRef} pointerEvents="none">
                {series.map((s) => (
                  <circle key={s.id} data-id={s.id} r={4.5} className="stroke-chart" strokeWidth={2} style={{ fill: s.colour, opacity: 0 }} />
                ))}
              </g>
            )}

            <g ref={endsRef}>
              {ends.map((e) => {
                const s = series.find((se) => se.id === e.id)!;
                return (
                  <g key={`l-${e.id}`}>
                    {endLabels && Math.abs((e.y as number) - e.y0) > 2 && (
                      <path d={`M${e.x0 + 4},${e.y0} L${e.x0 + 12},${e.y}`} className="stroke-asphalt-500" strokeWidth={1} />
                    )}
                    <circle cx={e.x0} cy={e.y0} r={4} className="stroke-chart" strokeWidth={2} style={{ fill: s.colour }} />
                    {endLabels && (
                      <text x={e.x0 + 14} y={e.y} dy="0.32em" className="fill-paint text-[12px] font-semibold">{e.label}</text>
                    )}
                  </g>
                );
              })}
            </g>

            {hoverX != null && (
              <g pointerEvents="none">
                <line x1={x(hoverX)} x2={x(hoverX)} y2={innerH} className="stroke-asphalt-400" strokeWidth={1} />
                {series.map((s) => {
                  const v = valueAt(s, hoverX);
                  return v == null ? null : (
                    <circle key={s.id} cx={x(hoverX)} cy={y(v)} r={4} className="stroke-chart" strokeWidth={2} style={{ fill: s.colour }} />
                  );
                })}
              </g>
            )}
            <rect
              width={innerW}
              height={innerH}
              fill="transparent"
              // a finger taps or slides sideways along the chart to read it (and up and down still scrolls the
              // page); the reading stays put when the finger lifts, where a mouse's goes when it leaves
              style={{ touchAction: "pan-y" }}
              onPointerDown={onMove}
              onPointerMove={onMove}
              onPointerLeave={(e) => e.pointerType === "mouse" && setHoverX(null)}
            />
          </g>
        </svg>
        {hoverX != null && (
          <div
            className="pointer-events-none absolute top-3 z-10 min-w-40 rounded-md border border-asphalt-600 bg-asphalt-950 px-3 py-2 text-sm shadow-xl"
            style={{ left: Math.min(m.left + x(hoverX) + 20, width - 200) }}
          >
            <p className="mb-1.5 text-xs text-asphalt-400">{xLabel(hoverX)}</p>
            {series
              .map((s) => ({ s, v: valueAt(s, hoverX) }))
              .filter((r) => r.v != null)
              .sort((a, b) => (b.v as number) - (a.v as number))
              .map(({ s, v }) => (
                <p key={s.id} className="flex items-center gap-2">
                  <LineKey colour={s.colour} dashed={s.dashed} />
                  <span className="tnum font-semibold">{formatY(v as number)}</span>
                  <span className="text-asphalt-400">{s.label}</span>
                </p>
              ))}
          </div>
        )}
      </div>
      <button type="button" className="mt-2 text-sm text-asphalt-400 underline underline-offset-2 hover:text-paint" onClick={() => setTable((t) => !t)}>
        {table ? "Hide the numbers" : "Show the numbers"}
      </button>
      {table && (
        <div className="mt-2 max-h-80 overflow-auto rounded-lg border border-asphalt-750">
          <table className="tnum w-full text-right text-sm">
            <thead className="sticky top-0 bg-asphalt-850 text-asphalt-400">
              <tr>
                <th scope="col" className="px-3 py-2 text-left font-medium">{yLabel}</th>
                {series.map((s) => (
                  <th key={s.id} scope="col" className="px-3 py-2 font-medium">{s.label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {allX.map((xv) => (
                <tr key={xv} className="border-t border-asphalt-750">
                  <th scope="row" className="px-3 py-1.5 text-left font-normal text-asphalt-300">{xLabel(xv)}</th>
                  {series.map((s) => {
                    const v = valueAt(s, xv);
                    return <td key={s.id} className="px-3 py-1.5">{v == null ? "" : formatY(v)}</td>;
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </figure>
  );
}

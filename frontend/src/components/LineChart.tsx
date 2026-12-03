import { scaleLinear } from "d3-scale";
import { area, line } from "d3-shape";
import { useEffect, useMemo, useRef, useState } from "react";

/** Categorical slots, validated for colour-blind separation on the chart surface (#26292e). */
export const SERIES = ["#3987e5", "#d95926", "#199e70", "#c98500", "#d55181", "#0ca30c"];

export interface Series {
  id: string;
  label: string;
  colour: string;
  points: Array<{ x: number; y: number }>;              // solid: what happened
  projected?: Array<{ x: number; y: number; lo: number; hi: number }>; // dashed median + 10-90% band
}

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(640);
  useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([e]) => setW(e.contentRect.width));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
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
}: {
  series: Series[];
  height?: number;
  xLabel: (x: number) => string;
  yLabel: string;
  xTick?: (x: number) => string;
  formatY?: (v: number) => string;
  title: string;
  endLabels?: boolean;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hoverX, setHoverX] = useState<number | null>(null);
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
  const maxY = Math.max(1, ...series.flatMap((s) => [...s.points.map((p) => p.y), ...(s.projected ?? []).map((p) => p.hi)]));
  const x = scaleLinear().domain([allX[0] ?? 0, allX[allX.length - 1] ?? 1]).range([0, innerW]);
  const y = scaleLinear().domain([0, maxY]).nice(5).range([innerH, 0]);
  const ticks = y.ticks(5);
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

  const xStep = Math.max(1, Math.ceil(allX.length / Math.max(2, Math.floor(innerW / 48))));
  const valueAt = (s: Series, xv: number) =>
    s.points.find((p) => p.x === xv)?.y ?? s.projected?.find((p) => p.x === xv)?.y ?? null;

  const onMove = (e: React.PointerEvent<SVGRectElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const xv = x.invert(e.clientX - rect.left);
    let best = allX[0];
    for (const v of allX) if (Math.abs(v - xv) < Math.abs(best - xv)) best = v;
    setHoverX(best);
  };

  return (
    <figure>
      <figcaption className="sr-only">{title}</figcaption>
      <ul className="mb-3 flex flex-wrap gap-x-5 gap-y-1.5 text-sm text-asphalt-300" aria-label="Legend">
        {series.map((s) => (
          <li key={s.id} className="flex items-center gap-2">
            <span aria-hidden="true" className="inline-block h-0.5 w-4 rounded" style={{ background: s.colour }} />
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
      <div ref={ref} className="relative w-full rounded-lg p-2" style={{ background: "#26292e" }}>
        <svg width={width} height={height} role="img" aria-label={title} className="block overflow-visible">
          <g transform={`translate(${m.left},${m.top})`}>
            {ticks.map((t) => (
              <g key={t} transform={`translate(0,${y(t)})`}>
                <line x2={innerW} stroke="#3a3e45" strokeWidth="1" />
                <text x={-8} dy="0.32em" textAnchor="end" className="fill-asphalt-400 text-[11px] tnum">
                  {formatY(t)}
                </text>
              </g>
            ))}
            <text x={-m.left + 2} y={-16} className="fill-asphalt-500 text-[11px]">{yLabel}</text>
            {allX.filter((_, i) => i % xStep === 0).map((v) => (
              <text key={v} x={x(v)} y={innerH + 20} textAnchor="middle" className="fill-asphalt-400 text-[11px] tnum">
                {xTick(v)}
              </text>
            ))}

            {series.map((s) =>
              s.projected?.length ? (
                <path key={`b-${s.id}`} d={bandGen(s.projected) ?? ""} fill={s.colour} opacity={0.1} />
              ) : null,
            )}
            {series.map((s) => (
              <g key={s.id}>
                <path d={lineGen(s.points) ?? ""} fill="none" stroke={s.colour} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
                {s.projected?.length ? (
                  <path
                    d={lineGen([...(s.points.length ? [s.points[s.points.length - 1]] : []), ...s.projected]) ?? ""}
                    fill="none"
                    stroke={s.colour}
                    strokeWidth={2}
                    strokeDasharray="5 4"
                  />
                ) : null}
              </g>
            ))}

            {ends.map((e) => {
              const s = series.find((se) => se.id === e.id)!;
              return (
                <g key={`l-${e.id}`}>
                  {endLabels && Math.abs((e.y as number) - e.y0) > 2 && (
                    <path d={`M${e.x0 + 4},${e.y0} L${e.x0 + 12},${e.y}`} stroke="#6b717c" strokeWidth={1} />
                  )}
                  <circle cx={e.x0} cy={e.y0} r={4} fill={s.colour} stroke="#26292e" strokeWidth={2} />
                  {endLabels && (
                    <text x={e.x0 + 14} y={e.y} dy="0.32em" className="fill-paint text-[12px] font-semibold">{e.label}</text>
                  )}
                </g>
              );
            })}

            {hoverX != null && (
              <g pointerEvents="none">
                <line x1={x(hoverX)} x2={x(hoverX)} y2={innerH} stroke="#8d939d" strokeWidth={1} />
                {series.map((s) => {
                  const v = valueAt(s, hoverX);
                  return v == null ? null : <circle key={s.id} cx={x(hoverX)} cy={y(v)} r={4} fill={s.colour} stroke="#26292e" strokeWidth={2} />;
                })}
              </g>
            )}
            <rect
              width={innerW}
              height={innerH}
              fill="transparent"
              onPointerMove={onMove}
              onPointerLeave={() => setHoverX(null)}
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
                  <span aria-hidden="true" className="inline-block h-0.5 w-3 rounded" style={{ background: s.colour }} />
                  <span className="tnum font-semibold">{formatY(v as number)}</span>
                  <span className="text-asphalt-400">{s.label}</span>
                </p>
              ))}
          </div>
        )}
      </div>
    </figure>
  );
}

import { useId, useMemo, useRef, useState } from "react";

import { buildGeometry, type Geometry } from "./race/geometry";
import { useTracks } from "./race/useTracks";
import { SectionTitle } from "./ui";

// from flat out (dim) to the slowest corners (glowing, like brake discs)
const RAMP: Array<[number, [number, number, number]]> = [
  [0, [58, 63, 71]],
  [0.45, [178, 58, 50]],
  [1, [255, 132, 82]],
];

/** How hot a stretch looks: 0 flat out, 1 the slowest corners. */
const heat = (speed: number) => Math.max(0, Math.min(1, (1 - speed) / 0.72));

function colour(h: number): string {
  for (let i = 1; i < RAMP.length; i++) {
    const [t1, c1] = RAMP[i];
    const [t0, c0] = RAMP[i - 1];
    if (h <= t1) {
      const f = (h - t0) / (t1 - t0);
      return `rgb(${c0.map((v, k) => Math.round(v + (c1[k] - v) * f)).join(",")})`;
    }
  }
  return `rgb(${RAMP[RAMP.length - 1][1].join(",")})`;
}

function lapStats(g: Geometry) {
  const n = g.xs.length;
  let flat = 0;
  for (let i = 0; i < n; i++) if (g.speed[i] >= 0.98) flat += g.S[i + 1] - g.S[i];
  // the big stops: corners the car brakes hard for, each the low point of a deep dip in speed
  const stops: number[] = [];
  for (let i = 0; i < n; i++) {
    const v = g.speed[i];
    if (v > 0.55 || v > g.speed[(i - 1 + n) % n] || v > g.speed[(i + 1) % n]) continue;
    let before = v;
    for (let k = 1; k < n / 6; k++) before = Math.max(before, g.speed[(i - k + n) % n]);
    if (before - v >= 0.25 && !stops.some((j) => Math.abs(j - i) < 6)) stops.push(i);
  }
  let slowest = 0;
  for (let i = 1; i < n; i++) if (g.speed[i] < g.speed[slowest]) slowest = i;
  return { flat: flat / g.length, stops: stops.length, slowest };
}

/**
 * The lap by speed: the circuit drawn with every stretch coloured by how fast a car can go there,
 * worked out from the track's shape. A car can only take a corner of a given radius so fast, and only
 * brake and accelerate so hard (race/geometry.ts), the same physics the mini race on the homepage runs
 * on. Flat out stays dim; the slower the corner, the hotter it glows, like brake discs. Point at it,
 * or tap or slide a finger along it, to read any stretch.
 */
export function SpeedMap({ circuitId, circuitName }: { circuitId?: string | null; circuitName?: string | null }) {
  const tracks = useTracks();
  const track = circuitId ? tracks.data?.[circuitId] : undefined;
  const geo = useMemo(() => (track ? buildGeometry(track) : null), [track]);
  const stats = useMemo(() => (geo ? lapStats(geo) : null), [geo]);
  const glowId = useId().replace(/:/g, "");
  const svg = useRef<SVGSVGElement>(null);
  const [at, setAt] = useState<number | null>(null);
  if (!track || !geo || !stats) return null;
  const n = geo.xs.length;
  const segs = Array.from({ length: n }, (_, i) => {
    const j = (i + 1) % n;
    return { i, x1: geo.xs[i], y1: geo.ys[i], x2: geo.xs[j], y2: geo.ys[j], h: heat(geo.speed[i]) };
  });
  const read = (e: React.PointerEvent<SVGSVGElement>) => {
    const ctm = svg.current?.getScreenCTM();
    if (!ctm) return;
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(ctm.inverse());
    let best = 0;
    let gap = Infinity;
    for (let i = 0; i < n; i++) {
      const d = (geo.xs[i] - p.x) ** 2 + (geo.ys[i] - p.y) ** 2;
      if (d < gap) [gap, best] = [d, i];
    }
    setAt(gap < 70 * 70 ? best : null);
  };
  const v = at != null ? geo.speed[at] : null;
  const low = geo.xs[stats.slowest];
  const lowY = geo.ys[stats.slowest];
  return (
    <section>
      <SectionTitle
        note={`Worked out from the shape of ${circuitName ?? "the circuit"}: how fast a car can take each corner, and how hard it can brake and accelerate between them. The hotter it glows, the slower it is.`}
      >
        The lap, by speed
      </SectionTitle>
      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_16rem] lg:items-center">
        <figure className="panel relative p-4 md:p-6">
          <svg
            ref={svg}
            viewBox={`-30 -30 ${track.width + 60} ${track.height + 60}`}
            className="block h-auto w-full"
            role="img"
            aria-label={`${track.name}, coloured by speed: flat out for about ${Math.round(stats.flat * 100)}% of the lap, with ${stats.stops} big stops`}
            style={{ touchAction: "pan-y" }}
            onPointerDown={read}
            onPointerMove={read}
            onPointerLeave={(e) => e.pointerType === "mouse" && setAt(null)}
          >
            <defs>
              <filter id={glowId} x="-20%" y="-20%" width="140%" height="140%">
                <feGaussianBlur stdDeviation="9" />
              </filter>
            </defs>
            <path d={geo.path} fill="none" stroke="var(--color-asphalt-750)" strokeWidth={26} strokeLinejoin="round" />
            {/* the glow under the slow corners */}
            <g filter={`url(#${glowId})`} opacity={0.9}>
              {segs.filter((s) => s.h > 0.4).map((s) => (
                <line key={s.i} x1={s.x1} y1={s.y1} x2={s.x2} y2={s.y2} stroke={colour(s.h)} strokeWidth={22} strokeLinecap="round" />
              ))}
            </g>
            {segs.map((s) => (
              <line key={s.i} x1={s.x1} y1={s.y1} x2={s.x2} y2={s.y2} stroke={colour(s.h)} strokeWidth={10} strokeLinecap="round" />
            ))}
            {/* start / finish */}
            <g transform={`translate(${geo.xs[0]} ${geo.ys[0]}) rotate(${(Math.atan2(geo.ys[1] - geo.ys[0], geo.xs[1] - geo.xs[0]) * 180) / Math.PI})`}>
              <rect x={-2.5} y={-17} width={5} height={34} fill="var(--color-paint)" />
            </g>
            {/* the slowest corner */}
            <circle cx={low} cy={lowY} r={20} fill="none" stroke="var(--color-paint)" strokeWidth={3} />
            {at != null && (
              <circle cx={geo.xs[at]} cy={geo.ys[at]} r={13} fill="var(--color-paint)" stroke="var(--color-asphalt-900)" strokeWidth={4} />
            )}
          </svg>
          <figcaption className="mt-3 min-h-[1.5rem] text-sm text-asphalt-400">
            {v != null ? (
              <span className="text-paint">
                {v >= 0.98 ? "Flat out" : `About ${Math.round(v * 100)}% of top speed`}
                <span className="text-asphalt-400">{at === stats.slowest ? ", the slowest corner" : ""}</span>
              </span>
            ) : (
              "The circle marks the slowest corner; the bar across the track is the start and finish line."
            )}
          </figcaption>
        </figure>
        <div className="space-y-6">
          <div>
            <p className="tnum display text-5xl">{Math.round(stats.flat * 100)}%</p>
            <p className="mt-1 text-asphalt-300">of the lap flat out</p>
          </div>
          <div>
            <p className="tnum display text-5xl">{stats.stops}</p>
            <p className="mt-1 text-asphalt-300">{stats.stops === 1 ? "big stop" : "big stops"}, where the car brakes hardest</p>
          </div>
          <div aria-hidden="true">
            <span className="block h-2 rounded-full" style={{ background: `linear-gradient(90deg, ${[0, 0.25, 0.5, 0.75, 1].map(colour).join(",")})` }} />
            <span className="mt-1.5 flex justify-between text-xs text-asphalt-400">
              <span>Flat out</span>
              <span>Slowest corners</span>
            </span>
          </div>
        </div>
      </div>
    </section>
  );
}

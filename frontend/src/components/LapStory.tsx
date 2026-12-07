import { useMemo, useRef, useState } from "react";

import { gsap, useGSAP } from "../lib/motion";
import { buildGeometry, pointAt } from "./race/geometry";
import { CarShape } from "./race/CarShape";
import { useTracks } from "./race/useTracks";
import { SectionTitle } from "./ui";

const CIRCUIT = "silverstone";
/** Wide screens without reduced motion get the lap; everyone else gets the still version. */
const LAP = "(min-width: 1024px) and (prefers-reduced-motion: no-preference)";
const STILL = "(max-width: 1023px), (prefers-reduced-motion: reduce)";
const STEPS = [
  {
    title: "Every driver, described",
    body: "Before each session, every driver gets about 45 numbers: recent results and qualifying form, how far off the fastest car they've been over a lap and over a race, the gap to their teammate, their record at this circuit, practice pace when there is any and, for races, the starting grid.",
  },
  {
    title: "Weighed against the field",
    body: "The network compares each driver with everyone else in the field, because a quick car stuck in traffic is a different story from a quick car with clear air.",
  },
  {
    title: "Three answers",
    body: "Out come each driver's chance to win, an order for everyone behind the winner, and each car's risk of retiring.",
  },
  {
    title: "20,000 races",
    body: "Then the race is run 20,000 times. Counting how often everything happens gives the odds you see: win, podium, points and every finishing position.",
  },
];

/**
 * How a prediction is made, told over one lap: on wide screens the section holds still while a car
 * drives Silverstone as you scroll, and each quarter of the lap lights up the next step.
 */
export function LapStory() {
  const tracks = useTracks();
  const sectionRef = useRef<HTMLElement>(null);
  const carRef = useRef<SVGGElement>(null);
  const trailRef = useRef<SVGPathElement>(null);
  const [active, setActive] = useState(() => (typeof window !== "undefined" && window.matchMedia?.(LAP).matches ? 0 : -1));
  const track = tracks.data?.[CIRCUIT];
  const geo = useMemo(() => (track ? buildGeometry(track) : null), [track]);
  const marks = geo ? [0.02, 0.27, 0.52, 0.77].map((f) => pointAt(geo, f * geo.length)) : [];
  // -1 is the still version (phones, reduced motion): the whole lap shown at once
  const lit = (i: number) => active === -1 || active >= i;

  useGSAP(
    () => {
      if (!geo || !carRef.current || !trailRef.current) return;
      const car = carRef.current;
      const trail = trailRef.current;
      const place = (p: number) => {
        const pt = pointAt(geo, p * geo.length);
        car.setAttribute("transform", `translate(${pt.x.toFixed(1)} ${pt.y.toFixed(1)}) rotate(${((pt.angle * 180) / Math.PI).toFixed(1)}) scale(4)`);
      };
      const mm = gsap.matchMedia();
      mm.add(LAP, () => {
        const state = { p: 0 };
        place(0);
        gsap.set(trail, { drawSVG: "0% 0%" });
        setActive(0);
        gsap.to(state, {
          p: 0.995,
          ease: "none",
          onUpdate: () => {
            place(state.p);
            gsap.set(trail, { drawSVG: `0% ${(state.p * 100).toFixed(2)}%` });
            setActive(Math.min(3, Math.floor(state.p * 4)));
          },
          scrollTrigger: { trigger: sectionRef.current, start: "top top+=80", end: "+=2200", scrub: 0.7, pin: true },
        });
      });
      mm.add(STILL, () => {
        place(0.995);
        gsap.set(trail, { drawSVG: "0% 100%" });
        setActive(-1);
      });
      return () => mm.revert();
    },
    { dependencies: [geo], scope: sectionRef },
  );

  return (
    <section ref={sectionRef} className="grid grid-cols-1 items-center gap-10 py-4 lg:min-h-[calc(100vh-112px)] lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] lg:gap-14">
      <figure className="panel p-4 md:p-6">
        {track && geo ? (
          <svg viewBox={`0 0 ${track.width} ${track.height}`} className="block h-auto w-full" role="img"
            aria-label={`${track.name}, with a car driving one lap`}>
            <path d={geo.path} fill="none" stroke="#f1f0ea" strokeOpacity={0.8} strokeWidth={30} strokeLinejoin="round" />
            <path d={geo.path} fill="none" stroke="#2c2f35" strokeWidth={25} strokeLinejoin="round" />
            <path ref={trailRef} d={geo.path} fill="none" stroke="#b36bff" strokeWidth={7} strokeLinejoin="round" strokeLinecap="round" />
            {marks.map((m, i) => (
              <g key={i} transform={`translate(${m.x} ${m.y})`}>
                <circle r={24} fill={lit(i) ? "#b36bff" : "#1f2125"} stroke="#f1f0ea" strokeWidth={3} />
                <text textAnchor="middle" dy="0.35em" className="text-[24px] font-bold" fill={lit(i) ? "#ffffff" : "#f1f0ea"}>{i + 1}</text>
              </g>
            ))}
            <g ref={carRef}>
              <CarShape colour="#f1f0ea" />
            </g>
          </svg>
        ) : (
          <div className="aspect-[16/10] animate-pulse rounded-lg bg-asphalt-800" />
        )}
        <figcaption className="mt-3 text-sm text-asphalt-400">One lap of Silverstone, traced from a real race lap.</figcaption>
      </figure>
      <div>
        <SectionTitle>How a prediction is made</SectionTitle>
        <ol className="space-y-5">
        {STEPS.map((s, i) => {
          const open = active === -1 || active === i;
          const look = open ? "opacity-100" : i < active ? "opacity-60" : "translate-x-1 opacity-35";
          return (
            <li key={s.title} className={`grid grid-cols-[2.5rem_1fr] gap-3 transition-[opacity,transform] duration-500 ease-flag ${look}`}>
              <span className={`display text-3xl ${lit(i) ? "text-purple" : "text-asphalt-500"}`}>{i + 1}</span>
              <div>
                <h3 className="text-xl font-bold" style={{ fontStretch: "112%" }}>{s.title}</h3>
                {/* while the lap plays, only the step the car has reached is spelled out */}
                <div className={`grid transition-[grid-template-rows] duration-500 ease-flag ${open ? "grid-rows-[1fr]" : "grid-rows-[0fr]"}`}>
                  <p className="overflow-hidden pt-1.5 text-[1.0625rem] leading-relaxed text-asphalt-300">{s.body}</p>
                </div>
              </div>
            </li>
          );
        })}
        </ol>
      </div>
    </section>
  );
}

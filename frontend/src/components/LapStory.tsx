import { useMemo, useRef, useState } from "react";

import { gsap, ScrollTrigger, useGSAP } from "../lib/motion";
import { buildGeometry, pointAt } from "./race/geometry";
import { CarShape } from "./race/CarShape";
import { useTracks } from "./race/useTracks";
import { SectionTitle } from "./ui";

const CIRCUIT = "silverstone";
/** Wide screens hold the whole section still while the car laps; phones keep the circuit stuck to the
 * top of the screen and drive it as you read; with reduced motion it's the finished lap, all at once. */
const LAP = "(min-width: 1024px) and (prefers-reduced-motion: no-preference)";
const PHONE = "(max-width: 1023px) and (prefers-reduced-motion: no-preference)";
const STILL = "(prefers-reduced-motion: reduce)";
const READING_LINE = 0.72; // how far down a phone screen the eye is when reading a step
const MARKS = [0.02, 0.27, 0.52, 0.77]; // where on the lap each step's marker sits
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
 * How a prediction is made, told over one lap: a car drives Silverstone as you scroll, and each quarter
 * of the lap lights up the next step. On wide screens the section holds still while it laps; on a
 * phone, where the four steps don't fit on one screen, the circuit sticks to the top and the steps
 * scroll up under it, the car driving each one's quarter as it's read.
 */
export function LapStory() {
  const tracks = useTracks();
  const sectionRef = useRef<HTMLElement>(null);
  const carRef = useRef<SVGGElement>(null);
  const trailRef = useRef<SVGPathElement>(null);
  const still = typeof window !== "undefined" && !!window.matchMedia?.(STILL).matches;
  // the step being told (-1: the still version, every step at once) and how many markers the car has passed
  const [active, setActive] = useState(still ? -1 : 0);
  const [passed, setPassed] = useState(still ? MARKS.length : 0);
  const track = tracks.data?.[CIRCUIT];
  const geo = useMemo(() => (track ? buildGeometry(track) : null), [track]);
  const marks = geo ? MARKS.map((f) => pointAt(geo, f * geo.length)) : [];
  const lit = (i: number) => active === -1 || active >= i;

  useGSAP(
    () => {
      if (!geo || !carRef.current || !trailRef.current) return;
      const car = carRef.current;
      const trail = trailRef.current;
      // The trail is the lap so far, rebuilt as a line from the start to wherever the car is. (It used to
      // be the whole lap with a dash pattern revealing part of it, but phone browsers don't all measure a
      // dash the same way: some repeated the pattern round the lap, so it grew from four places at once.)
      const n = geo.xs.length;
      const trace = (p: number) => {
        const d = Math.max(0, Math.min(1, p)) * geo.length;
        if (d < 1) {
          trail.setAttribute("d", "");
          return;
        }
        let lo = 0;
        let hi = n;
        while (hi - lo > 1) {
          const mid = (lo + hi) >> 1;
          if (geo.S[mid] <= d) lo = mid;
          else hi = mid;
        }
        let line = `M${geo.xs[0]},${geo.ys[0]}`;
        for (let k = 1; k <= lo; k++) line += `L${geo.xs[k]},${geo.ys[k]}`;
        const at = pointAt(geo, d);
        trail.setAttribute("d", `${line}L${at.x.toFixed(1)},${at.y.toFixed(1)}`);
      };
      const place = (p: number) => {
        // a marker lights up as the car reaches it, not before
        setPassed(MARKS.filter((f) => p >= f).length);
        const pt = pointAt(geo, p * geo.length);
        car.setAttribute("transform", `translate(${pt.x.toFixed(1)} ${pt.y.toFixed(1)}) rotate(${((pt.angle * 180) / Math.PI).toFixed(1)}) scale(4)`);
      };
      const mm = gsap.matchMedia();
      mm.add(LAP, () => {
        const state = { p: 0 };
        place(0);
        trace(0);
        setActive(0);
        gsap.to(state, {
          p: 0.995,
          ease: "none",
          onUpdate: () => {
            place(state.p);
            trace(state.p);
            setActive(Math.min(3, Math.floor(state.p * 4)));
          },
          scrollTrigger: { trigger: sectionRef.current, start: "top top+=80", end: "+=2200", scrub: 0.7, pin: true, invalidateOnRefresh: true },
        });
      });
      mm.add(PHONE, () => {
        // how far round the lap the reading has got: each step is a quarter, and where the reading line
        // sits within the step the eye is on says how far through that quarter
        const steps = gsap.utils.toArray<HTMLElement>("[data-step]", sectionRef.current);
        let target = 0;
        let shown = -1;
        const read = () => {
          const line = window.innerHeight * READING_LINE;
          let p = 0;
          steps.forEach((li, i) => {
            const r = li.getBoundingClientRect();
            if (r.top <= line) p = (i + Math.min(1, (line - r.top) / Math.max(1, r.height))) / 4;
          });
          target = Math.min(0.995, p);
        };
        // the car eases after the reading rather than jumping with every flick of the thumb
        const drive = () => {
          const next = shown < 0 ? target : shown + (target - shown) * 0.16;
          if (Math.abs(next - shown) < 0.0004) return;
          shown = next;
          place(shown);
          trace(shown);
          setActive(Math.min(3, Math.floor(shown * 4)));
        };
        const st = ScrollTrigger.create({ trigger: sectionRef.current, start: "top bottom", end: "bottom top", onUpdate: read, onRefresh: read });
        read();
        drive();
        gsap.ticker.add(drive);
        return () => {
          gsap.ticker.remove(drive);
          st.kill();
        };
      });
      mm.add(STILL, () => {
        place(0.995);
        trace(0.995);
        setActive(-1);
      });
      return () => mm.revert();
    },
    { dependencies: [geo], scope: sectionRef },
  );

  return (
    // phones: a plain column, so the circuit can stick to the top for the whole section (in a grid it could
    // only stick within its own row); wide screens: side by side, and the whole section is pinned instead
    <section ref={sectionRef} className="flex flex-col gap-8 py-4 lg:grid lg:min-h-[calc(100vh-112px)] lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] lg:items-center lg:gap-14">
      <div className="sticky top-16 z-10 bg-asphalt-900 pb-3 pt-2 after:pointer-events-none after:absolute after:inset-x-0 after:top-full after:h-8 after:bg-gradient-to-b after:from-asphalt-900 after:to-transparent motion-reduce:static motion-reduce:after:hidden lg:static lg:bg-transparent lg:p-0 lg:after:hidden">
      <figure className="panel p-3 md:p-6">
        {track && geo ? (
          <svg viewBox={`0 0 ${track.width} ${track.height}`} className="block h-auto w-full" role="img"
            aria-label={`${track.name}, with a car driving one lap`}>
            <path d={geo.path} fill="none" stroke="#f1f0ea" strokeOpacity={0.8} strokeWidth={30} strokeLinejoin="round" />
            <path d={geo.path} fill="none" stroke="#2c2f35" strokeWidth={25} strokeLinejoin="round" />
            <path ref={trailRef} fill="none" stroke="#b36bff" strokeWidth={7} strokeLinejoin="round" strokeLinecap="round" />
            {marks.map((m, i) => (
              <g key={i} transform={`translate(${m.x} ${m.y})`}>
                {/* a sector done: a ring goes out from the marker as the car crosses it (and again if you scroll back and cross it again) */}
                {passed > i && active !== -1 && <circle r={24} fill="none" stroke="#b36bff" strokeWidth={5} className="sector-ping" />}
                <circle r={24} fill={passed > i ? "#b36bff" : "#1f2125"} stroke="#f1f0ea" strokeWidth={3} className="transition-[fill] duration-300" />
                <text textAnchor="middle" dy="0.35em" className="text-[24px] font-bold" fill={passed > i ? "#ffffff" : "#f1f0ea"}>{i + 1}</text>
              </g>
            ))}
            <g ref={carRef}>
              <CarShape colour="#f1f0ea" />
            </g>
          </svg>
        ) : (
          <div className="aspect-[16/10] animate-pulse rounded-lg bg-asphalt-800" />
        )}
        <figcaption className="mt-2 text-xs text-asphalt-400 md:mt-3 md:text-sm">One lap of Silverstone, traced from a real race lap.</figcaption>
      </figure>
      </div>
      <div>
        <SectionTitle>How a prediction is made</SectionTitle>
        <ol className="space-y-5">
        {STEPS.map((s, i) => {
          const open = active === -1 || active === i;
          // every step keeps its height while the section is pinned (a section that grows and shrinks
          // under the scroll makes the pin jump); the step the car has reached is the bright one
          const look = open ? "opacity-100" : i < active ? "opacity-45" : "translate-x-1 opacity-25";
          return (
            <li key={s.title} data-step className={`grid grid-cols-[2.5rem_1fr] gap-3 transition-[opacity,transform] duration-500 ease-flag ${look}`}>
              <span className={`display text-3xl ${lit(i) ? "text-purple" : "text-asphalt-500"}`}>{i + 1}</span>
              <div>
                <h3 className="text-xl font-bold" style={{ fontStretch: "112%" }}>{s.title}</h3>
                <p className="pt-1.5 text-[1.0625rem] leading-relaxed text-asphalt-300">{s.body}</p>
              </div>
            </li>
          );
        })}
        </ol>
      </div>
    </section>
  );
}

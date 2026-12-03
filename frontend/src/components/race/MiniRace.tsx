import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import { api, type RacePrediction } from "../../lib/api";
import { Flip, gsap, useGSAP, useReducedMotion } from "../../lib/motion";
import { useGridLabOptions } from "../../lib/queries";
import { Segmented, Select } from "../ui";
import { CarShape } from "./CarShape";
import { buildGeometry, pointAt } from "./geometry";
import { createRace, currentLap, type Entrant, formatLap, type Race, type Standing, standings, stepRace } from "./sim";
import { useTracks } from "./useTracks";

const LAPS = 5;
const SPEEDS = [
  { value: 1, label: "1x" },
  { value: 2, label: "2x" },
  { value: 4, label: "4x" },
];

export function MiniRace({ defaultCircuit }: { defaultCircuit?: string | null }) {
  const reduced = useReducedMotion();
  const tracks = useTracks();
  const opts = useGridLabOptions();
  const [circuit, setCircuit] = useState<string | null>(null);
  const [speed, setSpeed] = useState(1);
  const [runId, setRunId] = useState(0);
  const [status, setStatus] = useState<"grid" | "lights" | "racing" | "done">("grid");
  const [tower, setTower] = useState<Standing[]>([]);
  const [gained, setGained] = useState<Set<string>>(new Set());
  const [lap, setLap] = useState(1);
  const [fastest, setFastest] = useState<{ code: string; time: string } | null>(null);
  const [hover, setHover] = useState<string | null>(null);

  const rootRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<SVGGElement>(null);
  const lightsRef = useRef<HTMLDivElement>(null);
  const towerRef = useRef<HTMLOListElement>(null);
  const carRefs = useRef<Record<string, SVGGElement | null>>({});
  const raceRef = useRef<Race | null>(null);
  const speedRef = useRef(1);
  const visibleRef = useRef(false);
  const flipState = useRef<ReturnType<typeof Flip.getState> | null>(null);
  const lastPos = useRef<Record<string, number>>({});
  const lightsTl = useRef<gsap.core.Timeline | null>(null);
  const restartCall = useRef<gsap.core.Tween | null>(null);
  speedRef.current = speed;

  // default to the next race's circuit
  useEffect(() => {
    if (!tracks.data || circuit) return;
    const keys = Object.keys(tracks.data);
    setCircuit(defaultCircuit && tracks.data[defaultCircuit] ? defaultCircuit : keys[0]);
  }, [tracks.data, circuit, defaultCircuit]);

  // the model's view of this circuit: who's quick here
  const field = useQuery({
    queryKey: ["mini-race-field", circuit],
    queryFn: () =>
      api.post<RacePrediction>("/api/grid-lab", {
        circuit_id: circuit,
        chaos: 1,
        grid: opts.data!.default_grid.map((d, i) => ({ driver_id: d, position: i + 1 })),
      }),
    enabled: !!circuit && !!opts.data,
    staleTime: Infinity,
    placeholderData: keepPreviousData,
  });

  const track = circuit && tracks.data ? tracks.data[circuit] : null;
  const geo = useMemo(() => (track ? buildGeometry(track) : null), [track]);

  const entrants: Entrant[] | null = useMemo(() => {
    if (!field.data || !opts.data) return null;
    const byId = new Map(field.data.drivers.map((d) => [d.driver_id, d]));
    const ranked = [...field.data.drivers].sort((a, b) => a.exp_pos - b.exp_pos).map((d) => d.driver_id);
    return opts.data.default_grid
      .filter((id) => byId.has(id))
      .map((id) => {
        const d = byId.get(id)!;
        return {
          id, code: d.code, name: d.name, colour: d.team.colour,
          pace: 1 - 0.0045 * ranked.indexOf(id),
          retireChance: Math.min(0.12, d.p_dnf * 0.5),
        };
      });
  }, [field.data, opts.data]);

  const placeCars = useCallback(() => {
    const race = raceRef.current;
    if (!race || !geo) return;
    for (const car of race.cars) {
      const el = carRefs.current[car.id];
      if (!el) continue;
      const p = pointAt(geo, car.d);
      const x = p.x - Math.sin(p.angle) * car.lane;
      const y = p.y + Math.cos(p.angle) * car.lane;
      el.setAttribute("transform", `translate(${x.toFixed(2)} ${y.toFixed(2)}) rotate(${((p.angle * 180) / Math.PI).toFixed(1)}) scale(1.35)`);
      el.style.opacity = car.out && car.v < 0.02 ? "0.4" : "1";
    }
  }, [geo]);

  const pushTower = useCallback(() => {
    const race = raceRef.current;
    if (!race || !geo) return;
    const next = standings(geo, race);
    const up = new Set<string>();
    next.forEach((s) => {
      const before = lastPos.current[s.id];
      if (before != null && s.position < before && !s.out) up.add(s.id);
      lastPos.current[s.id] = s.position;
    });
    if (towerRef.current && !reduced) flipState.current = Flip.getState(towerRef.current.querySelectorAll("[data-row]"));
    setTower(next);
    setGained(up);
    setLap(currentLap(geo, race));
    const f = race.fastest;
    setFastest(f ? { code: race.cars.find((c) => c.id === f.id)!.code, time: formatLap(f.time) } : null);
  }, [geo, reduced]);

  useLayoutEffect(() => {
    if (!flipState.current) return;
    Flip.from(flipState.current, { duration: 0.35, ease: "power2.inOut" });
    flipState.current = null;
  }, [tower]);

  const startLights = useCallback(() => {
    const race = raceRef.current;
    if (!race || race.started || !lightsRef.current) return;
    lightsTl.current?.kill();
    setStatus("lights");
    const lamps = lightsRef.current.querySelectorAll("[data-lamp]");
    const on = { backgroundColor: "#ff2a1f", boxShadow: "0 0 16px 3px rgba(255,42,31,0.65)", duration: 0.06 };
    const off = { backgroundColor: "#35100e", boxShadow: "0 0 0 0 rgba(0,0,0,0)", duration: 0.05 };
    const tl = gsap.timeline();
    tl.set(lamps, off);
    lamps.forEach((lamp, i) => tl.to(lamp, on, 0.4 + i * 0.6));
    tl.to(lamps, off, `+=${0.45 + Math.random() * 0.8}`); // lights out!
    tl.add(() => {
      race.started = true;
      setStatus("racing");
    });
    lightsTl.current = tl;
  }, []);

  // a new race whenever the track, the field or the restart button changes
  useEffect(() => {
    if (!geo || !entrants) return;
    lightsTl.current?.kill();
    restartCall.current?.kill();
    raceRef.current = createRace(geo, entrants, LAPS);
    lastPos.current = {};
    setStatus("grid");
    requestAnimationFrame(() => {
      placeCars();
      pushTower();
      if (visibleRef.current && !reduced) startLights();
    });
  }, [geo, entrants, runId, placeCars, pushTower, startLights, reduced]);

  // only run while on screen
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const io = new IntersectionObserver(([entry]) => {
      visibleRef.current = entry.isIntersecting;
      const race = raceRef.current;
      if (entry.isIntersecting && race && !race.started && !reduced && !lightsTl.current?.isActive()) startLights();
    }, { threshold: 0.25 });
    io.observe(el);
    return () => io.disconnect();
  }, [startLights, reduced]);

  // the race loop runs on GSAP's ticker (shared with smooth scrolling)
  useEffect(() => {
    if (!geo) return;
    let sinceTower = 0;
    const tick = (_time: number, deltaMs: number) => {
      const race = raceRef.current;
      if (!race || !visibleRef.current || !race.started || race.done) return;
      // keep real time even at low frame rates; small sub-steps keep the physics stable
      const dt = Math.min(deltaMs / 1000, 0.1) * speedRef.current;
      const steps = Math.max(1, Math.ceil(dt / 0.02));
      for (let i = 0; i < steps; i++) stepRace(geo, race, dt / steps);
      placeCars();
      sinceTower += deltaMs;
      if (sinceTower > 240 || race.done) {
        sinceTower = 0;
        pushTower();
      }
      if (race.done) {
        setStatus("done");
        restartCall.current = gsap.delayedCall(6, () => setRunId((r) => r + 1));
      }
    };
    gsap.ticker.add(tick);
    return () => gsap.ticker.remove(tick);
  }, [geo, placeCars, pushTower]);

  // the circuit draws itself in when it changes
  useGSAP(
    () => {
      if (!trackRef.current || reduced) return;
      const paths = trackRef.current.querySelectorAll("[data-draw]");
      gsap.fromTo(paths, { drawSVG: "0%" }, { drawSVG: "100%", duration: 1.5, ease: "power2.inOut", stagger: 0.1 });
    },
    { dependencies: [circuit, reduced], scope: trackRef },
  );

  useEffect(() => () => {
    lightsTl.current?.kill();
    restartCall.current?.kill();
  }, []);

  const options = useMemo(
    () =>
      tracks.data
        ? Object.entries(tracks.data).sort((a, b) => a[1].race_name.localeCompare(b[1].race_name))
        : [],
    [tracks.data],
  );
  const winner = status === "done" ? tower[0] : null;
  const start = geo ? pointAt(geo, 0) : null;

  return (
    <div ref={rootRef} className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_15rem]">
      <div>
        <div className="mb-4 flex flex-wrap items-end gap-4">
          <Select label="Circuit" value={circuit ?? ""} onChange={(v) => setCircuit(v)}>
            {options.map(([id, t]) => (
              <option key={id} value={id}>{t.race_name.replace(" Grand Prix", " GP")} ({t.locality})</option>
            ))}
          </Select>
          <div className="flex flex-col gap-1.5 text-sm">
            <span className="text-asphalt-400">Speed</span>
            <Segmented label="Race speed" value={speed} options={SPEEDS} onChange={setSpeed} />
          </div>
          <button type="button" className="btn btn-ghost" onClick={() => setRunId((r) => r + 1)}>
            {status === "grid" && reduced ? "Start the race" : "Restart"}
          </button>
          <div className="ml-auto flex items-center gap-5 text-sm">
            <span className="tnum text-asphalt-300">Lap <span className="font-semibold text-paint">{lap}</span> of {LAPS}</span>
            {fastest && (
              <span className="tnum text-asphalt-300">
                Fastest lap <span className="font-semibold text-purple">{fastest.code} {fastest.time}</span>
              </span>
            )}
          </div>
        </div>

        <div className="relative overflow-hidden rounded-xl border border-asphalt-750 bg-asphalt-950/60 p-3 sm:p-5">
          <div ref={lightsRef} aria-hidden="true" className={`absolute left-4 top-4 z-10 flex gap-1.5 rounded-md bg-black/60 px-2 py-1.5 transition-opacity duration-500 ${status === "lights" || status === "grid" ? "opacity-100" : "opacity-0"}`}>
            {[0, 1, 2, 3, 4].map((i) => (
              <span key={i} data-lamp className="h-3.5 w-3.5 rounded-full" style={{ backgroundColor: "#35100e" }} />
            ))}
          </div>
          {track && geo ? (
            <svg viewBox={`0 0 ${track.width} ${track.height}`} className="block h-auto w-full" role="img"
              aria-label={`${track.name}: a five-lap race with ${entrants?.length ?? 22} cars`}>
              <defs>
                <pattern id="chequer" width="4" height="4" patternUnits="userSpaceOnUse">
                  <rect width="4" height="4" fill="#0d0e10" />
                  <rect width="2" height="2" fill="#f1f0ea" />
                  <rect x="2" y="2" width="2" height="2" fill="#f1f0ea" />
                </pattern>
              </defs>
              <g ref={trackRef} key={circuit}>
                <path data-draw d={geo.path} fill="none" stroke="#f1f0ea" strokeOpacity={0.85} strokeWidth={28} strokeLinejoin="round" strokeLinecap="round" />
                <path data-draw d={geo.path} fill="none" stroke="#2c2f35" strokeWidth={23} strokeLinejoin="round" strokeLinecap="round" />
                {start && (
                  <rect x={-2} y={-12} width={4} height={24} fill="url(#chequer)"
                    transform={`translate(${start.x} ${start.y}) rotate(${(start.angle * 180) / Math.PI})`} />
                )}
              </g>
              <g>
                {(entrants ?? []).map((e) => (
                  <g key={e.id} ref={(el) => { carRefs.current[e.id] = el; }}>
                    {hover === e.id && <circle r={11} fill="none" stroke="#f1f0ea" strokeWidth={1.6} />}
                    <CarShape colour={e.colour} />
                  </g>
                ))}
              </g>
            </svg>
          ) : (
            <div className="aspect-[16/9] animate-pulse rounded-lg bg-asphalt-850" />
          )}
          {winner && (
            <div className="absolute inset-x-4 bottom-4 flex flex-wrap items-center justify-between gap-3 rounded-lg bg-asphalt-950/90 px-4 py-3">
              <p className="flex items-center gap-3 font-semibold">
                <span aria-hidden="true" className="inline-block h-4 w-6 rounded-sm" style={{ background: "repeating-conic-gradient(#f1f0ea 0% 25%, #0d0e10 0% 50%) 0 0 / 8px 8px" }} />
                {winner.code} takes the chequered flag
              </p>
              <span className="text-sm text-asphalt-400">Next race starts in a few seconds</span>
            </div>
          )}
        </div>
        <p className="sr-only" aria-live="polite">{winner ? `${winner.code} won the race.` : ""}</p>
      </div>

      <div className="rounded-xl border border-asphalt-750 bg-asphalt-850">
        <p className="border-b border-asphalt-750 px-4 py-2.5 text-sm text-asphalt-400">Running order</p>
        <ol ref={towerRef} className="max-h-[34rem] overflow-y-auto py-1" data-lenis-prevent aria-label="Running order">
          {tower.map((s) => (
            <li
              key={s.id}
              data-row
              data-flip-id={s.id}
              onPointerEnter={() => setHover(s.id)}
              onPointerLeave={() => setHover(null)}
              className={`grid grid-cols-[1.6rem_0.25rem_minmax(0,1fr)_auto] items-center gap-2 px-4 py-1 text-sm transition-colors duration-700 ${
                gained.has(s.id) ? "bg-green/15" : ""
              } ${s.out ? "text-asphalt-500" : ""}`}
            >
              <span className="tnum text-asphalt-400">{s.position}</span>
              <span className="h-4 w-1 rounded-[1px]" style={{ background: s.colour }} />
              <span className={`font-semibold ${s.fastest ? "text-purple" : ""}`}>{s.code}</span>
              <span className="tnum text-xs text-asphalt-400">{s.gap}</span>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}

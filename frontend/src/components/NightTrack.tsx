import { useEffect, useMemo, useRef } from "react";

import type { DriverCard } from "../lib/api";
import { reducedMotion } from "../lib/motion";
import { buildGeometry, pointAt } from "./race/geometry";
import { useTracks } from "./race/useTracks";

type Runner = DriverCard & { exp_pos?: number };

interface Car {
  colour: string;
  pace: number;
  d: number; // distance round the lap, in track units
  lane: number; // sideways offset, so trails don't sit exactly on top of each other
  px: number;
  py: number;
  seen: boolean;
}

const LAP_SECONDS = 13; // the leader's lap, in real seconds: slow enough to read, quick enough to feel fast
const FADE = 0.022; // how much of the light each frame takes away (at 60 fps): the shutter speed

/**
 * The circuit at night on a long exposure. Every car the model rates leaves a light trail in its team
 * colour, lapping at the pace the model gives it on this track (slower through the corners, as the
 * geometry says). Two canvases: the track is drawn once; the light is drawn every frame and fades a
 * little each time, so the trails linger like a slow shutter. The camera tilt and drift are CSS.
 * Stops when it's off screen or the tab is hidden; with "reduce motion" it's a single still exposure.
 */
export function NightTrack({ circuitId, drivers, className = "" }: { circuitId?: string | null; drivers?: Runner[]; className?: string }) {
  const tracks = useTracks();
  const track = circuitId && tracks.data ? (tracks.data[circuitId] ?? null) : null;
  const geo = useMemo(() => (track ? buildGeometry(track) : null), [track]);
  const runners = useMemo(() => {
    const ranked = [...(drivers ?? [])].sort((a, b) => (a.exp_pos ?? 99) - (b.exp_pos ?? 99));
    return ranked.slice(0, 22).map((d, i) => ({ colour: d.team.colour, pace: 1 - 0.0065 * i }));
  }, [drivers]);
  const boxRef = useRef<HTMLDivElement>(null);
  const baseRef = useRef<HTMLCanvasElement>(null);
  const lightRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const box = boxRef.current;
    const base = baseRef.current;
    const light = lightRef.current;
    if (!geo || !track || !box || !base || !light || !runners.length) return;
    const bctx = base.getContext("2d");
    const lctx = light.getContext("2d");
    if (!bctx || !lctx) return;
    const still = reducedMotion();

    let w = 0;
    let h = 0;
    let scale = 1;
    let ox = 0;
    let oy = 0;
    // the leader covers a lap in LAP_SECONDS at an average of ~0.75 of top speed
    const unitsPerSecond = geo.length / (LAP_SECONDS * 0.75);
    const cars: Car[] = runners.map((r, i) => ({
      ...r,
      d: ((i * 0.618034) % 1) * geo.length, // spread round the lap, so the exposure fills quickly
      lane: ((i % 5) - 2) * 1.7,
      px: 0,
      py: 0,
      seen: false,
    }));

    const at = (c: Car) => {
      const p = pointAt(geo, c.d);
      return {
        x: ox + (p.x - Math.sin(p.angle) * c.lane) * scale,
        y: oy + (p.y + Math.cos(p.angle) * c.lane) * scale,
        speed: p.speed,
      };
    };

    const drawTrack = () => {
      bctx.clearRect(0, 0, w, h);
      bctx.save();
      bctx.translate(ox, oy);
      bctx.scale(scale, scale);
      const path = new Path2D(geo.path);
      bctx.lineJoin = "round";
      bctx.lineCap = "round";
      bctx.strokeStyle = "rgba(255,255,255,0.13)"; // the white lines at the track edge
      bctx.lineWidth = 19;
      bctx.stroke(path);
      bctx.strokeStyle = "#0c0e11"; // asphalt
      bctx.lineWidth = 16;
      bctx.stroke(path);
      // start / finish line
      const p = pointAt(geo, 0);
      bctx.translate(p.x, p.y);
      bctx.rotate(p.angle);
      bctx.fillStyle = "rgba(255,255,255,0.55)";
      bctx.fillRect(-1, -8, 2, 16);
      bctx.restore();
    };

    const resize = () => {
      const r = box.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 1.75);
      w = Math.max(1, r.width);
      h = Math.max(1, r.height);
      for (const c of [base, light]) {
        c.width = Math.round(w * dpr);
        c.height = Math.round(h * dpr);
      }
      bctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      lctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      scale = Math.min((w * 0.9) / track.width, (h * 0.9) / track.height);
      ox = (w - track.width * scale) / 2;
      oy = (h - track.height * scale) / 2;
      // the first-visit intro lands its lights on this track, so it reads how the circuit fits the canvas
      box.dataset.fit = `${w} ${h} ${scale} ${ox} ${oy}`;
      drawTrack();
      lctx.clearRect(0, 0, w, h);
      cars.forEach((c) => (c.seen = false));
    };

    const step = (dt: number) => {
      // the shutter: take away a little of the old light
      lctx.globalCompositeOperation = "destination-out";
      lctx.fillStyle = `rgba(0,0,0,${1 - Math.pow(1 - FADE, dt * 60)})`;
      lctx.fillRect(0, 0, w, h);
      // and add the new light on top of what's left
      lctx.globalCompositeOperation = "lighter";
      lctx.lineCap = "round";
      for (const c of cars) {
        const now = at(c);
        c.d += unitsPerSecond * dt * c.pace * (0.3 + 0.7 * now.speed);
        const next = at(c);
        if (c.seen) {
          lctx.shadowColor = c.colour;
          lctx.shadowBlur = 14;
          lctx.strokeStyle = c.colour;
          lctx.lineWidth = 3;
          lctx.beginPath();
          lctx.moveTo(c.px, c.py);
          lctx.lineTo(next.x, next.y);
          lctx.stroke();
          lctx.shadowBlur = 0;
          lctx.strokeStyle = "rgba(255,255,255,0.55)"; // the hot core of the light
          lctx.lineWidth = 1;
          lctx.stroke();
        }
        c.px = next.x;
        c.py = next.y;
        c.seen = true;
      }
    };

    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(box);

    if (still) {
      for (let i = 0; i < 420; i++) step(1 / 60); // one still exposure
      return () => ro.disconnect();
    }

    let raf = 0;
    let last = 0;
    let visible = true;
    const loop = (t: number) => {
      const dt = last ? Math.min(0.05, (t - last) / 1000) : 1 / 60;
      last = t;
      step(dt);
      raf = requestAnimationFrame(loop);
    };
    // while the first-visit intro plays over the page this can't be seen, so it waits; it starts as the
    // intro begins to land, and has built up its exposure by the time it fades in under the intro's lights
    const covered = () => document.documentElement.dataset.intro === "playing";
    const uncovered = () => play();
    window.addEventListener("gc:intro-done", uncovered);
    const play = () => {
      if (!raf && visible && !document.hidden && !covered()) {
        last = 0;
        raf = requestAnimationFrame(loop);
      }
    };
    const pause = () => {
      cancelAnimationFrame(raf);
      raf = 0;
    };
    const io = new IntersectionObserver(([e]) => {
      visible = e.isIntersecting;
      if (visible) play();
      else pause();
    });
    io.observe(box);
    const onVis = () => (document.hidden ? pause() : play());
    document.addEventListener("visibilitychange", onVis);
    play();
    return () => {
      pause();
      io.disconnect();
      ro.disconnect();
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("gc:intro-done", uncovered);
    };
  }, [geo, track, runners]);

  return (
    <div aria-hidden="true" className={`pointer-events-none ${className}`}>
      <div ref={boxRef} data-circuit={circuitId ?? undefined} className="camera-drift absolute inset-0 origin-[50%_55%]">
        <canvas ref={baseRef} className="absolute inset-0 h-full w-full" />
        <canvas ref={lightRef} className="absolute inset-0 h-full w-full" />
      </div>
    </div>
  );
}

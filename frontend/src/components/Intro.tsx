import { useEffect, useMemo, useRef, useState } from "react";

import { reducedMotion } from "../lib/motion";
import { useOverview, useRace } from "../lib/queries";
import { buildGeometry, type Geometry, pointAt } from "./race/geometry";
import { useTracks } from "./race/useTracks";

const SEEN = "gc-intro";
const NIGHT = "#050608"; // the intro is a night scene, whichever theme the page is in
// the galaxy, before any race in it has a winner: white-hot at the heart, timing purple out to the rim
const NEBULA = ["#f7f1ff", "#d9b9ff", "#b36bff", "#8a55ff"];
// until the model's field has loaded, the races land in these
const FALLBACK = ["#00d7b6", "#ff8000", "#ed1131", "#4781d7", "#f6f5ef"];
const HOT = "#ffffff"; // a race the instant the comet reaches it...
const WARM = "#e6d2ff"; // ...cooling to the colour of the team that won it

// the timeline, in seconds
const IGNITE = 0.35; // a single point of light
const GALAXY = 1.25; // ...bursts into a turning galaxy of simulated races
const DRAW = 1.35; // ...then a comet laps the circuit and the galaxy drains into it, race by race
const HOLD = 0.2; // ...the finished lap glows for a moment
const LAND = 0.95; // ...and flies into its place at the top of the homepage as the page comes up round it
const SETTLE = 0.6; // ...where the page's own long exposure takes over from it
const DIVE = 0.45; // (with nothing on the page to land on, the camera dives into the circuit instead)

const APPROACH = 0.15; // the share of DRAW the comet takes to get from the galaxy's heart to the start line
const LEAD = 0.2; // how far ahead of the comet, as a share of the lap, a race sets off to meet it
const DRIFT = 0.07; // laps a second the lights drift once they've landed: about the pace of the cars on the page
const STAGGER = 0.12; // the start of the lap flies to the page a moment before the end of it
const COMET_STEPS = 6; // the comet is drawn this many times a frame, along the way it came, so it streaks
const TILT = 0.86; // the camera's angle over the finished circuit, close to the long exposure's...
const TURN = -0.1; // ...and the circuit's turn on screen
const COS_TURN = Math.cos(TURN);
const SIN_TURN = Math.sin(TURN);

const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const out = (t: number) => 1 - Math.pow(1 - t, 3);
const clamp = (t: number) => Math.max(0, Math.min(1, t));

interface Particle {
  r: number; // galaxy radius
  theta: number; // galaxy angle
  z: number;
  delay: number; // 0..1, staggers the burst
  s: number; // where on the lap it lands, as a share of the lap
  lane: number; // sideways offset on the track
  pick: number; // 0..1: which team wins it, by the teams' shares of the wins
  hue: string; // its colour in the galaxy
  // fixed when the comet sets off: when this race leaves the galaxy and when the comet reaches its spot,
  // where it leaves from, and which way it's heading round the galaxy as it goes
  leave: number;
  land: number;
  x0: number;
  y0: number;
  z0: number;
  dx0: number;
  dy0: number;
}

interface Circuit {
  id: string;
  geo: Geometry;
  w: number;
  h: number;
  table: LapTable;
}

/** The lap measured out in even steps, so finding thousands of points on it a frame is a lookup. */
interface LapTable {
  x: Float32Array;
  y: Float32Array;
  cos: Float32Array; // the way the lap runs
  sin: Float32Array;
}
const STEPS = 2048;

function lapTable(geo: Geometry): LapTable {
  const t = { x: new Float32Array(STEPS), y: new Float32Array(STEPS), cos: new Float32Array(STEPS), sin: new Float32Array(STEPS) };
  for (let i = 0; i < STEPS; i++) {
    const p = pointAt(geo, (i / STEPS) * geo.length);
    t.x[i] = p.x;
    t.y[i] = p.y;
    t.cos[i] = Math.cos(p.angle);
    t.sin[i] = Math.sin(p.angle);
  }
  return t;
}

/** A point on the lap: turned to the camera, in the track's own units, and the way the lap runs there. */
interface Spot {
  x: number;
  y: number;
  tx: number;
  ty: number;
  dx: number;
  dy: number;
}

/**
 * The first time someone lands on the homepage in a visit, the site opens with what it actually does. A
 * point of light bursts into a turning galaxy of thousands of simulated races. A comet then laps the
 * real circuit, braking for its corners, and the galaxy drains into it like a whirlpool; each race
 * flashes white as it lands and cools to the colour of the team that won it, so the favourite's colour
 * fills most of the lap. "20,000 races" becomes "one forecast". Then the drawn circuit flies into the
 * long exposure at the top of the homepage, tilting into its camera, while the page comes up round it:
 * the intro doesn't cut to the page, it becomes it. About four seconds, and a click, a key or a scroll
 * skips it. Never with "reduce motion", never twice in a visit, and only on the homepage. While it
 * plays the page waits hidden and the long exposure stays dark (index.css), and headlines hold their
 * entrance until it lands (see Headline).
 */
export function Intro() {
  const [on, setOn] = useState(() => {
    if (typeof window === "undefined" || window.location.pathname !== "/" || reducedMotion()) return false;
    if (sessionStorage.getItem(SEEN)) return false;
    document.documentElement.dataset.intro = "playing"; // before any headline underneath sets itself up
    return true;
  });
  const [touch] = useState(() => typeof window !== "undefined" && window.matchMedia("(pointer: coarse)").matches);

  // the same circuit and field the top of the homepage shows
  const overview = useOverview();
  const event = overview.data?.next ?? overview.data?.last;
  const race = useRace(on ? event?.season : undefined, on ? event?.round : undefined);
  const tracks = useTracks();
  const track = on && event && tracks.data ? (tracks.data[event.circuit_id] ?? null) : null;
  const geo = useMemo(() => (track ? buildGeometry(track) : null), [track]);
  const table = useMemo(() => (geo ? lapTable(geo) : null), [geo]);
  const colours = useMemo(() => {
    // each team's share of the colour is its share of the wins in the simulations
    const byTeam = new Map<string, number>();
    for (const d of race.data?.drivers ?? []) byTeam.set(d.team.colour, (byTeam.get(d.team.colour) ?? 0) + d.p_win);
    const list = [...byTeam.entries()].filter(([, w]) => w > 0.004).sort((a, b) => b[1] - a[1]);
    return list.length ? list : null;
  }, [race.data]);

  const circuitRef = useRef<Circuit | null>(null);
  circuitRef.current = geo && table && track && event ? { id: event.circuit_id, geo, w: track.width, h: track.height, table } : null;
  const coloursRef = useRef(colours);
  coloursRef.current = colours;

  const root = useRef<HTMLDivElement>(null);
  const backdrop = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const first = useRef<HTMLParagraphElement>(null);
  const second = useRef<HTMLParagraphElement>(null);
  const hint = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    if (!on || !root.current || !backdrop.current || !canvas.current) return;
    sessionStorage.setItem(SEEN, "1");
    const html = document.documentElement;
    html.dataset.intro = "playing";
    const el = root.current;
    const bg = backdrop.current;
    const cv = canvas.current;
    // The light and its trails live on an offscreen scene; the visible canvas is rebuilt from it every
    // frame with a soft bloom on top, so the bloom never feeds back into the trails and washes out the night.
    // Everything stays transparent where there's no light, so the page can come up behind it.
    const ctx = cv.getContext("2d");
    const scene = document.createElement("canvas");
    const sctx = scene.getContext("2d");
    const glow = document.createElement("canvas"); // a quarter-size copy, blurred by scaling, for bloom
    const gctx = glow.getContext("2d");
    if (!ctx || !sctx || !gctx) return;

    let W = 0;
    let H = 0;
    let unit = 1;
    const size = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 1.25); // points of light don't need a retina screen's every pixel
      W = window.innerWidth;
      H = window.innerHeight;
      for (const c of [cv, scene]) {
        c.width = Math.round(W * dpr);
        c.height = Math.round(H * dpr);
      }
      sctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      glow.width = Math.max(1, Math.round(W / 4));
      glow.height = Math.max(1, Math.round(H / 4));
      unit = Math.min(W * 0.44, H * 0.6); // the circuit spans most of a phone, and two thirds of a laptop
    };
    size();
    window.addEventListener("resize", size);

    const N = W < 700 ? 1600 : 3200;
    const rand = mulberry(7);
    const ps: Particle[] = Array.from({ length: N }, (_, i) => {
      const arm = i % 3;
      const r = 0.05 + 0.82 * Math.pow(rand(), 0.7);
      const spread = (rand() - 0.5 + (rand() - 0.5)) * (0.3 / (r + 0.3));
      const band = Math.pow(clamp(r / 0.87 + (rand() - 0.5) * 0.2), 0.8);
      return {
        r,
        theta: arm * ((Math.PI * 2) / 3) + r * 3.4 + spread,
        z: (rand() - 0.5) * 0.12 * (1.25 - r),
        delay: rand(),
        s: (i + rand()) / N,
        lane: (rand() - 0.5) * 0.028,
        pick: rand(),
        hue: NEBULA[Math.min(NEBULA.length - 1, Math.floor(band * NEBULA.length))],
        leave: Infinity,
        land: Infinity,
        x0: 0,
        y0: 0,
        z0: 0,
        dx0: 0,
        dy0: 0,
      };
    });
    // drawn in order of colour, so the canvas changes colour a few dozen times a frame rather than thousands
    // (the light adds up, so the order they're drawn in doesn't change the picture)
    ps.sort((a, b) => NEBULA.indexOf(a.hue) - NEBULA.indexOf(b.hue) || a.pick - b.pick);

    let raf = 0;
    let t0 = 0;
    let last = 0;
    let ended = false;
    let released = false;
    let leaving = false;
    let m0 = Infinity; // when the comet sets off (once the circuit has loaded, or a second later without it)
    let landAt = Infinity;
    let lap: Circuit | null = null; // the circuit the comet laps, fixed as it sets off
    let clock = lapClock(null);
    let landing: Landing | null = null;
    let looked = 0;
    let zoom = 1;
    const spot: Spot = { x: 0, y: 0, tx: 0, ty: 0, dx: 0, dy: 0 };
    const v = { x: 0, y: 0, z: 0 };
    const scr = { x: 0, y: 0, p: 1 };
    const hero = { x: 0, y: 0 };

    // world -> screen: tilt the disc away from the camera, then perspective, the near side at the bottom
    let ct = 1;
    let st = 0;
    const aim = (tilt: number) => {
      ct = Math.cos(tilt);
      st = Math.sin(tilt);
    };
    const project = (x: number, y: number, z: number) => {
      const y2 = y * ct - z * st;
      const persp = 2.6 / (2.6 - (y * st + z * ct));
      scr.x = W / 2 + x * persp * unit * zoom;
      scr.y = H / 2 + y2 * persp * unit * zoom;
      scr.p = persp;
    };
    const spinAt = (t: number) => 0.9 * t + 0.25 * t * t; // the galaxy turns, quickening
    // a race still in the galaxy (0 if it hasn't been flung out yet)
    const inGalaxy = (p: Particle, t: number) => {
      const born = out(clamp((t - IGNITE - p.delay * 0.55) / 0.85));
      const rr = p.r * born * (1 - 0.25 * clamp((t - m0) / DRAW)); // the whirlpool tightens as it drains
      const a = p.theta + spinAt(t) * (1.7 - 0.7 * p.r); // the inner stars turn faster
      v.x = Math.cos(a) * rr;
      v.y = Math.sin(a) * rr;
      v.z = p.z * born;
      return born;
    };
    // the comet reaches this share of the lap at...
    const lapTime = (s: number) => m0 + DRAW * (APPROACH + (1 - APPROACH) * clock.time(s));
    const plan = () => {
      for (const p of ps) {
        p.land = lapTime(p.s);
        p.leave = p.s >= LEAD ? lapTime(p.s - LEAD) : m0 + DRAW * APPROACH * (p.s / LEAD);
        inGalaxy(p, p.leave);
        p.x0 = v.x;
        p.y0 = v.y;
        p.z0 = v.z;
        const len = Math.hypot(v.x, v.y) || 1;
        p.dx0 = -v.y / len;
        p.dy0 = v.x / len;
      }
    };

    let palette: typeof colours = null;
    let cum: [string, number][] = [];
    const teamOf = (p: Particle) => {
      if (coloursRef.current !== palette) {
        palette = coloursRef.current;
        cum = [];
        const total = (palette ?? []).reduce((a, [, w]) => a + w, 0);
        let acc = 0;
        for (const [c, w] of palette ?? []) cum.push([c, (acc += w / total)]);
      }
      if (!cum.length) return FALLBACK[Math.floor(p.pick * FALLBACK.length)];
      for (const [c, edge] of cum) if (p.pick <= edge) return c;
      return cum[cum.length - 1][0];
    };

    const finish = () => {
      if (ended) return;
      ended = true;
      cancelAnimationFrame(raf);
      delete html.dataset.intro;
      setOn(false);
    };
    // The page takes over: it fades up (index.css) and its headline comes in. The intro drops behind it at
    // the same instant, while the page is still invisible, so from here on the page's words sit over the
    // lights and its own shading falls on them, as it does on the long exposure they're landing on.
    const release = () => {
      if (released) return;
      released = true;
      html.dataset.intro = "landing";
      window.dispatchEvent(new Event("gc:intro-done"));
      el.style.zIndex = "-1";
      el.style.pointerEvents = "none";
      bg.style.transition = `opacity ${LAND * 1000}ms cubic-bezier(0.45, 0, 0.55, 1)`;
      bg.style.opacity = "0";
      for (const n of [first.current, second.current, hint.current]) {
        if (!n) continue;
        n.style.transition = "opacity 200ms ease-out";
        n.style.opacity = "0";
      }
    };
    const fadeOut = (ms: number, dive = false) => {
      if (leaving) return;
      leaving = true;
      release();
      delete html.dataset.intro; // the long exposure comes up underneath as this goes
      el.style.transition = `opacity ${ms}ms ease-in, transform ${ms}ms ease-in`;
      el.style.opacity = "0";
      if (dive) el.style.transform = "scale(1.06)";
      window.setTimeout(finish, ms);
    };
    const caption = (node: HTMLElement | null, show: boolean) => {
      if (!node || released) return;
      node.style.opacity = show ? "1" : "0";
      node.style.transform = show ? "none" : "translateY(0.6rem)";
    };

    const frame = (now: number) => {
      if (!t0) t0 = now;
      const t = (now - t0) / 1000;
      const dt = last ? Math.min(0.05, (now - last) / 1000) : 1 / 60;
      last = now;

      if (m0 === Infinity && t >= IGNITE + GALAXY && (circuitRef.current || t >= IGNITE + GALAXY + 1)) {
        m0 = t;
        lap = circuitRef.current;
        clock = lapClock(lap?.geo ?? null);
        landAt = m0 + DRAW + HOLD;
        plan();
      }
      if (t >= landAt && !leaving) {
        // land on the homepage's own long exposure if it's there; its camera drifts, slowly enough that
        // looking again a few times a second keeps the lights on it
        if (!landing || ++looked % 6 === 0) landing = (lap && findLanding(lap.id)) || landing;
        if (!released) {
          if (landing) release();
          else fadeOut(DIVE * 1000, true);
        }
        if (landing && t >= landAt + LAND) fadeOut(SETTLE * 1000);
      }
      if (!landing && t >= landAt) zoom = 1 + 1.6 * Math.pow(clamp((t - landAt) / DIVE), 2);

      caption(first.current, t > IGNITE + 0.25 && t < m0 + 0.1);
      caption(second.current, t > m0 + DRAW * 0.45);

      // the camera: the disc tilts away as it forms, then eases to the long exposure's angle over the lap
      aim(t < m0 ? 0.3 + 0.75 * out(clamp((t - IGNITE) / GALAXY)) : 1.05 + (TILT - 1.05) * ease(clamp((t - m0) / (DRAW + HOLD))));
      const drift = Math.max(0, t - m0) * DRIFT;

      // what's left of the last frame: motion trails (short ones while it flies to the page, so it stays crisp)
      sctx.globalCompositeOperation = "destination-out";
      sctx.globalAlpha = 1;
      sctx.fillStyle = `rgba(0,0,0,${1 - Math.pow(1 - (t >= landAt ? 0.45 : 0.22), dt * 60)})`;
      sctx.fillRect(0, 0, W, H);
      sctx.globalCompositeOperation = "lighter";

      if (t < IGNITE + 0.25) {
        // ignition: one point of light swelling
        const rad = 4 + unit * 0.13 * out(clamp(t / IGNITE));
        const grad = sctx.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, rad);
        grad.addColorStop(0, "rgba(255,255,255,0.95)");
        grad.addColorStop(0.25, "rgba(179,107,255,0.7)");
        grad.addColorStop(1, "rgba(179,107,255,0)");
        sctx.fillStyle = grad;
        sctx.fillRect(W / 2 - rad, H / 2 - rad, rad * 2, rad * 2);
      }

      let fill = "";
      let alpha = -1;
      for (const p of ps) {
        let colour = p.hue;
        let a = 0.6;
        let landed = 0; // how far it's flown to the page
        if (t < p.leave) {
          if (inGalaxy(p, t) <= 0) continue;
          project(v.x, v.y, v.z);
        } else if (t < p.land) {
          // in flight: off its orbit and into the comet's wake, joining the lap the way the comet's going
          const k = (t - p.leave) / (p.land - p.leave);
          const e = 0.35 * k + 0.65 * k * k; // it gathers pace as it's pulled in
          onLap(lap, p.s + drift, p.lane, spot);
          const reach = Math.hypot(spot.x - p.x0, spot.y - p.y0) * 0.45;
          const u = 1 - e;
          const b0 = u * u * u;
          const b1 = 3 * u * u * e;
          const b2 = 3 * u * e * e;
          const b3 = e * e * e;
          project(
            b0 * p.x0 + b1 * (p.x0 + p.dx0 * reach) + b2 * (spot.x - spot.dx * reach) + b3 * spot.x,
            b0 * p.y0 + b1 * (p.y0 + p.dy0 * reach) + b2 * (spot.y - spot.dy * reach) + b3 * spot.y,
            p.z0 * u,
          );
          if (k > 0.6) colour = WARM;
        } else {
          onLap(lap, p.s + drift, p.lane, spot);
          project(spot.x, spot.y, 0);
          const age = t - p.land;
          colour = age < 0.08 ? HOT : age < 0.26 ? WARM : teamOf(p);
          if (colour === HOT) a = 0.95;
          if (landing && t >= landAt) {
            landed = ease(clamp((t - landAt - p.s * STAGGER) / (LAND - STAGGER)));
            landing.at(spot.tx, spot.ty, hero);
            scr.x += (hero.x - scr.x) * landed;
            scr.y += (hero.y - scr.y) * landed;
            a *= 1 - landed + landed * landing.inside(hero.x, hero.y);
          }
        }
        if (a <= 0.01) continue;
        if (colour !== fill) {
          sctx.fillStyle = colour;
          fill = colour;
        }
        if (a !== alpha) {
          sctx.globalAlpha = a;
          alpha = a;
        }
        let d = (0.8 + 1.2 * scr.p) * Math.min(zoom, 1.6);
        d += (1.5 - d) * landed;
        sctx.fillRect(scr.x - d / 2, scr.y - d / 2, d, d);
      }

      // the comet: out of the galaxy's heart to the start line, then one lap at the circuit's own pace,
      // drawn at a few points between where it was last frame and where it is now, so it streaks
      const fNow = (t - m0) / DRAW;
      const fThen = (t - dt - m0) / DRAW;
      for (let i = 1; i <= COMET_STEPS && m0 < Infinity && fThen < 1.2; i++) {
        const f = fThen + ((fNow - fThen) * i) / COMET_STEPS;
        if (f < 0) continue;
        if (f < APPROACH) {
          onLap(lap, drift, 0, spot);
          const k = out(f / APPROACH);
          project(spot.x * k, spot.y * k, 0);
        } else {
          onLap(lap, clock.lap((f - APPROACH) / (1 - APPROACH)) + drift, 0, spot);
          project(spot.x, spot.y, 0);
        }
        const rad = Math.max(10, unit * 0.045) * scr.p;
        const grad = sctx.createRadialGradient(scr.x, scr.y, 0, scr.x, scr.y, rad);
        grad.addColorStop(0, "rgba(255,255,255,1)");
        grad.addColorStop(0.16, "rgba(236,222,255,0.7)");
        grad.addColorStop(1, "rgba(179,107,255,0)");
        sctx.globalAlpha = (f < 1 ? 1 : Math.max(0, 1 - (f - 1) / 0.2)) * (1.6 / COMET_STEPS);
        sctx.fillStyle = grad;
        sctx.fillRect(scr.x - rad, scr.y - rad, rad * 2, rad * 2);
      }
      sctx.globalAlpha = 1;

      // the visible frame: the scene, plus a blurred quarter-size copy of it added on top for bloom (which
      // fades as the lights land: the long exposure they land on has a glow of its own)
      ctx.globalCompositeOperation = "copy";
      ctx.drawImage(scene, 0, 0);
      const bloom = 0.5 * (1 - clamp((t - landAt) / 0.4));
      if (bloom > 0.01) {
        gctx.globalCompositeOperation = "copy";
        gctx.drawImage(scene, 0, 0, glow.width, glow.height);
        ctx.globalCompositeOperation = "lighter";
        ctx.globalAlpha = bloom;
        ctx.drawImage(glow, 0, 0, cv.width, cv.height);
        ctx.globalAlpha = 1;
      }
      if (!ended) raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);

    const skip = () => fadeOut(250);
    el.addEventListener("click", skip);
    window.addEventListener("keydown", skip, { once: true });
    window.addEventListener("wheel", skip, { once: true, passive: true });
    window.addEventListener("touchmove", skip, { once: true, passive: true });
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", size);
      el.removeEventListener("click", skip);
      window.removeEventListener("keydown", skip);
      window.removeEventListener("wheel", skip);
      window.removeEventListener("touchmove", skip);
      if (!ended) {
        delete html.dataset.intro;
        window.dispatchEvent(new Event("gc:intro-done"));
      }
    };
  }, [on]);

  if (!on) return null;
  return (
    <div ref={root} aria-hidden="true" className="fixed inset-0 z-[80] cursor-pointer">
      <div ref={backdrop} className="absolute inset-0" style={{ background: NIGHT }} />
      <canvas ref={canvas} className="absolute inset-0 h-full w-full" />
      <div className="pointer-events-none absolute inset-x-0 bottom-[14vh] grid place-items-center text-center">
        <p ref={first} className="intro-caption display col-start-1 row-start-1 text-4xl text-[#f1f0ea] sm:text-6xl">20,000 races</p>
        <p ref={second} className="intro-caption display col-start-1 row-start-1 text-4xl text-[#f1f0ea] sm:text-6xl">One forecast</p>
      </div>
      <p ref={hint} className="absolute inset-x-0 bottom-6 text-center text-sm text-white/40 transition-opacity duration-300">
        {touch ? "Tap to skip" : "Click to skip"}
      </p>
    </div>
  );
}

/** Where a race sits on the lap (with no circuit yet, on a ring), filling in `o`. */
function onLap(c: Circuit | null, s: number, lane: number, o: Spot) {
  let x: number;
  let y: number;
  let ca: number; // the way the lap runs there
  let sa: number;
  if (!c) {
    const t = s * Math.PI * 2;
    x = Math.cos(t) * (0.95 + lane);
    y = Math.sin(t) * (0.55 + lane);
    const a = Math.atan2(Math.cos(t) * 0.55, -Math.sin(t) * 0.95);
    ca = Math.cos(a);
    sa = Math.sin(a);
    o.tx = 0;
    o.ty = 0;
  } else {
    const { table } = c;
    const u = (s - Math.floor(s)) * STEPS;
    const i = Math.min(STEPS - 1, Math.floor(u));
    const j = (i + 1) % STEPS;
    const f = u - i;
    const half = c.w / 2;
    ca = table.cos[i];
    sa = table.sin[i];
    o.tx = table.x[i] + (table.x[j] - table.x[i]) * f - sa * lane * half;
    o.ty = table.y[i] + (table.y[j] - table.y[i]) * f + ca * lane * half;
    x = ((o.tx - half) / half) * 1.08;
    y = ((o.ty - c.h / 2) / half) * 1.08;
  }
  o.x = x * COS_TURN - y * SIN_TURN;
  o.y = x * SIN_TURN + y * COS_TURN;
  o.dx = ca * COS_TURN - sa * SIN_TURN;
  o.dy = sa * COS_TURN + ca * SIN_TURN;
}

/**
 * The comet drives its lap at the circuit's own speed profile, braking for the corners and flat out on
 * the straights: `lap` is how far round it is after a share of the lap's time, `time` the reverse.
 */
function lapClock(geo: Geometry | null) {
  if (!geo) return { lap: (f: number) => clamp(f), time: (s: number) => clamp(s) };
  const n = 360;
  const ds = geo.length / n;
  const T = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) T[i + 1] = T[i] + ds / (0.3 + 0.7 * pointAt(geo, (i + 0.5) * ds).speed);
  const total = T[n];
  return {
    lap(f: number) {
      const target = clamp(f) * total;
      let lo = 0;
      let hi = n;
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (T[mid] <= target) lo = mid;
        else hi = mid;
      }
      return (lo + (target - T[lo]) / (T[hi] - T[lo] || 1)) / n;
    },
    time(s: number) {
      const x = clamp(s) * n;
      const i = Math.min(n - 1, Math.floor(x));
      return (T[i] + (T[i + 1] - T[i]) * (x - i)) / total;
    },
  };
}

interface Landing {
  /** a point on the circuit, in the track's units, to where the page shows it on screen right now */
  at: (tx: number, ty: number, o: { x: number; y: number }) => void;
  /** 1 inside the top of the homepage, where the long exposure shows, 0 outside it (it's clipped there) */
  inside: (x: number, y: number) => number;
}

/**
 * The homepage's long exposure of this circuit, if it's on the page to land on: NightTrack says how it
 * fits the circuit into its canvas (data-fit), and the browser says where its CSS camera has it right now.
 */
function findLanding(circuitId: string): Landing | null {
  const opener = document.querySelector<HTMLElement>("[data-intro-land]");
  const box = opener?.querySelector<HTMLElement>(".camera-drift[data-fit]");
  const frame = box?.parentElement;
  if (!opener || !box || !frame || box.dataset.circuit !== circuitId) return null;
  const [w, h, scale, ox, oy] = (box.dataset.fit ?? "").split(" ").map(Number);
  const wl = box.offsetWidth;
  const hl = box.offsetHeight;
  if (!(w > 0 && h > 0 && scale > 0 && wl > 0 && hl > 0)) return null;
  const rect = frame.getBoundingClientRect();
  const area = opener.getBoundingClientRect();
  if (area.bottom <= 0 || area.top >= window.innerHeight) return null;
  const cs = getComputedStyle(box);
  // plain numbers, read once: the matrix and the rectangles are slow to ask thousands of times a frame
  const { m11, m12, m14, m21, m22, m24, m41, m42, m44 } = new DOMMatrix(cs.transform && cs.transform !== "none" ? cs.transform : undefined);
  const [gx, gy] = cs.transformOrigin.split(" ").map(parseFloat);
  const kx = wl / w; // the canvas draws in its own space and is shown at the box's size
  const ky = hl / h;
  const left = rect.left + gx;
  const top = rect.top + gy;
  const { left: l, right: r, top: t, bottom: b } = area;
  return {
    at(tx, ty, o) {
      const lx = (ox + tx * scale) * kx - gx;
      const ly = (oy + ty * scale) * ky - gy;
      const q = m14 * lx + m24 * ly + m44;
      o.x = left + (m11 * lx + m21 * ly + m41) / q;
      o.y = top + (m12 * lx + m22 * ly + m42) / q;
    },
    inside(x, y) {
      return x < l || x > r || y < t || y > b ? 0 : 1;
    },
  };
}

/** A small seeded random generator, so the galaxy is the same shape on every visit. */
function mulberry(seed: number) {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

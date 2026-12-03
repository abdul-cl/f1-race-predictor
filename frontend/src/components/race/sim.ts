// The mini race: 22 cars, a few laps, driven by each track's speed profile and the model's pecking order.
// Pure functions, no React, so the animation loop stays cheap: one step per frame.
import { type Geometry, pointAt } from "./geometry";

export interface Entrant {
  id: string;
  code: string;
  name: string;
  colour: string;
  pace: number; // 1 = the fastest car; slower cars a few percent less
  retireChance: number;
}

export interface Car extends Entrant {
  d: number; // distance travelled since lights out (negative on the grid)
  v: number; // current speed, 0..1 of top speed
  lane: number; // sideways offset from the racing line
  laneTarget: number;
  phase: number;
  freq: number;
  retireAt: number | null;
  out: boolean;
  finished: boolean;
  finishTime: number | null;
  lapStart: number;
  lastLap: number | null;
  bestLap: number | null;
}

export interface Race {
  cars: Car[];
  t: number;
  laps: number;
  started: boolean;
  done: boolean;
  fastest: { id: string; time: number } | null;
  finishOrder: string[];
  speedScale: number; // distance per second at speed 1
}

export const LAP_SECONDS = 13; // how long the leader's lap takes on screen
export const REAL_LAP_SECONDS = 92; // shown lap times and gaps are scaled to look like real ones
export const CAR_LENGTH = 15;
const LANE = 4.6;

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function createRace(g: Geometry, field: Entrant[], laps = 5, seed = Date.now()): Race {
  const rnd = mulberry32(seed);
  const cars: Car[] = field.map((e, slot) => ({
    ...e,
    d: -(10 + slot * 10.5), // a staggered two-wide grid behind the line
    v: 0,
    lane: slot % 2 === 0 ? -LANE : LANE,
    laneTarget: slot % 2 === 0 ? -LANE : LANE,
    phase: rnd() * Math.PI * 2,
    freq: 0.35 + rnd() * 0.5,
    retireAt: rnd() < e.retireChance ? (0.15 + rnd() * 0.8) * laps * g.length : null,
    out: false,
    finished: false,
    finishTime: null,
    lapStart: 0,
    lastLap: null,
    bestLap: null,
  }));
  return { cars, t: 0, laps, started: false, done: false, fastest: null, finishOrder: [], speedScale: g.lapUnits / LAP_SECONDS };
}

/** Advance the race by dt seconds. */
export function stepRace(g: Geometry, race: Race, dt: number): void {
  if (!race.started || race.done) return;
  race.t += dt;
  const total = race.laps * g.length;
  const running = race.cars.filter((c) => !c.out && !c.finished).sort((a, b) => b.d - a.d);

  for (let i = 0; i < running.length; i++) {
    const car = running[i];
    const here = pointAt(g, car.d);
    let target = here.speed * car.pace * (1 + 0.012 * Math.sin(car.phase + race.t * car.freq));

    // the car ahead on the road
    const ahead = i > 0 ? running[i - 1] : null;
    const gap = ahead ? ahead.d - car.d : Infinity;
    if (ahead && gap < CAR_LENGTH && Math.abs(ahead.lane - car.lane) < LANE * 1.2) {
      target = Math.min(target, ahead.v); // stuck behind: follow it
      if (car.pace > ahead.pace) car.laneTarget = ahead.lane > 0 ? -LANE : LANE; // pull out to pass
    } else if (gap > CAR_LENGTH * 2.2) {
      car.laneTarget = 0; // clear air: back on the racing line
    }

    // launch and braking limits keep speed changes smooth
    const before = car.d;
    car.v += Math.max(-2.4 * dt, Math.min(0.75 * dt, target - car.v));
    car.d += car.v * race.speedScale * dt;
    car.lane += (car.laneTarget - car.lane) * Math.min(1, dt * 3.5);

    // lap times (the first lap starts from the grid, so it doesn't count for fastest lap)
    const lapIndex = Math.floor(car.d / g.length);
    if (lapIndex >= 1 && before < lapIndex * g.length) {
      const lap = race.t - car.lapStart;
      car.lastLap = lap;
      car.lapStart = race.t;
      if (lapIndex > 1) {
        car.bestLap = car.bestLap == null ? lap : Math.min(car.bestLap, lap);
        if (!race.fastest || lap < race.fastest.time) race.fastest = { id: car.id, time: lap };
      }
    }

    if (car.retireAt != null && car.d >= car.retireAt) {
      car.out = true;
      car.laneTarget = LANE * 3.2;
    }
    if (car.d >= total && !car.finished) {
      car.finished = true;
      car.finishTime = race.t;
      race.finishOrder.push(car.id);
    }
  }

  // retired cars roll to a stop at the side of the track
  for (const car of race.cars) {
    if (!car.out) continue;
    car.v = Math.max(0, car.v - 1.2 * dt);
    car.d += car.v * race.speedScale * dt;
    car.lane += (car.laneTarget - car.lane) * Math.min(1, dt * 2);
  }

  if (race.finishOrder.length && race.cars.every((c) => c.finished || c.out)) race.done = true;
}

export interface Standing {
  id: string;
  code: string;
  colour: string;
  position: number;
  gap: string;
  out: boolean;
  fastest: boolean;
}

/** Running order, with gaps to the leader in (scaled) seconds. */
export function standings(g: Geometry, race: Race): Standing[] {
  const finished = race.finishOrder.map((id) => race.cars.find((c) => c.id === id)!);
  const running = race.cars.filter((c) => !c.finished && !c.out).sort((a, b) => b.d - a.d);
  const out = race.cars.filter((c) => c.out && !c.finished).sort((a, b) => b.d - a.d);
  const order = [...finished, ...running, ...out];
  const leader = order[0];
  const toReal = REAL_LAP_SECONDS / LAP_SECONDS;
  const avgSpeed = g.length / LAP_SECONDS;
  return order.map((c, i) => {
    let gap: string;
    if (c.out) gap = "Out";
    else if (i === 0) gap = c.finished ? "Winner" : "Leader";
    else if (c.finished && leader.finishTime != null && c.finishTime != null) gap = `+${((c.finishTime - leader.finishTime) * toReal).toFixed(3)}`;
    else {
      const behind = leader.d - c.d;
      gap = behind >= g.length ? `+${Math.floor(behind / g.length)} lap` : `+${((behind / avgSpeed) * toReal).toFixed(3)}`;
    }
    return { id: c.id, code: c.code, colour: c.colour, position: i + 1, gap, out: c.out, fastest: race.fastest?.id === c.id };
  });
}

/** Leader's current lap (1-based), capped at the race length. */
export function currentLap(g: Geometry, race: Race): number {
  const lead = Math.max(...race.cars.map((c) => c.d));
  return Math.min(race.laps, Math.max(1, Math.floor(lead / g.length) + 1));
}

export function formatLap(seconds: number): string {
  const real = seconds * (REAL_LAP_SECONDS / LAP_SECONDS);
  const m = Math.floor(real / 60);
  return `${m}:${(real - m * 60).toFixed(3).padStart(6, "0")}`;
}

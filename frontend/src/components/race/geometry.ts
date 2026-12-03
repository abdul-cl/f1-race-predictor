// Track geometry for the mini race: arc length, headings, and a speed profile.
// The speed profile is a small piece of real racing physics: in a corner of radius r a car can go
// at most sqrt(grip * r), and it can only brake and accelerate so hard, so it slows before
// corners and builds speed out of them. Tight circuits come out slow, fast ones flat out.

export interface Track {
  name: string;
  race_name: string;
  locality: string;
  country: string;
  season: number;
  width: number;
  height: number;
  points: [number, number][];
}

export interface Geometry {
  path: string;
  length: number;
  /** cumulative distance at each point (closed loop, S[0] = 0, S[n] = length) */
  S: Float64Array;
  xs: Float64Array;
  ys: Float64Array;
  /** target speed (0..1 of top speed) at each point */
  speed: Float64Array;
  /** seconds a lap takes at top-speed 1 (before scaling) */
  lapUnits: number;
}

const FULL_SPEED_RADIUS = 140; // corners wider than this are taken flat out
const BRAKE = 0.012; // how much speed (squared) can be shed per unit of distance
const ACCEL = 0.0045; // ...and gained

export function buildGeometry(track: Track): Geometry {
  const pts = track.points;
  const n = pts.length;
  const xs = new Float64Array(n);
  const ys = new Float64Array(n);
  pts.forEach(([x, y], i) => {
    xs[i] = x;
    ys[i] = y;
  });
  const S = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    S[i + 1] = S[i] + Math.hypot(xs[j] - xs[i], ys[j] - ys[i]);
  }
  const length = S[n];

  // curvature from the turn between neighbouring segments, smoothed around the loop
  const heading = (i: number) => {
    const a = ((i % n) + n) % n;
    const b = (a + 1) % n;
    return Math.atan2(ys[b] - ys[a], xs[b] - xs[a]);
  };
  const raw = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let d = heading(i) - heading(i - 1);
    d = Math.atan2(Math.sin(d), Math.cos(d));
    const ds = (S[i + 1] - S[Math.max(0, i - 1)]) / 2 || 1;
    raw[i] = Math.abs(d) / ds;
  }
  const curv = new Float64Array(n);
  const W = 4;
  for (let i = 0; i < n; i++) {
    let sum = 0;
    for (let k = -W; k <= W; k++) sum += raw[(i + k + n) % n];
    curv[i] = sum / (2 * W + 1);
  }

  // corner limit, then braking (backwards) and acceleration (forwards) limits, twice round the loop
  const v = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const r = curv[i] > 1e-6 ? 1 / curv[i] : Infinity;
    v[i] = Math.min(1, Math.sqrt(r / FULL_SPEED_RADIUS));
  }
  const seg = (i: number) => S[((i % n) + n) % n + 1] - S[((i % n) + n) % n];
  for (let pass = 0; pass < 2; pass++) {
    for (let k = 2 * n; k > 0; k--) {
      const i = k % n;
      const next = (i + 1) % n;
      v[i] = Math.min(v[i], Math.sqrt(v[next] * v[next] + 2 * BRAKE * seg(i)));
    }
    for (let k = 1; k <= 2 * n; k++) {
      const i = k % n;
      const prev = (i - 1 + n) % n;
      v[i] = Math.min(v[i], Math.sqrt(v[prev] * v[prev] + 2 * ACCEL * seg(prev)));
    }
  }

  let lapUnits = 0;
  for (let i = 0; i < n; i++) lapUnits += seg(i) / Math.max(0.05, v[i]);

  const path = `M${pts.map(([x, y]) => `${x},${y}`).join("L")}Z`;
  return { path, length, S, xs, ys, speed: v, lapUnits };
}

/** Point, heading (radians) and target speed at distance s (any value; wraps around the lap). */
export function pointAt(g: Geometry, s: number): { x: number; y: number; angle: number; speed: number } {
  const n = g.xs.length;
  const d = ((s % g.length) + g.length) % g.length;
  // binary search for the segment
  let lo = 0;
  let hi = n;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (g.S[mid] <= d) lo = mid;
    else hi = mid;
  }
  const i = lo;
  const j = (i + 1) % n;
  const t = (d - g.S[i]) / (g.S[i + 1] - g.S[i] || 1);
  const x = g.xs[i] + (g.xs[j] - g.xs[i]) * t;
  const y = g.ys[i] + (g.ys[j] - g.ys[i]) * t;
  // heading from a slightly wider window so cars don't twitch between points
  const a = (i - 1 + n) % n;
  const b = (i + 2) % n;
  const angle = Math.atan2(g.ys[b] - g.ys[a], g.xs[b] - g.xs[a]);
  const speed = g.speed[i] + (g.speed[j] - g.speed[i]) * t;
  return { x, y, angle, speed };
}

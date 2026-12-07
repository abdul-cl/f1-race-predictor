// Typed client for the Gridcast API. Matches backend/app/api.py.

const BASE = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, "") ?? "";

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, {
      ...init,
      headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
    });
  } catch {
    throw new ApiError(0, "Can't reach Gridcast right now. Check your connection and try again.");
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, (body as { detail?: string }).detail ?? `Request failed (${res.status})`);
  return body as T;
}

export const api = {
  get: <T>(path: string) => request<T>(path),
  post: <T>(path: string, data: unknown) => request<T>(path, { method: "POST", body: JSON.stringify(data) }),
};

// ------------------------------------------------------------------ types

export interface Team {
  id: string;
  name: string;
  colour: string;
  lineage?: string;
}

export interface DriverCard {
  driver_id: string;
  code: string;
  name: string;
  given_name: string;
  family_name: string;
  nationality: string | null;
  number: number | null;
  headshot: string | null;
  team: Team;
}

export interface Factor {
  factor: string;
  value: number;
}

export interface Sessions {
  fp1: string | null;
  fp2: string | null;
  fp3: string | null;
  sprint_quali: string | null;
  sprint: string | null;
  quali: string | null;
  race_start: string | null;
}

export interface EventMeta {
  season: number;
  round: number;
  race_name: string;
  circuit_id: string;
  circuit_name: string;
  locality: string;
  country: string;
  date: string;
  has_sprint: boolean;
  n_rounds: number;
  sessions: Sessions;
}

export interface RaceDriver extends DriverCard {
  p_win: number;
  p_podium: number;
  p_points: number;
  p_dnf: number;
  exp_pos: number;
  exp_points?: number;
  dist?: number[];
  grid: number | null;
  exp_grid?: number;
  factors?: Factor[];
  actual_pos?: number | null;
  actual_status?: string | null;
}

export type RaceMode = "pre_quali" | "post_quali" | "completed" | "custom";

export interface RacePrediction extends EventMeta {
  mode: RaceMode;
  drivers: RaceDriver[];
  model: { task: string; trained_through?: [number, number | null]; note?: string; out_of_sample?: boolean };
  samples?: number;
  chaos?: number;
  form_as_of?: { season: number; round: number };
}

export interface QualiDriver extends DriverCard {
  p_pole: number;
  p_front_row?: number;
  p_top3: number;
  p_q3: number;
  p_q2?: number;
  exp_pos: number;
  dist?: number[];
  fp_gap_pct?: number | null;
  fp_long_gap_pct?: number | null;
  actual_pos?: number | null;
}

export interface QualiPrediction extends EventMeta {
  mode: "pre_weekend" | "practice" | "completed";
  drivers: QualiDriver[];
  practice_sessions?: string[];
  model: { task: string; note?: string; out_of_sample?: boolean };
}

export interface ScheduleRace {
  round: number;
  race_name: string;
  circuit_id: string;
  circuit_name: string;
  locality: string;
  country: string;
  date: string;
  race_start: string;
  has_sprint: boolean;
  status: "completed" | "next" | "upcoming";
  winner: DriverCard | null;
  pole: { driver_id: string; code: string } | null;
  model_pick: { driver_id: string; code: string; p_win: number; correct: boolean } | null;
}

export interface Season {
  season: number;
  races: ScheduleRace[];
  model_record: { called: number; races: number } | null;
}

export interface SeasonsInfo {
  seasons: number[];
  scheduled: number[];
  current: number;
  simulator_seasons: number[];
}

export interface Clinch {
  winner: string;
  winner_name?: string;
  points: number;
  clinched_round: number;
  clinched_at?: string;
  races_to_spare: number;
  margin: number;
  runner_up: string;
  runner_up_name?: string;
  final: boolean;
}

export interface Metrics {
  winner_logloss: number;
  winner_hit: number;
  podium_overlap: number;
  spearman: number;
  brier: number;
  events: number;
}

export interface Overview {
  season: number;
  next: (EventMeta & { mode?: RaceMode; top?: Array<Pick<RaceDriver, "driver_id" | "code" | "name" | "family_name" | "team" | "p_win" | "p_podium" | "exp_pos" | "headshot" | "number">> }) | null;
  last: (EventMeta & { podium: DriverCard[]; model_call: { pick: string; p_win: number; correct: boolean; winner_p_win: number | null } | null }) | null;
  clinch: (Clinch & { champion: DriverCard; constructors: (Clinch & { winner_name?: string }) | null }) | null;
  model: { overall: Metrics; baselines: Record<string, Metrics>; live_model: { trained_through: [number, number]; events: number } } | null;
  data: { last_refresh?: string };
  /** between seasons: next season's first race, from its calendar or, until that's out, as announced */
  opener?: { season: number; race_name: string; circuit_id: string; date: string; race_start: string | null; announced: boolean } | null;
}

export interface StandingDriver extends DriverCard {
  points: number;
  wins: number;
  podiums: number;
}

export interface StandingTeam {
  id: string;
  name: string;
  colour: string;
  points: number;
}

export interface Progression {
  rounds: number[];
  progression: Array<{ round: number; drivers: Record<string, number>; constructors: Record<string, number>; wins: Record<string, number> }>;
}

export interface SimDriver extends DriverCard {
  p_title: number;
  exp_points: number;
  points_now: number;
  p_top3: number;
  exp_rank: number;
  pct: [number, number, number, number, number];
}

export interface SimTeam {
  id: string;
  name: string;
  colour: string;
  p_title: number;
  exp_points: number;
  points_now: number;
  pct: [number, number, number, number, number];
}

export interface Championship {
  season: number;
  standings: { drivers: StandingDriver[]; constructors: StandingTeam[]; progression: Progression };
  clinch: { drivers: Clinch | null; constructors: Clinch | null; rounds_total: number; rounds_done: number };
  live_odds: { drivers: SimDriver[]; constructors: SimTeam[]; from_round: number; n_sims: number } | null;
  rounds_total: number;
  rounds_done: number;
}

export interface SimOptions {
  season: number;
  n_rounds: number;
  last_completed_round: number;
  rounds: Array<{ round: number; race_name: string; circuit_id: string; date: string; completed: boolean; sprint: boolean }>;
  constructors: Array<{ id: string; name: string; colour: string }>;
  drivers: DriverCard[];
  points_systems: Array<{ id: string; label: string }>;
  clinch: { drivers: Clinch | null };
}

export interface SimRequest {
  season: number;
  from_round?: number | null;
  n_sims: number;
  points_system: string;
  include_sprints: boolean;
  chaos: number;
  team_adjust: Record<string, number>;
  driver_adjust: Record<string, number>;
}

export interface SimResult {
  season: number;
  from_round: number;
  n_rounds: number;
  last_completed_round: number;
  simulated_races: Array<{ round: number; circuit_id: string; race_name: string; sprint: boolean }>;
  n_sims: number;
  points_system: string;
  model: string;
  drivers: SimDriver[];
  constructors: SimTeam[];
  progression: {
    real: Record<string, Array<{ round: number; points: number }>>;
    simulated: Record<string, Array<{ round: number; p10: number; p50: number; p90: number }>>;
  };
  actual: { champion: string; champion_points: number; constructor: string; constructor_points: number; final: Record<string, number> } | null;
  elapsed_ms: number;
}

export interface GridLabOptions {
  season: number;
  next_round: number;
  next_circuit: string | null;
  drivers: DriverCard[];
  default_grid: string[];
  championship_order: string[];
  circuits: Array<{ circuit_id: string; name: string; race_name: string; locality: string; country: string; round: number }>;
  latest_quali: { season: number; round: number } | null;
}

export interface TaskReport {
  seasons: Record<string, Metrics>;
  overall: Metrics;
  baselines: Record<string, { seasons: Record<string, Metrics>; overall: Metrics }>;
  calibration: Array<{ lo: number; hi: number; predicted: number; observed: number; count: number }>;
  importance: Record<string, number>;
  features: string[];
  live_model: { trained_through: [number, number]; events: number; temperature: number; win_temperature: number; seeds: number; params: number };
}

export interface ModelReport {
  generated_at: string;
  tasks: Record<"quali" | "race" | "race_pre", TaskReport>;
  config: Record<string, unknown>;
  duration_s: number;
  data: { first_season: number; latest: { season: number; round: number }; events: Record<string, number> };
}

export interface DriverSeason extends DriverCard {
  points: number;
  starts: number;
  wins: number;
  podiums: number;
  poles: number;
  dnfs: number;
  avg_finish: number | null;
  avg_quali: number | null;
  best_finish: number | null;
  quali_h2h: [number, number];
  form: Array<{ round: number; pos: number | null; grid: number | null }>;
}

/** One circuit in a driver's record: average finish wherever they've finished at least twice. */
export interface CircuitForm {
  circuit_id: string;
  name: string;
  avg: number;
  finishes: number;
  best: number;
}

/** One driver's season, for their own page. */
export interface DriverDetail {
  season: number;
  driver: DriverSeason;
  position: number;
  rounds: Array<{
    round: number;
    race_name: string | null;
    grid: number | null;
    pos: number | null;
    status: string;
    points: number;
    model: { p_win: number; p_podium: number; exp_pos: number } | null;
  }>;
  teammate: (DriverCard & { rounds: number; races: [number, number]; quali: [number, number]; points: [number, number] }) | null;
  circuits: { best: CircuitForm[]; worst: CircuitForm[]; since: number };
  seasons: number[];
}

/** The season replayed: the model's title odds after every round, and the turning points. */
export interface SeasonStory {
  season: number;
  n_rounds: number;
  rounds_done: number;
  finished: boolean;
  n_sims: number;
  champion: string;
  decided: boolean;
  contenders: DriverCard[];
  steps: Array<{ after: number; race_name: string | null; odds: Record<string, number>; leader: string | null; points: Record<string, number> }>;
  beats: Array<{ after: number; kind: "start" | "lead" | "swing" | "wobble" | "settled" | "now"; text: string }>;
  upsets: Array<{ round: number; race_name: string | null; winner: string; winner_name: string; p_win: number; favourite_name: string; favourite_p_win: number }>;
}

export interface DriversResponse {
  season: number;
  drivers: DriverSeason[];
  power_ranking: Array<{ driver_id: string; rating: number; p_win: number; exp_pos: number }> | null;
}

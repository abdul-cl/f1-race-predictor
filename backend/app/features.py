"""Leak-free feature engineering.

`History` walks through every race weekend in date order. Features for a
weekend are read from it *before* that weekend's results are added, so a
prediction can never see the future. (Version 1 sorted races alphabetically,
which put Abu Dhabi first and leaked a whole season of results into training.)

The same `History` produces features for hypothetical weekends: the next race,
a custom grid in the Grid Lab, or every remaining race in a simulated season.
"""

from __future__ import annotations

import copy
import math
from dataclasses import dataclass, field

import numpy as np
import pandas as pd

from . import config
from .lineage import lineage_of

# ---------------------------------------------------------------- features

COMMON_FEATURES = [
    "d_race_form", "d_quali_form", "d_points_form", "d_dnf_rate", "d_gain", "d_tm_q", "d_tm_r",
    "d_win_rate", "d_podium_rate", "d_exp", "d_rookie", "d_track", "d_track_n", "d_season_share",
    "t_race_form", "t_quali_best", "t_quali_mean", "t_points_form", "t_dnf_rate", "t_track",
    "t_track_n", "t_new_team", "t_season_share",
    "c_grid_corr", "c_dnf_rate", "c_visits",
    "ctx_progress", "ctx_new_regs", "ctx_season_done", "ctx_field",
]
# Lap-time pace, from qualifying times, race finishing gaps and fastest laps. Positions say who
# was ahead; these say by how much (a car 0.1s clear and one 0.8s clear both finish first).
# In the walk-forward backtest they made qualifying and pre-qualifying race odds better, but not
# race odds once the grid is known: this weekend's qualifying gap already says it, and older
# pace only made the model overconfident. So the race task leaves them out.
PACE_FEATURES = [
    "d_qpace", "d_qpace_rel", "d_rpace",
    "t_qpace", "t_qpace_rel", "t_qpace_trend", "t_rpace", "t_rpace_rel", "t_flpace_rel",
]
FP_FEATURES = ["fp_best", "fp_long", "fp_rank", "fp_mask", "fp_long_mask"]
SPRINT_FEATURES = ["sprint_norm", "sprint_mask"]
GRID_FEATURES = ["grid_norm", "grid_log", "pitlane", "q_norm", "q_mask", "q_gap", "q_gap_mask", "grid_minus_q"]
# Upgrades each team declared to the FIA for this weekend (2024 onwards), known before the cars run:
# parts meant to add speed, all parts, speed parts over the previous two races, speed parts against
# the field's average, and whether there's a document at all. Not used by the models yet: in the
# 2025-26 walk-forward backtest they didn't reliably help (lap times already show what an upgrade
# did, one session later). Add them to TASK_FEATURES to try again once there are more seasons.
UPGRADE_FEATURES = ["upg_perf", "upg_parts", "upg_recent", "upg_perf_rel", "upg_mask"]

# Upgrades, seen on track: how quick each car was at its latest race alone (not an average, so a
# step forward shows straight away) and how far that is from its recent average; on the weekend
# itself, how much quicker or slower than usual each driver is in practice; and practice read the way
# each team's practice usually reads (teams run different fuel and engine modes, so some always look
# slower on Friday than they are on Saturday). Qualifying only: in the walk-forward backtest they
# took qualifying log-loss from 1.532 to 1.499, and didn't help either race model.
DEV_FEATURES = ["t_qpace_last_rel", "t_qpace_step", "d_qpace_last_rel"]
DEV_WEEKEND_FEATURES = ["fp_vs_form", "fp_vs_form_mask"]
PRACTICE_ADJ_FEATURES = ["fp_adj_rel", "fp_adj_mask"]
COMMON_BLOCK = COMMON_FEATURES + PACE_FEATURES + DEV_FEATURES  # what History.common_features builds
TAIL_FEATURES = DEV_WEEKEND_FEATURES + PRACTICE_ADJ_FEATURES  # built from the weekend and the history together

TASK_FEATURES = {
    "quali": COMMON_FEATURES + PACE_FEATURES + DEV_FEATURES + FP_FEATURES + SPRINT_FEATURES
    + DEV_WEEKEND_FEATURES + PRACTICE_ADJ_FEATURES,
    "race": COMMON_FEATURES + FP_FEATURES + SPRINT_FEATURES + GRID_FEATURES,
    # before qualifying: practice (and a sprint, when it runs before qualifying) is already known
    "race_pre": COMMON_FEATURES + PACE_FEATURES + FP_FEATURES + SPRINT_FEATURES,
}

# Human-readable groups, used to explain predictions.
FEATURE_GROUPS = {
    "Starting grid": ["grid_norm", "grid_log", "pitlane", "grid_minus_q"],
    "Qualifying pace": ["q_norm", "q_mask", "q_gap", "q_gap_mask"],
    "Practice pace": FP_FEATURES + DEV_WEEKEND_FEATURES + PRACTICE_ADJ_FEATURES,
    "Sprint result": SPRINT_FEATURES,
    "Car upgrades": UPGRADE_FEATURES,
    "Driver form": ["d_race_form", "d_quali_form", "d_points_form", "d_gain", "d_win_rate",
                    "d_podium_rate", "d_season_share", "d_qpace", "d_qpace_rel", "d_rpace", "d_qpace_last_rel"],
    "Beating the teammate": ["d_tm_q", "d_tm_r"],
    "Experience": ["d_exp", "d_rookie"],
    "Car performance": ["t_race_form", "t_quali_best", "t_quali_mean", "t_points_form",
                        "t_season_share", "t_new_team", "t_qpace", "t_qpace_rel", "t_qpace_trend",
                        "t_rpace", "t_rpace_rel", "t_flpace_rel", "t_qpace_last_rel", "t_qpace_step"],
    "Track record": ["d_track", "d_track_n", "t_track", "t_track_n"],
    "Reliability": ["d_dnf_rate", "t_dnf_rate"],
    "Circuit & season": ["c_grid_corr", "c_dnf_rate", "c_visits", "ctx_progress", "ctx_new_regs",
                         "ctx_season_done", "ctx_field"],
}

# ------------------------------------------------------------ parameters

PRIOR_POS = 0.55        # new driver: a bit below midfield
PRIOR_TEAM_POS = 0.62   # new team: towards the back
PRIOR_POINTS = 0.10
PRIOR_DNF = 0.12
PRIOR_WIN = 0.02
PRIOR_PODIUM = 0.08
TRACK_K = 1.5           # pseudo-visits pulling a track record towards current form
CIRCUIT_K = 3.0
PRIOR_PACE = 1.1        # lap-time pace is measured in "median gaps": 0 = fastest car, 1 = a median car
PRIOR_TEAM_PACE = 1.2
PACE_CAP = 3.0          # anything slower than 3 median gaps is a problem, not pace
# How much of last season's lap-time pace survives a rules reset (None: the same as other form).
# New rules mean new cars, so it starts again from nothing: in the backtest that gave better
# pre-qualifying odds in all four reset seasons (2014, 2017, 2022, 2026).
PACE_CARRYOVER_NEW_REGS: float | None = 0.0


def _alpha(halflife: float) -> float:
    return 0.5 ** (1.0 / halflife)


A_DRV = _alpha(6)
A_DRV_SLOW = _alpha(15)
A_TM = _alpha(8)
A_TEAM = _alpha(5)
A_TEAM_SLOW = _alpha(12)
A_TEAM_FAST = _alpha(2)  # last couple of weekends: is the car getting quicker (upgrades) or slower?


class Ewm:
    """Exponentially weighted mean with a prior worth one observation."""

    __slots__ = ("num", "den")

    def __init__(self) -> None:
        self.num = 0.0
        self.den = 0.0

    def add(self, x: float, alpha: float) -> None:
        self.num = alpha * self.num + x
        self.den = alpha * self.den + 1.0

    def value(self, prior: float, k: float = 1.0) -> float:
        return (self.num + prior * k) / (self.den + k)

    def decay(self, f: float) -> None:
        self.num *= f
        self.den *= f


@dataclass
class DriverState:
    race: Ewm = field(default_factory=Ewm)
    quali: Ewm = field(default_factory=Ewm)
    points: Ewm = field(default_factory=Ewm)
    dnf: Ewm = field(default_factory=Ewm)
    gain: Ewm = field(default_factory=Ewm)
    tm_q: Ewm = field(default_factory=Ewm)
    tm_r: Ewm = field(default_factory=Ewm)
    win: Ewm = field(default_factory=Ewm)
    podium: Ewm = field(default_factory=Ewm)
    qpace: Ewm = field(default_factory=Ewm)
    rpace: Ewm = field(default_factory=Ewm)
    qpace_last: float | None = None  # one-lap pace at their latest race
    starts: int = 0
    tracks: dict = field(default_factory=dict)


@dataclass
class TeamState:
    race: Ewm = field(default_factory=Ewm)
    quali_best: Ewm = field(default_factory=Ewm)
    quali_mean: Ewm = field(default_factory=Ewm)
    points: Ewm = field(default_factory=Ewm)
    dnf: Ewm = field(default_factory=Ewm)
    qpace: Ewm = field(default_factory=Ewm)
    qpace_fast: Ewm = field(default_factory=Ewm)
    qpace_last: float | None = None
    fp_offset: Ewm = field(default_factory=Ewm)  # qualifying pace minus practice pace (best car)
    rpace: Ewm = field(default_factory=Ewm)
    flpace: Ewm = field(default_factory=Ewm)
    races: int = 0
    tracks: dict = field(default_factory=dict)


@dataclass
class EventResult:
    """Everything that happened at one weekend, in the shape History.update wants."""

    season: int
    round: int
    circuit_id: str
    # starters: driver_id, constructor_id, grid (0 = pit lane), position_order, classified, points,
    # laps, time_ms (race time, lead-lap finishers only), fl_ms (fastest lap)
    race: list[dict]
    quali: list[dict]          # driver_id, constructor_id, position, best_ms (fastest lap of Q1-Q3)
    sprint: list[dict]         # driver_id, constructor_id, points
    practice: dict = field(default_factory=dict)  # driver_id -> best practice lap before qualifying, median gaps


def _trend(fast: Ewm, slow: Ewm) -> float:
    """Recent pace minus longer-run pace (negative = the car is getting quicker), without priors
    (a prior would pull the short average harder and fake a trend). Shrunk while data is thin."""
    if fast.den < 1e-9 or slow.den < 1e-9:
        return 0.0
    return (fast.num / fast.den - slow.num / slow.den) * fast.den / (fast.den + 1.0)


def relative_gaps(times: dict[str, float], min_cars: int = 6) -> dict[str, float]:
    """Each car's gap to the fastest, measured in the field's median gap (0 = fastest, 1 = a typical car).

    Dividing by the spread of the field makes a wet session (everyone seconds apart) and a dry
    one, or a tight era and a spread-out one, comparable."""
    times = {d: t for d, t in times.items() if t and t > 0 and math.isfinite(t)}
    if len(times) < min_cars:
        return {}
    best = min(times.values())
    gaps = {d: t / best - 1.0 for d, t in times.items()}
    med = float(np.median(list(gaps.values())))
    if med <= 1e-6:
        return {}
    return {d: min(g / med, PACE_CAP) for d, g in gaps.items()}


def race_pace_times(starters: list[dict]) -> dict[str, float]:
    """Race time over the full distance for each classified car (lapped cars extrapolated)."""
    winner = next((r for r in starters if r["classified"] and r["position_order"] == 1), None)
    if not winner or not winner.get("time_ms") or not winner.get("laps"):
        return {}
    wt, wl = float(winner["time_ms"]), int(winner["laps"])
    out = {}
    for r in starters:
        laps, t = r.get("laps") or 0, r.get("time_ms")
        if not r["classified"] or laps <= 0:
            continue
        if laps >= wl and t and t >= wt:
            out[r["driver_id"]] = float(t)
        elif laps < wl:  # a lapped car took about the winner's time for (laps + half a lap)
            out[r["driver_id"]] = wt * wl / (laps + 0.5)
    return out


def _spearman(a: np.ndarray, b: np.ndarray) -> float | None:
    if len(a) < 4:
        return None
    ra = pd.Series(a).rank().to_numpy()
    rb = pd.Series(b).rank().to_numpy()
    if ra.std() == 0 or rb.std() == 0:
        return None
    return float(np.corrcoef(ra, rb)[0, 1])


class History:
    def __init__(self) -> None:
        self.drivers: dict[str, DriverState] = {}
        self.teams: dict[str, TeamState] = {}
        self.circuit_corr: dict[str, list[float]] = {}
        self.circuit_dnf: dict[str, list[float]] = {}
        self.glob_corr = [0.0, 0.0]   # sum, count
        self.glob_dnf = [0.0, 0.0]
        self.season: int | None = None
        self.season_points: dict[str, float] = {}
        self.team_season_points: dict[str, float] = {}
        self.last_event: tuple[int, int] | None = None

    # -------------------------------------------------------------- seasons
    def start_season(self, season: int) -> None:
        """New season: last year's form counts for less (much less after a rules reset)."""
        if self.season == season:
            return
        new_regs = season in config.NEW_REGULATION_SEASONS
        team_f = 0.15 if new_regs else 0.35
        drv_f = 0.5 if new_regs else 0.7
        # a new set of rules means new cars: last year's lap times can say little about them
        pace_team_f, pace_drv_f = team_f, drv_f
        if new_regs and PACE_CARRYOVER_NEW_REGS is not None:
            pace_team_f = pace_drv_f = PACE_CARRYOVER_NEW_REGS
        for t in self.teams.values():
            for e in (t.race, t.quali_best, t.quali_mean, t.points):
                e.decay(team_f)
            for e in (t.qpace, t.qpace_fast, t.rpace, t.flpace):
                e.decay(pace_team_f)
            if pace_team_f == 0.0:
                t.qpace_last = None
            t.dnf.decay(0.6)
        for d in self.drivers.values():
            for e in (d.race, d.quali, d.points, d.gain, d.win, d.podium):
                e.decay(drv_f)
            for e in (d.qpace, d.rpace):
                e.decay(pace_drv_f)
            if pace_drv_f == 0.0:
                d.qpace_last = None
            d.dnf.decay(0.6)
        self.season = season
        self.season_points = {}
        self.team_season_points = {}

    def for_season(self, season: int) -> "History":
        """A copy positioned at `season` (applies the new-season decay without touching self)."""
        if self.season == season:
            return self
        h = copy.deepcopy(self)
        h.start_season(season)
        return h

    # ------------------------------------------------------------ features
    def common_features(self, season: int, rnd: int, n_rounds: int, circuit_id: str,
                        entrants: list[tuple[str, str]]) -> np.ndarray:
        """COMMON_FEATURES then PACE_FEATURES, one row per entrant (task_features picks what a task uses)."""
        n = len(entrants)
        max_pts = max(self.season_points.values(), default=0.0)
        max_team_pts = max(self.team_season_points.values(), default=0.0)
        corr_hist = self.circuit_corr.get(circuit_id, [])
        dnf_hist = self.circuit_dnf.get(circuit_id, [])
        g_corr = self.glob_corr[0] / self.glob_corr[1] if self.glob_corr[1] else 0.6
        g_dnf = self.glob_dnf[0] / self.glob_dnf[1] if self.glob_dnf[1] else 0.12
        c_corr = (sum(corr_hist) + g_corr * CIRCUIT_K) / (len(corr_hist) + CIRCUIT_K)
        c_dnf = (sum(dnf_hist) + g_dnf * CIRCUIT_K) / (len(dnf_hist) + CIRCUIT_K)
        ctx = [
            (rnd - 1) / max(n_rounds - 1, 1),
            1.0 if season in config.NEW_REGULATION_SEASONS else 0.0,
            min(rnd - 1, 10) / 10.0,
            n / 24.0,
        ]
        rows = []
        pace = []
        for driver_id, constructor_id in entrants:
            d = self.drivers.get(driver_id) or DriverState()
            t = self.teams.get(lineage_of(constructor_id)) or TeamState()
            t_q = t.qpace.value(PRIOR_TEAM_PACE)
            d_q = d.qpace.value(PRIOR_PACE)
            pace.append((d_q, d.rpace.value(PRIOR_PACE), t_q, _trend(t.qpace_fast, t.qpace),
                         t.rpace.value(PRIOR_TEAM_PACE), t.flpace.value(PRIOR_TEAM_PACE),
                         t.qpace_last if t.qpace_last is not None else t_q,
                         d.qpace_last if d.qpace_last is not None else d_q))
        # "rel" = gap to the quickest in this field, which is what decides who wins
        best_dq = min((p[0] for p in pace), default=0.0)
        best_tq = min((p[2] for p in pace), default=0.0)
        best_tr = min((p[4] for p in pace), default=0.0)
        best_tf = min((p[5] for p in pace), default=0.0)
        best_tl = min((p[6] for p in pace), default=0.0)
        best_dl = min((p[7] for p in pace), default=0.0)
        for (driver_id, constructor_id), (dq, dr, tq, trend, tr, tf, tl, dl) in zip(entrants, pace):
            d = self.drivers.get(driver_id) or DriverState()
            lin = lineage_of(constructor_id)
            t = self.teams.get(lin) or TeamState()
            race_form = d.race.value(PRIOR_POS)
            team_form = t.race.value(PRIOR_TEAM_POS)
            d_tr = d.tracks.get(circuit_id, [])
            t_tr = t.tracks.get(circuit_id, [])
            rows.append([
                race_form,
                d.quali.value(PRIOR_POS),
                d.points.value(PRIOR_POINTS),
                d.dnf.value(PRIOR_DNF, k=3.0),
                d.gain.value(0.0),
                d.tm_q.value(0.0),
                d.tm_r.value(0.0),
                d.win.value(PRIOR_WIN),
                d.podium.value(PRIOR_PODIUM),
                math.log1p(d.starts) / math.log1p(350),
                1.0 if d.starts < 10 else 0.0,
                (sum(d_tr) + race_form * TRACK_K) / (len(d_tr) + TRACK_K),
                min(len(d_tr), 5) / 5.0,
                self.season_points.get(driver_id, 0.0) / max_pts if max_pts > 0 else 0.0,
                team_form,
                t.quali_best.value(PRIOR_TEAM_POS),
                t.quali_mean.value(PRIOR_TEAM_POS),
                t.points.value(PRIOR_POINTS),
                t.dnf.value(PRIOR_DNF, k=3.0),
                (sum(t_tr) + team_form * TRACK_K) / (len(t_tr) + TRACK_K),
                min(len(t_tr), 4) / 4.0,
                1.0 if t.races < 5 else 0.0,
                self.team_season_points.get(lin, 0.0) / max_team_pts if max_team_pts > 0 else 0.0,
                c_corr,
                c_dnf,
                min(len(corr_hist), 15) / 15.0,
                *ctx,
                # lap-time pace (PACE_FEATURES)
                dq, dq - best_dq, dr,
                tq, tq - best_tq, trend, tr, tr - best_tr, tf - best_tf,
                # on-track upgrades (DEV_FEATURES): latest race vs the field, and the step from the average
                tl - best_tl, tl - tq, dl - best_dl,
            ])
        return np.asarray(rows, dtype=np.float32)

    # -------------------------------------------------------------- update
    def update(self, ev: EventResult) -> None:
        self.start_season(ev.season)

        # qualifying
        q = [r for r in ev.quali if r.get("position")]
        nq = len(q)
        if nq > 1:
            qn = {r["driver_id"]: (r["position"] - 1) / (nq - 1) for r in q}
            by_team: dict[str, list[str]] = {}
            for r in q:
                by_team.setdefault(lineage_of(r["constructor_id"]), []).append(r["driver_id"])
            for r in q:
                d = self.drivers.setdefault(r["driver_id"], DriverState())
                d.quali.add(qn[r["driver_id"]], A_DRV)
                mates = [m for m in by_team[lineage_of(r["constructor_id"])] if m != r["driver_id"]]
                if mates:
                    d.tm_q.add(qn[r["driver_id"]] - float(np.mean([qn[m] for m in mates])), A_TM)
            for lin, members in by_team.items():
                t = self.teams.setdefault(lin, TeamState())
                vals = [qn[m] for m in members]
                t.quali_best.add(min(vals), A_TEAM)
                t.quali_mean.add(float(np.mean(vals)), A_TEAM)

        # one-lap pace: each car's best qualifying lap, in median gaps to pole
        q_pace = relative_gaps({r["driver_id"]: r.get("best_ms") for r in ev.quali})
        if q_pace:
            team_best: dict[str, float] = {}
            for r in ev.quali:
                v = q_pace.get(r["driver_id"])
                if v is None:
                    continue
                d = self.drivers.setdefault(r["driver_id"], DriverState())
                d.qpace.add(v, A_DRV)
                d.qpace_last = v
                lin = lineage_of(r["constructor_id"])
                team_best[lin] = min(v, team_best.get(lin, math.inf))
            by_lin: dict[str, list[tuple[str, float]]] = {}
            for r in ev.quali:
                if r["driver_id"] in q_pace:
                    by_lin.setdefault(lineage_of(r["constructor_id"]), []).append((r["driver_id"], q_pace[r["driver_id"]]))
            if ev.practice:  # how this team's practice usually reads against its qualifying
                for lin, cars in by_lin.items():
                    fp = [ev.practice[d] for d, _ in cars if d in ev.practice]
                    if fp:
                        self.teams[lin].fp_offset.add(team_best[lin] - min(fp), A_TEAM_SLOW)
            for lin, v in team_best.items():
                t = self.teams.setdefault(lin, TeamState())
                t.qpace.add(v, A_TEAM)
                t.qpace_fast.add(v, A_TEAM_FAST)
                t.qpace_last = v

        # race
        starters = ev.race
        n = len(starters)
        if n > 1:
            norm = {}
            for r in starters:
                if r["classified"]:
                    norm[r["driver_id"]] = (r["position_order"] - 1) / (n - 1)
            by_team: dict[str, list[dict]] = {}
            for r in starters:
                by_team.setdefault(lineage_of(r["constructor_id"]), []).append(r)
            for r in starters:
                did = r["driver_id"]
                d = self.drivers.setdefault(did, DriverState())
                dnf = 0.0 if r["classified"] else 1.0
                d.dnf.add(dnf, A_DRV_SLOW)
                d.points.add(r["points"] / 25.0, A_DRV)
                d.starts += 1
                if did in norm:
                    d.race.add(norm[did], A_DRV)
                    grid = r["grid"] if r["grid"] and r["grid"] > 0 else n
                    d.gain.add((grid - r["position_order"]) / n, A_DRV)
                    d.win.add(1.0 if r["position_order"] == 1 else 0.0, A_TM)
                    d.podium.add(1.0 if r["position_order"] <= 3 else 0.0, A_TM)
                    hist = d.tracks.setdefault(ev.circuit_id, [])
                    hist.append(norm[did])
                    del hist[:-5]
                    mates = [m["driver_id"] for m in by_team[lineage_of(r["constructor_id"])]
                             if m["driver_id"] != did and m["driver_id"] in norm]
                    if mates:
                        d.tm_r.add(norm[did] - float(np.mean([norm[m] for m in mates])), A_TM)
                else:
                    d.win.add(0.0, A_TM)
                    d.podium.add(0.0, A_TM)
            for lin, cars in by_team.items():
                t = self.teams.setdefault(lin, TeamState())
                t.races += 1
                t.points.add(sum(c["points"] for c in cars) / 43.0, A_TEAM)
                t.dnf.add(float(np.mean([0.0 if c["classified"] else 1.0 for c in cars])), A_TEAM_SLOW)
                fin = [norm[c["driver_id"]] for c in cars if c["driver_id"] in norm]
                if fin:
                    t.race.add(float(np.mean(fin)), A_TEAM)
                    hist = t.tracks.setdefault(ev.circuit_id, [])
                    hist.append(float(np.mean(fin)))
                    del hist[:-4]

            # race pace: time over the race distance, and each car's fastest lap
            r_pace = relative_gaps(race_pace_times(starters))
            fl_pace = relative_gaps({r["driver_id"]: r.get("fl_ms") for r in starters if r["classified"]})
            for lin, cars in by_team.items():
                t = self.teams.setdefault(lin, TeamState())
                rp = [r_pace[c["driver_id"]] for c in cars if c["driver_id"] in r_pace]
                if rp:
                    t.rpace.add(min(rp), A_TEAM)
                fp = [fl_pace[c["driver_id"]] for c in cars if c["driver_id"] in fl_pace]
                if fp:
                    t.flpace.add(min(fp), A_TEAM)
            for did, v in r_pace.items():
                self.drivers.setdefault(did, DriverState()).rpace.add(v, A_DRV)

            # circuit character: how much the grid decides the result, how often cars retire
            cl = [r for r in starters if r["classified"] and r["grid"] and r["grid"] > 0]
            corr = _spearman(np.array([r["grid"] for r in cl], float), np.array([r["position_order"] for r in cl], float))
            if corr is not None:
                self.circuit_corr.setdefault(ev.circuit_id, []).append(corr)
                del self.circuit_corr[ev.circuit_id][:-8]
                self.glob_corr[0] += corr
                self.glob_corr[1] += 1
            dnf_frac = sum(0 if r["classified"] else 1 for r in starters) / n
            self.circuit_dnf.setdefault(ev.circuit_id, []).append(dnf_frac)
            del self.circuit_dnf[ev.circuit_id][:-8]
            self.glob_dnf[0] += dnf_frac
            self.glob_dnf[1] += 1

        # championship points (race + sprint)
        for r in list(starters) + list(ev.sprint):
            self.season_points[r["driver_id"]] = self.season_points.get(r["driver_id"], 0.0) + r["points"]
            lin = lineage_of(r["constructor_id"])
            self.team_season_points[lin] = self.team_season_points.get(lin, 0.0) + r["points"]
        self.last_event = (ev.season, ev.round)


# ------------------------------------------------------------ weekend data

DNS_STATUSES = ("did not start", "withdrew", "did not qualify", "did not prequalify", "excluded")


def is_starter(row) -> bool:
    status = str(row["status"]).lower()
    if row["position_text"] in ("W", "F", "E"):
        return False
    return not any(s in status for s in DNS_STATUSES)


def event_result(store, season: int, rnd: int, circuit_id: str) -> EventResult:
    res = store.results[(store.results["season"] == season) & (store.results["round"] == rnd)]
    starters = []
    for r in res.sort_values("position_order").itertuples():
        row = r._asdict()
        if not is_starter(row):
            continue
        starters.append({
            "driver_id": r.driver_id, "constructor_id": r.constructor_id,
            "grid": int(r.grid) if pd.notna(r.grid) else 0,
            "position_order": 0, "classified": bool(r.classified), "points": float(r.points),
            "laps": int(r.laps) if pd.notna(r.laps) else 0,
            "time_ms": float(r.time_ms) if pd.notna(r.time_ms) else None,
            "fl_ms": float(r.fastest_lap_ms) if pd.notna(r.fastest_lap_ms) else None,
        })
    for i, s in enumerate(starters):  # re-number after removing non-starters
        s["position_order"] = i + 1
    q = store.qualifying[(store.qualifying["season"] == season) & (store.qualifying["round"] == rnd)]
    quali = []
    for r in q.itertuples():
        times = [t for t in (r.q1_ms, r.q2_ms, r.q3_ms) if pd.notna(t)]
        quali.append({"driver_id": r.driver_id, "constructor_id": r.constructor_id,
                      "position": int(r.position) if pd.notna(r.position) else None,
                      "best_ms": float(min(times)) if times else None})
    sp = store.sprints[(store.sprints["season"] == season) & (store.sprints["round"] == rnd)] \
        if not store.sprints.empty else pd.DataFrame()
    sprint = [{"driver_id": r.driver_id, "constructor_id": r.constructor_id, "points": float(r.points)}
              for r in sp.itertuples()]
    # practice before qualifying is only needed when a task reads practice through the team's offset
    wants_practice = any(PRACTICE_ADJ_FEATURES[0] in names for names in TASK_FEATURES.values())
    practice = practice_before_quali(store).get((season, rnd), {}) if wants_practice else {}
    return EventResult(season, rnd, circuit_id, starters, quali, sprint, practice)


def practice_before_quali(store) -> dict:
    """(season, round) -> driver -> best practice lap before qualifying, in median gaps (cached per data version)."""
    cached = getattr(store, "_practice_cache", None)
    if cached and cached[0] == store.version:
        return cached[1]
    out: dict = {}
    fp = store.fp_pace
    if not fp.empty:
        fp = fp[fp["driver_id"].notna() & fp["best_s"].notna()]
        quali_start = {(int(r.season), int(r.round)): _ts(r.quali) for r in store.races.itertuples()}
        for (season, rnd, _), sess in fp.groupby(["season", "round", "session"]):
            q = quali_start.get((int(season), int(rnd)))
            start = _ts(sess["session_start"].iloc[0])
            if q is not None and start is not None and start >= q:
                continue  # ran after qualifying
            best = out.setdefault((int(season), int(rnd)), {})
            for d, v in relative_gaps(dict(zip(sess["driver_id"], sess["best_s"]))).items():
                best[d] = min(v, best.get(d, v))
    store._practice_cache = (store.version, out)
    return out


@dataclass
class Weekend:
    """What is known about a weekend before the target session starts."""

    grid: dict = field(default_factory=dict)          # driver_id -> grid slot (0 = pit lane)
    quali_pos: dict = field(default_factory=dict)     # driver_id -> qualifying position
    quali_gap: dict = field(default_factory=dict)     # driver_id -> gap to pole, %
    sprint_pos: dict = field(default_factory=dict)    # driver_id -> sprint finishing order
    fp: dict = field(default_factory=dict)            # driver_id -> (best gap %, long-run gap % | None)
    # team lineage -> (speed parts, all parts, speed parts at the previous two races); None = no document
    upgrades: dict | None = None
    fp_rel: dict = field(default_factory=dict)        # driver_id -> best practice lap, in median gaps


def _ts(value):
    if value is None or (isinstance(value, float) and math.isnan(value)) or value == "":
        return None
    return pd.Timestamp(str(value).replace("Z", "+00:00"))


def weekend_info(store, season: int, rnd: int, target: str, include_grid: bool = True) -> Weekend:
    """Weekend facts available before `target` ('quali' or 'race')."""
    wk = Weekend()
    race_row = store.race(season, rnd) or {}
    quali_start = _ts(race_row.get("quali"))

    if target == "race":
        q = store.qualifying[(store.qualifying["season"] == season) & (store.qualifying["round"] == rnd)]
        best = {}
        for r in q.itertuples():
            if pd.notna(r.position):
                wk.quali_pos[r.driver_id] = int(r.position)
            times = [t for t in (r.q1_ms, r.q2_ms, r.q3_ms) if pd.notna(t)]
            if times:
                best[r.driver_id] = min(times)
        if best:
            pole = min(best.values())
            wk.quali_gap = {d: (t / pole - 1) * 100 for d, t in best.items()}
        if include_grid:
            res = store.results[(store.results["season"] == season) & (store.results["round"] == rnd)]
            wk.grid = {r.driver_id: int(r.grid) if pd.notna(r.grid) else 0 for r in res.itertuples()}
            if not wk.grid:
                wk.grid = dict(wk.quali_pos)  # before the race: the qualifying order is the best guess

    sprint_start = _ts(race_row.get("sprint"))
    sprint_ok = sprint_start is not None and (target == "race" or (quali_start is not None and sprint_start < quali_start))
    if sprint_ok and not store.sprints.empty:
        sp = store.sprints[(store.sprints["season"] == season) & (store.sprints["round"] == rnd)]
        wk.sprint_pos = {r.driver_id: int(r.position_order) for r in sp.itertuples()}

    if not store.fp_pace.empty:
        fp = store.fp_pace[(store.fp_pace["season"] == season) & (store.fp_pace["round"] == rnd)
                           & store.fp_pace["driver_id"].notna() & store.fp_pace["best_s"].notna()]
        if target == "quali" and quali_start is not None and not fp.empty:
            starts = fp["session_start"].map(_ts)
            fp = fp[starts.map(lambda s: s is not None and s < quali_start)]
        wk.fp = fp_gaps(fp)
        for _, sess in fp.groupby("session"):
            for d, v in relative_gaps(dict(zip(sess["driver_id"], sess["best_s"]))).items():
                wk.fp_rel[d] = min(v, wk.fp_rel.get(d, v))
    wk.upgrades = team_upgrades(store, season, rnd)
    return wk


def team_upgrades(store, season: int, rnd: int) -> dict | None:
    """What each team declared to the FIA for this weekend (published before the cars run)."""
    up = getattr(store, "upgrades", None)
    if up is None or up.empty:
        return None
    this = up[(up["season"] == season) & (up["round"] == rnd)]
    if this.empty:
        return None
    before = up[(up["season"] == season) & (up["round"] < rnd) & (up["round"] >= rnd - 2)]
    recent = before.groupby("lineage")["performance"].sum().to_dict()
    return {r.lineage: (int(r.performance), int(r.parts), int(recent.get(r.lineage, 0))) for r in this.itertuples()}


def upgrade_features(entrants: list[tuple[str, str]], wk: Weekend) -> np.ndarray:
    n = len(entrants)
    if not wk.upgrades:
        return np.zeros((n, len(UPGRADE_FEATURES)), np.float32)
    vals = [wk.upgrades.get(lineage_of(c), (0, 0, 0)) for _, c in entrants]
    mean_perf = float(np.mean([v[0] for v in vals]))
    return np.asarray([[math.log1p(p) / math.log1p(8), math.log1p(a) / math.log1p(12), math.log1p(r) / math.log1p(12),
                        (p - mean_perf) / 5.0, 1.0] for p, a, r in vals], np.float32)


def fp_gaps(fp: pd.DataFrame) -> dict:
    """Per driver: best-lap and long-run gaps (in %) to the fastest car, best session counts."""
    out: dict[str, list] = {}
    for _, sess in fp.groupby("session"):
        top = sess["best_s"].min()
        long_top = sess["long_run_s"].min() if sess["long_run_s"].notna().any() else None
        for r in sess.itertuples():
            g = (r.best_s / top - 1) * 100
            lg = (r.long_run_s / long_top - 1) * 100 if long_top and pd.notna(r.long_run_s) else None
            cur = out.setdefault(r.driver_id, [g, lg])
            cur[0] = min(cur[0], g)
            if lg is not None:
                cur[1] = lg if cur[1] is None else min(cur[1], lg)
    return {k: (v[0], v[1]) for k, v in out.items()}


def weekend_features(entrants: list[tuple[str, str]], wk: Weekend, task: str) -> np.ndarray:
    n = len(entrants)
    ids = [e[0] for e in entrants]
    cols = []
    # practice
    fp_vals = [wk.fp.get(d) for d in ids]
    have = [v for v in fp_vals if v is not None]
    order = sorted(have, key=lambda v: v[0])
    for v in fp_vals:
        if v is None:
            cols.append([0.0, 0.0, 0.5, 0.0, 0.0])
        else:
            rank = order.index(v) / max(len(order) - 1, 1)
            long = v[1]
            cols.append([min(max(v[0], 0), 5) / 5, (min(max(long, 0), 5) / 5) if long is not None else 0.0,
                         rank, 1.0, 1.0 if long is not None else 0.0])
    fp = np.asarray(cols, dtype=np.float32).reshape(n, len(FP_FEATURES))
    # sprint
    ns = max(len(wk.sprint_pos), 2)
    sp = np.asarray([[(wk.sprint_pos[d] - 1) / (ns - 1), 1.0] if d in wk.sprint_pos else [0.5, 0.0] for d in ids],
                    dtype=np.float32).reshape(n, 2)
    # upgrade columns go last, for the tasks that list them
    upg = upgrade_features(entrants, wk)[:, : len(UPGRADE_FEATURES) if UPGRADE_FEATURES[0] in TASK_FEATURES[task] else 0]

    if task in ("quali", "race_pre"):
        return np.concatenate([fp, sp, upg], axis=1)
    # grid + qualifying
    rows = []
    nq = max(len(wk.quali_pos), 2)
    for d in ids:
        g = wk.grid.get(d, wk.quali_pos.get(d, n))
        pit = 1.0 if g == 0 else 0.0
        g_eff = n if g == 0 or g > n else g
        qp = wk.quali_pos.get(d)
        gap = wk.quali_gap.get(d)
        rows.append([
            (g_eff - 1) / max(n - 1, 1),
            math.log(g_eff) / math.log(max(n, 2)),
            pit,
            (qp - 1) / (nq - 1) if qp else (g_eff - 1) / max(n - 1, 1),
            1.0 if qp else 0.0,
            min(max(gap, 0.0), 5.0) / 5.0 if gap is not None else 0.0,
            1.0 if gap is not None else 0.0,
            (g_eff - qp) / n if qp else 0.0,
        ])
    grid = np.asarray(rows, dtype=np.float32).reshape(n, len(GRID_FEATURES))
    return np.concatenate([fp, sp, grid, upg], axis=1)


def task_features(history: History, season: int, rnd: int, n_rounds: int, circuit_id: str,
                  entrants: list[tuple[str, str]], task: str, wk: Weekend | None = None) -> np.ndarray:
    """`wk`: what's known about the weekend so far. For "race_pre" that's whatever ran before
    qualifying (weekend_info(..., "quali")); without it, practice and sprint read as missing."""
    names = TASK_FEATURES[task]
    full = history.common_features(season, rnd, n_rounds, circuit_id, entrants)  # every COMMON_BLOCK column
    wk = wk or Weekend()
    parts = [full[:, [COMMON_BLOCK.index(f) for f in names if f in COMMON_BLOCK]], weekend_features(entrants, wk, task)]
    tail = [f for f in names if f in TAIL_FEATURES]  # weekend columns that need the history too
    if tail:
        n = len(entrants)
        cols: dict[str, np.ndarray] = {}
        if any(f in tail for f in DEV_WEEKEND_FEATURES):  # practice against the driver's usual one-lap pace
            form = full[:, COMMON_BLOCK.index("d_qpace")]
            have = np.array([d in wk.fp_rel for d, _ in entrants])
            cols["fp_vs_form"] = np.array([wk.fp_rel.get(d, 0.0) - form[i] if have[i] else 0.0
                                           for i, (d, _) in enumerate(entrants)], np.float32)
            cols["fp_vs_form_mask"] = have.astype(np.float32)
        if any(f in tail for f in PRACTICE_ADJ_FEATURES):  # practice, read the way the team's practice reads
            adj = {}
            for d, c in entrants:
                if d in wk.fp_rel:
                    t = history.teams.get(lineage_of(c))
                    adj[d] = wk.fp_rel[d] + (t.fp_offset.value(0.0, k=2.0) if t else 0.0)
            best = min(adj.values(), default=0.0)
            cols["fp_adj_rel"] = np.array([adj[d] - best if d in adj else 0.0 for d, _ in entrants], np.float32)
            cols["fp_adj_mask"] = np.array([1.0 if d in adj else 0.0 for d, _ in entrants], np.float32)
        parts.append(np.stack([cols[f] for f in tail], axis=1).reshape(n, len(tail)))
    return np.concatenate(parts, axis=1)


# ------------------------------------------------------------ training set

@dataclass
class Sample:
    season: int
    round: int
    circuit_id: str
    driver_ids: list[str]
    constructor_ids: list[str]
    X: np.ndarray            # (n, F)
    rank: np.ndarray         # (n,) 0-based finishing order, -1 = not ranked (DNF)
    dnf: np.ndarray          # (n,) 1 = did not finish (races only)


def build_samples(store) -> dict[str, list[Sample]]:
    """Walk through all weekends in order; one Sample per weekend and task."""
    out: dict[str, list[Sample]] = {"quali": [], "race": [], "race_pre": []}
    hist = History()
    races = store.races.sort_values(["season", "round"])
    n_rounds = races.groupby("season")["round"].max().to_dict()
    for race in races.itertuples():
        season, rnd = int(race.season), int(race.round)
        if not store.has_results(season, rnd):
            continue
        hist.start_season(season)
        ev = event_result(store, season, rnd, race.circuit_id)
        nr = int(n_rounds[season])

        wk_pre = weekend_info(store, season, rnd, "quali")  # everything known before qualifying
        if ev.quali and len(ev.quali) > 1:
            q_sorted = sorted([q for q in ev.quali if q["position"]], key=lambda q: q["position"])
            entrants = [(q["driver_id"], q["constructor_id"]) for q in q_sorted]
            X = task_features(hist, season, rnd, nr, race.circuit_id, entrants, "quali", wk_pre)
            out["quali"].append(Sample(season, rnd, race.circuit_id, [e[0] for e in entrants],
                                       [e[1] for e in entrants], X, np.arange(len(entrants)),
                                       np.zeros(len(entrants), np.float32)))

        if len(ev.race) > 1:
            entrants = [(r["driver_id"], r["constructor_id"]) for r in ev.race]
            rank = np.array([r["position_order"] - 1 if r["classified"] else -1 for r in ev.race])
            dnf = np.array([0.0 if r["classified"] else 1.0 for r in ev.race], np.float32)
            wk = weekend_info(store, season, rnd, "race")
            ids = [e[0] for e in entrants]
            cons = [e[1] for e in entrants]
            X = task_features(hist, season, rnd, nr, race.circuit_id, entrants, "race", wk)
            out["race"].append(Sample(season, rnd, race.circuit_id, ids, cons, X, rank, dnf))
            Xp = task_features(hist, season, rnd, nr, race.circuit_id, entrants, "race_pre", wk_pre)
            out["race_pre"].append(Sample(season, rnd, race.circuit_id, ids, cons, Xp, rank, dnf))

        hist.update(ev)
    return out


def history_until(store, season: int, rnd: int) -> History:
    """State after every weekend strictly before (season, rnd), positioned at `season`."""
    hist = History()
    for race in store.races.sort_values(["season", "round"]).itertuples():
        s, r = int(race.season), int(race.round)
        if (s, r) >= (season, rnd):
            break
        if not store.has_results(s, r):
            continue
        hist.start_season(s)
        hist.update(event_result(store, s, r, race.circuit_id))
    hist.start_season(season)
    return hist

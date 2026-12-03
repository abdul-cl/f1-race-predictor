"""Points systems, standings and 'is the title already decided?' maths."""

from __future__ import annotations

import pandas as pd

from .lineage import lineage_of

POINTS_SYSTEMS = {
    "current": {"label": "2010-today (25-18-15...)", "race": [25, 18, 15, 12, 10, 8, 6, 4, 2, 1]},
    "2003": {"label": "2003-2009 (10-8-6-5-4-3-2-1)", "race": [10, 8, 6, 5, 4, 3, 2, 1]},
    "1991": {"label": "1991-2002 (10-6-4-3-2-1)", "race": [10, 6, 4, 3, 2, 1]},
    "winner_takes_all": {"label": "Only wins count", "race": [1]},
    "top15": {"label": "Points to P15 (25 down to 1)", "race": [25, 20, 16, 13, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1]},
}


def race_points(season: int, system: str = "actual") -> list[int]:
    if system in ("actual", "current"):
        return POINTS_SYSTEMS["current"]["race"]
    return POINTS_SYSTEMS[system]["race"]


def sprint_points(season: int, system: str = "actual") -> list[int]:
    if system not in ("actual", "current"):
        return []  # alternative systems ignore sprints
    if season < 2021:
        return []
    if season == 2021:
        return [3, 2, 1]
    return [8, 7, 6, 5, 4, 3, 2, 1]


def fastest_lap_point(season: int, system: str = "actual") -> bool:
    return system in ("actual", "current") and 2019 <= season <= 2024


def points_multiplier(season: int, rnd: int, n_rounds: int, system: str = "actual") -> float:
    # 2014's finale in Abu Dhabi paid double points.
    return 2.0 if system == "actual" and season == 2014 and rnd == n_rounds else 1.0


def standings_progression(store, season: int) -> dict:
    """Cumulative driver and constructor points after each round (race + sprint points)."""
    res = store.results[store.results["season"] == season]
    spr = store.sprints[store.sprints["season"] == season] if not store.sprints.empty else pd.DataFrame()
    rounds = sorted(res["round"].unique())
    frames = [res[["round", "driver_id", "constructor_id", "points", "position_order", "classified"]]]
    if not spr.empty:
        s = spr[["round", "driver_id", "constructor_id", "points"]].copy()
        s["position_order"] = 99
        s["classified"] = False
        frames.append(s)
    allp = pd.concat(frames, ignore_index=True)
    drivers = sorted(allp["driver_id"].unique())
    teams = sorted(allp["constructor_id"].unique())
    d_tot = {d: 0.0 for d in drivers}
    c_tot = {c: 0.0 for c in teams}
    d_wins = {d: 0 for d in drivers}
    rows = []
    for rnd in rounds:
        sub = allp[allp["round"] == rnd]
        for r in sub.itertuples():
            d_tot[r.driver_id] += r.points
            c_tot[r.constructor_id] += r.points
        race_rows = res[res["round"] == rnd]
        for r in race_rows.itertuples():
            if r.classified and r.position_order == 1:
                d_wins[r.driver_id] += 1
        rows.append({"round": int(rnd), "drivers": dict(d_tot), "constructors": dict(c_tot), "wins": dict(d_wins)})
    return {"rounds": [int(r) for r in rounds], "progression": rows}


def max_points_per_weekend(season: int, has_sprint: bool, constructors: bool = False) -> float:
    rp = race_points(season)
    best = rp[0] + (1 if fastest_lap_point(season) else 0)
    if constructors:
        best = rp[0] + rp[1] + (1 if fastest_lap_point(season) else 0)
    if has_sprint:
        sp = sprint_points(season)
        if sp:
            best += sp[0] + (sp[1] if constructors and len(sp) > 1 else 0)
    return best


def clinch_status(store, season: int) -> dict:
    """Has anyone mathematically won the drivers' / constructors' title? From which round?"""
    races = store.season_races(season)
    if races.empty or not store.has_any_results(season):
        return {"drivers": None, "constructors": None}
    prog = standings_progression(store, season)
    n_rounds = int(races["round"].max())
    out = {}
    for kind in ("drivers", "constructors"):
        decided = None
        for snap in prog["progression"]:
            rnd = snap["round"]
            remaining = races[races["round"] > rnd]
            left = sum(max_points_per_weekend(season, bool(r.has_sprint), kind == "constructors")
                       for r in remaining.itertuples())
            if season == 2014 and n_rounds > rnd:  # the double-points finale is worth one more race
                left += max_points_per_weekend(season, False, kind == "constructors")
            table = sorted(snap[kind].items(), key=lambda kv: -kv[1])
            if len(table) < 2:
                continue
            leader, lead_pts = table[0]
            second, second_pts = table[1]
            if lead_pts > second_pts + left:
                decided = {
                    "winner": leader, "points": lead_pts, "clinched_round": rnd,
                    "races_to_spare": int(len(remaining)), "margin": lead_pts - second_pts,
                    "runner_up": second, "final": len(remaining) == 0,
                }
                break
        out[kind] = decided
    out["rounds_total"] = n_rounds
    out["rounds_done"] = int(prog["rounds"][-1]) if prog["rounds"] else 0
    return out


def team_lineage_points(points_by_constructor: dict[str, float]) -> dict[str, float]:
    out: dict[str, float] = {}
    for cid, p in points_by_constructor.items():
        out[lineage_of(cid)] = out.get(lineage_of(cid), 0.0) + p
    return out

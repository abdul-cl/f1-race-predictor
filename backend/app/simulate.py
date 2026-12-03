"""Season simulator: replay the rest of a championship thousands of times.

Pick a season and a round to start from. Results before that round are real.
Every remaining race is drawn from the race model, using only what was known
at the starting round, so a 2021 simulation from round 10 knows nothing about
Abu Dhabi. For past seasons the model itself was trained only on earlier
seasons, so there is no peeking anywhere.

Team and driver form drift randomly from race to race (a random walk), so the
further away a race is, the less certain it gets, like a real title fight.
"""

from __future__ import annotations

import time

import numpy as np
import pandas as pd

from . import config
from .features import task_features
from .lineage import lineage_of
from .points import POINTS_SYSTEMS, fastest_lap_point, points_multiplier, race_points, sprint_points

# Random-walk pace drift per race (score units). Calibrated by replaying every season 2014-2025
# from rounds 1, 25%, 50% and 75% in: 0.2-0.3 gave the real champions the highest probability
# (mean -log P = 0.517, against 0.595 with 0.1).
TEAM_DRIFT = 0.25
DRIVER_DRIFT = 0.125
# Win scores spread about twice as wide as rank scores, so a pace change counts double there:
# +1 moves a car roughly two or three places up the pecking order.
WIN_ADJ_SCALE = 2.0


def _actual_points(store, season: int, until_round: int, system: str):
    """Points scored in rounds < until_round, re-scored with `system` if it isn't the real one."""
    res = store.results[(store.results["season"] == season) & (store.results["round"] < until_round)]
    spr = store.sprints[(store.sprints["season"] == season) & (store.sprints["round"] < until_round)] \
        if not store.sprints.empty else pd.DataFrame()
    drv: dict[str, float] = {}
    con: dict[str, float] = {}
    wins: dict[str, int] = {}
    table = race_points(season, system)
    for r in res.itertuples():
        if system == "actual":
            p = float(r.points)
        else:
            p = float(table[r.position_order - 1]) if r.classified and r.position_order <= len(table) else 0.0
        drv[r.driver_id] = drv.get(r.driver_id, 0.0) + p
        con[r.constructor_id] = con.get(r.constructor_id, 0.0) + p
        if r.classified and r.position_order == 1:
            wins[r.driver_id] = wins.get(r.driver_id, 0) + 1
    if system == "actual":
        for r in spr.itertuples():
            drv[r.driver_id] = drv.get(r.driver_id, 0.0) + float(r.points)
            con[r.constructor_id] = con.get(r.constructor_id, 0.0) + float(r.points)
    return drv, con, wins


def simulate_season(predictor, season: int, from_round: int | None = None, n_sims: int = 10000,
                    points_system: str = "actual", include_sprints: bool = True,
                    team_adjust: dict[str, float] | None = None, driver_adjust: dict[str, float] | None = None,
                    chaos: float = 1.0, seed: int = 7) -> dict:
    t0 = time.time()
    store = predictor.store
    races = store.season_races(season)
    if races.empty:
        raise ValueError(f"No schedule for {season}")
    if points_system != "actual" and points_system not in POINTS_SYSTEMS:
        raise ValueError(f"Unknown points system {points_system}")
    n_rounds = int(races["round"].max())
    done_rounds = sorted(store.results[store.results["season"] == season]["round"].unique().tolist())
    last_done = max(done_rounds) if done_rounds else 0
    if from_round is None:
        from_round = last_done + 1
    from_round = int(min(max(from_round, 1), last_done + 1, n_rounds))
    n_sims = int(min(max(n_sims, 500), config.SIM_MAX))
    team_adjust = team_adjust or {}
    driver_adjust = driver_adjust or {}
    chaos = float(min(max(chaos, 0.5), 3.0))

    ens, model_note = predictor.season_model("race_pre", season)
    hist = predictor.history(season, from_round)
    remaining = races[races["round"] >= from_round]

    # who races each remaining weekend
    events = []
    for r in remaining.itertuples():
        entrants = predictor.lineup(season, int(r.round)) if store.has_results(season, int(r.round)) \
            else predictor.lineup(season, from_round)
        events.append((int(r.round), r.circuit_id, bool(r.has_sprint), r.race_name, entrants))

    drivers = []
    for ev in events:
        for d, _ in ev[4]:
            if d not in drivers:
                drivers.append(d)
    base_drv, base_con, base_wins = _actual_points(store, season, from_round, points_system)
    for d in base_drv:
        if d not in drivers:
            drivers.append(d)
    d_index = {d: i for i, d in enumerate(drivers)}
    constructors = sorted({c for ev in events for _, c in ev[4]} | set(base_con))
    c_index = {c: i for i, c in enumerate(constructors)}
    lineages = sorted({lineage_of(c) for c in constructors})
    l_index = {l: i for i, l in enumerate(lineages)}

    # model scores for every remaining race (form frozen at the starting round)
    n_max = max(len(ev[4]) for ev in events) if events else 0
    X = np.zeros((len(events), n_max, len(ens.features)), np.float32)
    ids = []
    for k, (rnd, circuit, _, _, entrants) in enumerate(events):
        X[k, : len(entrants)] = task_features(hist, season, rnd, n_rounds, circuit, entrants, "race_pre")
        ids.append([e[0] for e in entrants])
    if events:
        pred = ens.predict(X, ids)
        scores, win_scores, dnf_p = pred.score, pred.win, pred.dnf
    else:
        scores = win_scores = dnf_p = np.zeros((0, 0))

    rng = np.random.default_rng(seed)
    pts = np.zeros((n_sims, len(drivers)))
    cpts = np.zeros((n_sims, len(constructors)))
    wins = np.zeros((n_sims, len(drivers)))
    for d, p in base_drv.items():
        pts[:, d_index[d]] = p
    for c, p in base_con.items():
        cpts[:, c_index[c]] = p
    for d, w in base_wins.items():
        wins[:, d_index[d]] = w

    team_walk = np.zeros((n_sims, len(lineages)))
    drv_walk = np.zeros((n_sims, len(drivers)))
    race_table = np.array(race_points(season, points_system), float)
    sp_table = np.array(sprint_points(season, points_system), float) if include_sprints else np.array([])
    fl = fastest_lap_point(season, points_system)
    progression = []  # (round, mean, p10, p90) per driver — filled below
    snapshots = []

    for k, (rnd, circuit, has_sprint, race_name, entrants) in enumerate(events):
        n = len(entrants)
        di = np.array([d_index[d] for d, _ in entrants])
        ci = np.array([c_index[c] for _, c in entrants])
        li = np.array([l_index[lineage_of(c)] for _, c in entrants])
        team_walk += rng.normal(0, TEAM_DRIFT, team_walk.shape)
        drv_walk += rng.normal(0, DRIVER_DRIFT, drv_walk.shape)
        adj = np.array([team_adjust.get(c, team_adjust.get(lineage_of(c), 0.0)) + driver_adjust.get(d, 0.0)
                        for d, c in entrants])
        drift = team_walk[:, li] + drv_walk[:, di]
        s = ((scores[k, :n] + adj)[None, :] + drift) / chaos
        w = ((win_scores[k, :n] + WIN_ADJ_SCALE * adj)[None, :] + drift) / chaos
        p_dnf = np.clip(dnf_p[k, :n] * (1 + (chaos - 1) * 0.6), 0, 0.9)
        mult = points_multiplier(season, rnd, n_rounds, points_system)
        sims = np.arange(n_sims)

        def run(score_mat, win_mat, dnf_vec, table, fastest=False):
            """One race per simulation: winner from the win scores, the rest Plackett-Luce."""
            keys = score_mat + rng.gumbel(size=score_mat.shape)
            winner = np.argmax(win_mat + rng.gumbel(size=win_mat.shape), axis=1)
            out = rng.random(score_mat.shape) < dnf_vec[None, :]
            out[sims, winner] = False
            keys = np.where(out, keys - 1e6, keys)
            keys[sims, winner] = 1e9
            order = np.argsort(-keys, axis=1)  # order[:, p] = local driver at position p
            got = np.zeros_like(score_mat)
            m = min(len(table), n)
            rows = sims[:, None]
            got[rows, order[:, :m]] = table[None, :m]
            got = np.where(out, 0.0, got)
            if fastest:
                top10 = np.zeros_like(score_mat, dtype=bool)
                top10[rows, order[:, :10]] = True
                fk = np.where(top10 & ~out, score_mat + rng.gumbel(size=score_mat.shape), -np.inf)
                got[sims, np.argmax(fk, axis=1)] += 1.0
            return got, order, out

        if has_sprint and len(sp_table):
            got, _, _ = run(s, w, p_dnf * 0.35, sp_table)
            np.add.at(pts.T, di, got.T)
            np.add.at(cpts.T, ci, got.T)
        got, order, out = run(s, w, p_dnf, race_table * mult, fastest=fl)
        np.add.at(pts.T, di, got.T)
        np.add.at(cpts.T, ci, got.T)
        winner_local = order[:, 0]
        winner_ok = ~out[np.arange(n_sims), winner_local]
        np.add.at(wins, (np.arange(n_sims)[winner_ok], di[winner_local[winner_ok]]), 1)
        snapshots.append((rnd, pts.copy()))

    # champion per simulation (ties: most wins, then random)
    tieb = wins * 1e-3 + rng.random(wins.shape) * 1e-6
    champ = np.argmax(pts + tieb, axis=1)
    c_champ = np.argmax(cpts + rng.random(cpts.shape) * 1e-6, axis=1)
    p_title = np.bincount(champ, minlength=len(drivers)) / n_sims
    c_title = np.bincount(c_champ, minlength=len(constructors)) / n_sims
    rank = (-pts).argsort(1).argsort(1) + 1

    cards = {c["driver_id"]: c for c in predictor.driver_cards(season, [(d, _team_of(store, season, d, events))
                                                                        for d in drivers])}
    names = store.constructor_names()
    colours = predictor.team_colours(season)
    from .lineage import fallback_colour

    driver_rows = []
    for d, i in d_index.items():
        q = np.percentile(pts[:, i], [5, 25, 50, 75, 95])
        driver_rows.append({
            **cards[d], "p_title": float(p_title[i]), "exp_points": float(pts[:, i].mean()),
            "points_now": float(base_drv.get(d, 0.0)), "p_top3": float((rank[:, i] <= 3).mean()),
            "exp_rank": float(rank[:, i].mean()), "pct": [float(v) for v in q],
        })
    driver_rows.sort(key=lambda r: (-r["p_title"], -r["exp_points"]))
    team_rows = []
    for c, i in c_index.items():
        q = np.percentile(cpts[:, i], [5, 25, 50, 75, 95])
        team_rows.append({"id": c, "name": names.get(c, c), "colour": "#" + colours.get(c, fallback_colour(c)),
                          "p_title": float(c_title[i]), "exp_points": float(cpts[:, i].mean()),
                          "points_now": float(base_con.get(c, 0.0)), "pct": [float(v) for v in q]})
    team_rows.sort(key=lambda r: (-r["p_title"], -r["exp_points"]))

    # cumulative points: real rounds, then the simulated fan (median / 10th / 90th pct)
    top = [r["driver_id"] for r in driver_rows[:8]]
    real = _real_progression(store, season, from_round, points_system, top)
    fan = {d: [] for d in top}
    for rnd, snap in snapshots:
        for d in top:
            v = snap[:, d_index[d]]
            fan[d].append({"round": rnd, "p10": float(np.percentile(v, 10)), "p50": float(np.percentile(v, 50)),
                           "p90": float(np.percentile(v, 90))})

    actual = None
    if last_done == n_rounds:
        final_drv, final_con, _ = _actual_points(store, season, n_rounds + 1, points_system)
        champ_d = max(final_drv.items(), key=lambda kv: kv[1])
        champ_c = max(final_con.items(), key=lambda kv: kv[1])
        actual = {"champion": champ_d[0], "champion_points": champ_d[1], "constructor": champ_c[0],
                  "constructor_points": champ_c[1],
                  "final": {d: float(p) for d, p in sorted(final_drv.items(), key=lambda kv: -kv[1])}}

    return {
        "season": season, "from_round": from_round, "n_rounds": n_rounds, "last_completed_round": last_done,
        "simulated_races": [{"round": e[0], "circuit_id": e[1], "race_name": e[3], "sprint": e[2]} for e in events],
        "n_sims": n_sims, "points_system": points_system, "include_sprints": include_sprints, "chaos": chaos,
        "model": model_note, "drivers": driver_rows, "constructors": team_rows,
        "progression": {"real": real, "simulated": fan}, "actual": actual,
        "elapsed_ms": int((time.time() - t0) * 1000),
    }


def _team_of(store, season, driver_id, events) -> str:
    for ev in reversed(events):
        for d, c in ev[4]:
            if d == driver_id:
                return c
    res = store.results[(store.results["season"] == season) & (store.results["driver_id"] == driver_id)]
    return res.sort_values("round")["constructor_id"].iloc[-1] if not res.empty else "unknown"


def _real_progression(store, season: int, until_round: int, system: str, drivers: list[str]) -> dict:
    out = {d: [] for d in drivers}
    tot = {d: 0.0 for d in drivers}
    for rnd in range(1, until_round):
        drv, _, _ = _actual_points(store, season, rnd + 1, system)
        if not store.has_results(season, rnd):
            continue
        for d in drivers:
            tot[d] = drv.get(d, 0.0)
            out[d].append({"round": rnd, "points": tot[d]})
    return out

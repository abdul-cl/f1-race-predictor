"""HTTP endpoints. Every response is JSON; errors are {"detail": "..."}."""

from __future__ import annotations

import logging
import threading
import time

import numpy as np
import pandas as pd
from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

from . import config
from .features import task_features
from .lineage import lineage_of
from .points import POINTS_SYSTEMS, clinch_status, standings_progression
from .simulate import simulate_season
from .store import parse_ts, utcnow

log = logging.getLogger(__name__)
router = APIRouter(prefix="/api")


def _ctx(request: Request):
    return request.app.state.store, request.app.state.predictor


def _need_models(pred) -> None:
    if not pred.ready:
        log.error("models missing: run python -m app.cli train")
        raise HTTPException(503, "Predictions aren't available right now")


def _check_round(store, season: int, rnd: int) -> None:
    if store.race(season, rnd) is None:
        raise HTTPException(404, f"No race {season} round {rnd}")


# ---------------------------------------------------------------- basics

@router.get("/health")
def health(request: Request):
    store, pred = _ctx(request)
    return {"status": "ok", "models_ready": pred.ready, "data": store.meta,
            "refreshing": request.app.state.refreshing}


@router.get("/seasons")
def seasons(request: Request):
    store, _ = _ctx(request)
    with_results = store.seasons()
    scheduled = sorted(int(s) for s in store.races["season"].unique())
    return {"seasons": with_results, "scheduled": scheduled, "current": store.current_season(),
            "simulator_seasons": [s for s in with_results if s >= config.FIRST_EVAL_SEASON]}


def _winner_cards(store, pred, season: int) -> dict:
    res = store.results[(store.results["season"] == season) & (store.results["position_order"] == 1)]
    out = {}
    entrants = list(zip(res["driver_id"], res["constructor_id"]))
    cards = {c["driver_id"]: c for c in pred.driver_cards(season, entrants)}
    for r in res.itertuples():
        out[int(r.round)] = cards[r.driver_id]
    return out


@router.get("/season/{season}")
def season_schedule(season: int, request: Request):
    store, pred = _ctx(request)
    races = store.season_races(season)
    if races.empty:
        raise HTTPException(404, f"No schedule for {season}")
    winners = _winner_cards(store, pred, season)
    q = store.qualifying[(store.qualifying["season"] == season) & (store.qualifying["position"] == 1)]
    poles = dict(zip(q["round"].astype(int), q["driver_id"]))
    info = store.driver_info()
    nxt = store.next_race()
    rows = []
    for r in races.itertuples():
        rnd = int(r.round)
        done = rnd in winners
        b = pred.pre_race_record("race", season, rnd)[0] if done else None
        pick = None
        if b:
            i = int(np.argmax(b["p_win"]))
            pick = {"driver_id": b["drivers"][i], "code": info.get(b["drivers"][i], {}).get("code"),
                    "p_win": b["p_win"][i], "correct": b["actual"][i] == 0}
        rows.append({
            "round": rnd, "race_name": r.race_name, "circuit_id": r.circuit_id, "circuit_name": r.circuit_name,
            "locality": r.locality, "country": r.country, "date": r.date, "race_start": r.race_start,
            "has_sprint": bool(r.has_sprint),
            "status": "completed" if done else ("next" if nxt and nxt["season"] == season and nxt["round"] == rnd else "upcoming"),
            "winner": winners.get(rnd),
            "pole": {"driver_id": poles[rnd], "code": info.get(poles[rnd], {}).get("code")} if rnd in poles else None,
            "model_pick": pick,
        })
    picks = [r["model_pick"] for r in rows if r["model_pick"]]
    return {"season": season, "races": rows,
            "model_record": {"called": sum(p["correct"] for p in picks), "races": len(picks)} if picks else None}


# ----------------------------------------------------------- predictions

@router.get("/next")
def next_race(request: Request):
    store, pred = _ctx(request)
    nxt = store.next_race()
    if not nxt:
        return {"next": None}
    season, rnd = int(nxt["season"]), int(nxt["round"])
    q_done = not store.qualifying[(store.qualifying["season"] == season) & (store.qualifying["round"] == rnd)].empty
    return {"next": pred.event_meta(season, rnd), "qualifying_done": q_done}


@router.get("/race/{season}/{rnd}")
def race_prediction(season: int, rnd: int, request: Request, explain: bool = True):
    store, pred = _ctx(request)
    _need_models(pred)
    _check_round(store, season, rnd)
    if not store.has_results(season, rnd) and season < config.FIRST_EVAL_SEASON:
        raise HTTPException(404, "No prediction for that race")
    return pred.predict_race(season, rnd, explain=explain)


@router.get("/quali/{season}/{rnd}")
def quali_prediction(season: int, rnd: int, request: Request):
    store, pred = _ctx(request)
    _need_models(pred)
    _check_round(store, season, rnd)
    return pred.predict_quali(season, rnd)


class GridSlot(BaseModel):
    driver_id: str = Field(max_length=60)
    position: int = Field(ge=0, le=30, description="1 = pole, 0 = pit-lane start")


class GridLabRequest(BaseModel):
    circuit_id: str = Field(max_length=60)
    grid: list[GridSlot] = Field(min_length=2, max_length=26)
    chaos: float = Field(1.0, ge=0.5, le=3.0)


@router.get("/grid-lab/options")
def grid_lab_options(request: Request):
    store, pred = _ctx(request)
    _need_models(pred)
    nxt = store.next_race()
    latest = store.latest_completed()
    as_of = (int(nxt["season"]), int(nxt["round"])) if nxt else (latest["season"], latest["round"] + 1)
    lineup = pred.lineup(*as_of)
    cards = pred.driver_cards(as_of[0], lineup)
    # default grid: the latest qualifying order we know of, else the championship order
    q = store.qualifying[(store.qualifying["season"] == latest["season"]) & (store.qualifying["round"] == latest["round"])]
    if nxt is not None:
        qn = store.qualifying[(store.qualifying["season"] == as_of[0]) & (store.qualifying["round"] == as_of[1])]
        if not qn.empty:
            q = qn
    q_order = [d for d in q.sort_values("position")["driver_id"] if d in {c["driver_id"] for c in cards}]
    ids = [c["driver_id"] for c in cards]
    default = q_order + [d for d in ids if d not in q_order]
    season = as_of[0]
    circuits = []
    seen = set()
    for r in store.season_races(season).itertuples():
        if r.circuit_id not in seen:
            seen.add(r.circuit_id)
            circuits.append({"circuit_id": r.circuit_id, "name": r.circuit_name, "race_name": r.race_name,
                             "locality": r.locality, "country": r.country, "round": int(r.round)})
    standings = standings_progression(store, season)["progression"]
    champ_order = sorted(ids, key=lambda d: -(standings[-1]["drivers"].get(d, 0) if standings else 0))
    return {"season": season, "next_round": as_of[1], "next_circuit": nxt["circuit_id"] if nxt else None,
            "drivers": cards, "default_grid": default, "championship_order": champ_order, "circuits": circuits,
            "latest_quali": {"season": int(q["season"].iloc[0]), "round": int(q["round"].iloc[0])} if not q.empty else None}


@router.post("/grid-lab")
def grid_lab(body: GridLabRequest, request: Request):
    store, pred = _ctx(request)
    _need_models(pred)
    positions = [g.position for g in body.grid if g.position > 0]
    if len(positions) != len(set(positions)):
        raise HTTPException(422, "Two drivers can't start from the same grid slot")
    if not (store.races["circuit_id"] == body.circuit_id).any():
        raise HTTPException(422, f"Unknown circuit {body.circuit_id}")
    nxt = store.next_race()
    season = int(nxt["season"]) if nxt else store.latest_completed()["season"]
    return pred.predict_custom(season, body.circuit_id, {g.driver_id: g.position for g in body.grid}, chaos=body.chaos)


# ------------------------------------------------------------ championship

def _standings(store, pred, season: int) -> dict:
    prog = standings_progression(store, season)
    if not prog["progression"]:
        return {"drivers": [], "constructors": [], "progression": prog}
    last = prog["progression"][-1]
    res = store.results[store.results["season"] == season]
    teams = res.sort_values("round").groupby("driver_id")["constructor_id"].last().to_dict()
    cards = {c["driver_id"]: c for c in pred.driver_cards(season, list(teams.items()))}
    podiums = res[res["classified"] & (res["position_order"] <= 3)].groupby("driver_id").size().to_dict()
    drivers = []
    for d, p in sorted(last["drivers"].items(), key=lambda kv: (-kv[1], -last["wins"].get(kv[0], 0))):
        if d not in cards:
            continue
        drivers.append({**cards[d], "points": p, "wins": last["wins"].get(d, 0), "podiums": int(podiums.get(d, 0))})
    names = store.constructor_names()
    colours = pred.team_colours(season)
    from .lineage import fallback_colour
    constructors = [{"id": c, "name": names.get(c, c), "colour": "#" + colours.get(c, fallback_colour(c)), "points": p}
                    for c, p in sorted(last["constructors"].items(), key=lambda kv: -kv[1])]
    return {"drivers": drivers, "constructors": constructors, "progression": prog}


@router.get("/championship/{season}")
def championship(season: int, request: Request):
    store, pred = _ctx(request)
    if not store.has_any_results(season):
        raise HTTPException(404, f"No results for {season} yet")
    standings = _standings(store, pred, season)
    clinch = clinch_status(store, season)
    info = store.driver_info()
    names = store.constructor_names()
    for kind in ("drivers", "constructors"):
        c = clinch.get(kind)
        if c:
            c["winner_name"] = info.get(c["winner"], {}).get("name") if kind == "drivers" else names.get(c["winner"], c["winner"])
            c["runner_up_name"] = info.get(c["runner_up"], {}).get("name") if kind == "drivers" else names.get(c["runner_up"], c["runner_up"])
            race = store.race(season, c["clinched_round"]) or {}
            c["clinched_at"] = race.get("race_name")
    out = {"season": season, "standings": standings, "clinch": clinch, "live_odds": None,
           "rounds_total": clinch.get("rounds_total"), "rounds_done": clinch.get("rounds_done")}
    if not clinch.get("drivers") and pred.ready and clinch.get("rounds_done", 0) < clinch.get("rounds_total", 0):
        key = ("champ_odds", store.version, season)
        odds = pred.cache.get(key)
        if odds is None:
            sim = simulate_season(pred, season, n_sims=8000)
            odds = pred.cache.put(key, {"drivers": sim["drivers"][:10], "constructors": sim["constructors"][:6],
                                        "from_round": sim["from_round"], "n_sims": sim["n_sims"]})
        out["live_odds"] = odds
    return out


class SimRequest(BaseModel):
    season: int
    from_round: int | None = Field(None, ge=1, le=30)
    n_sims: int = Field(10000, ge=500, le=config.SIM_MAX)
    points_system: str = "actual"
    include_sprints: bool = True
    chaos: float = Field(1.0, ge=0.5, le=3.0)
    team_adjust: dict[str, float] = Field(default_factory=dict)
    driver_adjust: dict[str, float] = Field(default_factory=dict)


@router.get("/simulate/options/{season}")
def simulate_options(season: int, request: Request):
    store, pred = _ctx(request)
    races = store.season_races(season)
    if races.empty or not store.has_any_results(season):
        raise HTTPException(404, f"No results for {season}")
    done = sorted(store.results[store.results["season"] == season]["round"].unique().tolist())
    res = store.results[store.results["season"] == season]
    teams = res.sort_values("round").groupby("driver_id")["constructor_id"].last().to_dict()
    names = store.constructor_names()
    colours = pred.team_colours(season)
    from .lineage import fallback_colour
    constructors = sorted(set(teams.values()))
    return {
        "season": season, "n_rounds": int(races["round"].max()), "last_completed_round": int(max(done)),
        "rounds": [{"round": int(r.round), "race_name": r.race_name, "circuit_id": r.circuit_id,
                    "date": r.date, "completed": int(r.round) in done, "sprint": bool(r.has_sprint)}
                   for r in races.itertuples()],
        "constructors": [{"id": c, "name": names.get(c, c), "colour": "#" + colours.get(c, fallback_colour(c))}
                         for c in constructors],
        "drivers": pred.driver_cards(season, list(teams.items())),
        "points_systems": [{"id": "actual", "label": f"As raced in {season}"}]
        + [{"id": k, "label": v["label"]} for k, v in POINTS_SYSTEMS.items() if k != "current"],
        "clinch": clinch_status(store, season),
    }


@router.post("/simulate")
def simulate(body: SimRequest, request: Request):
    store, pred = _ctx(request)
    _need_models(pred)
    if not store.has_any_results(body.season):
        raise HTTPException(404, f"No results for {body.season}")
    if body.points_system != "actual" and body.points_system not in POINTS_SYSTEMS:
        raise HTTPException(422, "Unknown points system")
    for d in (body.team_adjust, body.driver_adjust):
        if len(d) > 30 or any(abs(v) > 3 for v in d.values()):
            raise HTTPException(422, "Adjustments must be between -3 and 3")
    key = ("sim", store.version, body.model_dump_json())
    hit = pred.cache.get(key)
    if hit:
        return hit
    out = simulate_season(pred, body.season, body.from_round, body.n_sims, body.points_system,
                          body.include_sprints, body.team_adjust, body.driver_adjust, body.chaos)
    return pred.cache.put(key, out)


# ------------------------------------------------------------- drivers

@router.get("/drivers/{season}")
def drivers(season: int, request: Request):
    """Season stats for every driver + the model's current power ranking."""
    store, pred = _ctx(request)
    rows, teams = _season_rows(store, pred, season)
    power = None
    if pred.ready:
        power = _power_ranking(store, pred, season, list(teams.items()))
    return {"season": season, "drivers": rows, "power_ranking": power}


def _season_rows(store, pred, season: int):
    """Every driver's season in numbers, most points first (and who they drove for last)."""
    res = store.results[store.results["season"] == season]
    if res.empty:
        raise HTTPException(404, f"No results for {season}")
    q = store.qualifying[store.qualifying["season"] == season]
    teams = res.sort_values("round").groupby("driver_id")["constructor_id"].last().to_dict()
    cards = pred.driver_cards(season, list(teams.items()))
    prog = standings_progression(store, season)["progression"]
    pts = prog[-1]["drivers"] if prog else {}
    rows = []
    for c in cards:
        d = c["driver_id"]
        dr = res[res["driver_id"] == d].sort_values("round")
        dq = q[q["driver_id"] == d]
        fin = dr[dr["classified"]]
        # teammate head-to-head in qualifying
        h2h = [0, 0]
        for r in dq.itertuples():
            mates = q[(q["round"] == r.round) & (q["constructor_id"] == r.constructor_id) & (q["driver_id"] != d)]
            for m in mates.itertuples():
                if pd.notna(r.position) and pd.notna(m.position):
                    h2h[0 if r.position < m.position else 1] += 1
        rows.append({**c, "points": pts.get(d, 0.0), "starts": int(len(dr)),
                     "wins": int((fin["position_order"] == 1).sum()), "podiums": int((fin["position_order"] <= 3).sum()),
                     "poles": int((dq["position"] == 1).sum()), "dnfs": int((~dr["classified"]).sum()),
                     "avg_finish": float(fin["position_order"].mean()) if not fin.empty else None,
                     "avg_quali": float(dq["position"].mean()) if not dq.empty else None,
                     "best_finish": int(fin["position_order"].min()) if not fin.empty else None,
                     "quali_h2h": h2h,
                     "form": [{"round": int(r.round), "pos": int(r.position_order) if r.classified else None,
                               "grid": int(r.grid) if pd.notna(r.grid) else None} for r in dr.itertuples()]})
    rows.sort(key=lambda r: -r["points"])
    return rows, teams


@router.get("/driver/{season}/{driver_id}")
def driver_season(season: int, driver_id: str, request: Request):
    """One driver's season: their numbers, what the model expected of them before every race next to
    what happened, the head-to-head with their teammate, and their best and worst circuits."""
    store, pred = _ctx(request)
    key = ("driver", store.version, season, driver_id)
    hit = pred.cache.get(key)
    if hit:
        return hit
    res = store.results[store.results["season"] == season]
    mine = res[res["driver_id"] == driver_id].sort_values("round")
    if mine.empty:
        raise HTTPException(404, f"No {season} races for {driver_id}")
    table, _ = _season_rows(store, pred, season)
    row = next(r for r in table if r["driver_id"] == driver_id)
    position = next(i for i, r in enumerate(table, 1) if r["driver_id"] == driver_id)

    races = store.season_races(season)
    names = dict(zip(races["round"].astype(int), races["race_name"]))
    rounds = []
    for r in mine.itertuples():
        rnd = int(r.round)
        rec, _ = pred.pre_race_record("race", season, rnd)
        model = None
        if rec and driver_id in rec["drivers"]:
            i = rec["drivers"].index(driver_id)
            model = {"p_win": rec["p_win"][i], "p_podium": rec["p_podium"][i], "exp_pos": rec["exp_pos"][i]}
        rounds.append({"round": rnd, "race_name": names.get(rnd), "grid": int(r.grid) if pd.notna(r.grid) and r.grid > 0 else None,
                       "pos": int(r.position_order) if r.classified else None, "status": r.status,
                       "points": float(r.points), "model": model})

    # the teammate: whoever shared the car most often. Races count when both were classified.
    h2h: dict[str, dict] = {}
    for r in mine.itertuples():
        for t in res[(res["round"] == r.round) & (res["constructor_id"] == r.constructor_id) & (res["driver_id"] != driver_id)].itertuples():
            e = h2h.setdefault(t.driver_id, {"rounds": 0, "races": [0, 0], "quali": [0, 0]})
            e["rounds"] += 1
            if r.classified and t.classified:
                e["races"][0 if r.position_order < t.position_order else 1] += 1
    q = store.qualifying[store.qualifying["season"] == season]
    for r in q[q["driver_id"] == driver_id].itertuples():
        for t in q[(q["round"] == r.round) & (q["constructor_id"] == r.constructor_id) & (q["driver_id"] != driver_id)].itertuples():
            if t.driver_id in h2h and pd.notna(r.position) and pd.notna(t.position):
                h2h[t.driver_id]["quali"][0 if r.position < t.position else 1] += 1
    teammate = None
    if h2h:
        mate = max(h2h, key=lambda k: h2h[k]["rounds"])
        card = pred.driver_cards(season, [(mate, _team(store, season, mate))])[0]
        mate_pts = next((r["points"] for r in table if r["driver_id"] == mate), 0.0)
        teammate = {**card, **h2h[mate], "points": [row["points"], mate_pts]}  # the season's totals, sprints included

    # circuits: average finish wherever they've finished at least twice, every season in the data
    done = store.results[(store.results["driver_id"] == driver_id) & store.results["classified"]]
    done = done.merge(store.races[["season", "round", "circuit_id", "circuit_name"]], on=["season", "round"])
    by = done.groupby(["circuit_id", "circuit_name"])["position_order"].agg(["mean", "count", "min"]).reset_index()
    by = by[by["count"] >= 2].sort_values(["mean", "min"])
    spots = [{"circuit_id": c.circuit_id, "name": c.circuit_name, "avg": round(float(c["mean"]), 1), "finishes": int(c["count"]),
              "best": int(c["min"])} for _, c in by.iterrows()]
    k = min(3, len(spots) // 2)
    seasons = sorted(int(x) for x in store.results[store.results["driver_id"] == driver_id]["season"].unique())
    return pred.cache.put(key, {
        "season": season, "driver": row, "position": position, "rounds": rounds, "teammate": teammate,
        "circuits": {"best": spots[:k], "worst": spots[::-1][:k], "since": int(done["season"].min()) if not done.empty else season},
        "seasons": seasons,
    })


def _power_ranking(store, pred, season: int, entrants: list[tuple[str, str]]):
    """The live pre-weekend model's view of every driver right now, at an average circuit."""
    key = ("power", store.version, season)
    hit = pred.cache.get(key)
    if hit:
        return hit
    latest = store.latest_completed()
    if season != latest["season"]:
        return None
    hist = pred.history(season, latest["round"] + 1)
    lineup = pred.lineup(season, latest["round"] + 1)
    X = task_features(hist, season, latest["round"] + 1, pred.n_rounds(season), "__average__", lineup, "race_pre")
    p = pred.live["race_pre"].predict(X, [e[0] for e in lineup])
    from .ml.sampling import sample_positions, summarize
    pos, dnf = sample_positions(p.score, p.win, p.dnf, 8000, np.random.default_rng(1))
    summ = summarize(pos, dnf, [25, 18, 15, 12, 10, 8, 6, 4, 2, 1])
    out = sorted([{"driver_id": d, "rating": float(p.score[i]), "p_win": float(summ["p_win"][i]),
                   "exp_pos": float(summ["exp_pos"][i])} for i, (d, _) in enumerate(lineup)],
                 key=lambda r: r["exp_pos"])
    return pred.cache.put(key, out)


@router.get("/season-story/{season}")
def season_story(season: int):
    """The season replayed: the title odds after every round (saved by: python -m app.cli story)."""
    from . import story

    s = story.load(season)
    if not s:
        raise HTTPException(404, f"No replay of {season} yet")
    return s


# ----------------------------------------------------------------- model

@router.get("/model")
def model_report(request: Request):
    _, pred = _ctx(request)
    if not pred.metrics:
        log.error("metrics.json missing: run python -m app.cli train")
        raise HTTPException(503, "The model report isn't available right now")
    return pred.metrics


# ------------------------------------------------------------- overview

@router.get("/overview")
def overview(request: Request):
    """Everything the home page needs in one call."""
    store, pred = _ctx(request)
    nxt = store.next_race()
    latest = store.latest_completed()
    season = store.current_season()
    out: dict = {"season": season, "next": None, "last": None, "clinch": None, "data": store.meta}
    if nxt:
        out["next"] = pred.event_meta(int(nxt["season"]), int(nxt["round"]))
        if pred.ready:
            p = pred.predict_race(int(nxt["season"]), int(nxt["round"]), explain=False)
            out["next"]["mode"] = p["mode"]
            out["next"]["top"] = [{k: d[k] for k in ("driver_id", "code", "name", "family_name", "team", "p_win",
                                                     "p_podium", "exp_pos", "headshot", "number")}
                                  for d in p["drivers"][:6]]
    if latest:
        s, r = latest["season"], latest["round"]
        res = store.results[(store.results["season"] == s) & (store.results["round"] == r)].sort_values("position_order")
        entrants = list(zip(res["driver_id"], res["constructor_id"]))[:3]
        b = pred.pre_race_record("race", s, r)[0]
        call = None
        if b:
            i = int(np.argmax(b["p_win"]))
            winner_i = b["actual"].index(0) if 0 in b["actual"] else None
            call = {"pick": b["drivers"][i], "p_win": b["p_win"][i], "correct": b["actual"][i] == 0,
                    "winner_p_win": b["p_win"][winner_i] if winner_i is not None else None}
        out["last"] = {**pred.event_meta(s, r), "podium": pred.driver_cards(s, entrants), "model_call": call}
    cl = clinch_status(store, season) if store.has_any_results(season) else {}
    if cl.get("drivers"):
        info = store.driver_info()
        d = cl["drivers"]
        champ = pred.driver_cards(season, [(d["winner"], _team(store, season, d["winner"]))])[0]
        out["clinch"] = {**d, "champion": champ, "runner_up_name": info.get(d["runner_up"], {}).get("name"),
                         "clinched_at": (store.race(season, d["clinched_round"]) or {}).get("race_name"),
                         "constructors": cl.get("constructors")}
        if cl.get("constructors"):
            out["clinch"]["constructors"]["winner_name"] = store.constructor_names().get(cl["constructors"]["winner"])
    if not nxt:
        out["opener"] = _opener(store, season)
    rec = pred.metrics.get("tasks", {}).get("race", {})
    out["model"] = {"overall": rec.get("overall"), "baselines": {k: v.get("overall") for k, v in rec.get("baselines", {}).items()},
                    "live_model": rec.get("live_model")} if rec else None
    return out


def _opener(store, season: int) -> dict | None:
    """Next season's first race, for the homepage countdown: from its calendar once that's in the
    data, until then as announced (config.ANNOUNCED_OPENERS)."""
    rows = store.races[store.races["season"] == season + 1]
    if not rows.empty:
        r = rows.sort_values("round").iloc[0]
        return {"season": season + 1, "race_name": r["race_name"], "circuit_id": r["circuit_id"], "date": r["date"],
                "race_start": r["race_start"] if isinstance(r["race_start"], str) else None, "announced": False}
    known = config.ANNOUNCED_OPENERS.get(season + 1)
    return {"season": season + 1, **known, "announced": True} if known else None


def _team(store, season, driver_id):
    res = store.results[(store.results["season"] == season) & (store.results["driver_id"] == driver_id)]
    return res.sort_values("round")["constructor_id"].iloc[-1]


# --------------------------------------------------------------- admin

@router.post("/admin/refresh")
def admin_refresh(request: Request):
    if config.READ_ONLY:
        raise HTTPException(403, "This deployment is read-only; data is refreshed by the GitHub Action")
    key = request.headers.get("X-Admin-Key")
    want = request.app.state.admin_key
    if want and key != want:
        raise HTTPException(401, "Admin key required")
    if request.app.state.refreshing:
        return {"started": False, "detail": "A refresh is already running"}
    threading.Thread(target=request.app.state.run_refresh, daemon=True).start()
    return {"started": True}

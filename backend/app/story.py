"""The season replayed: how sure the model was of the title after every round.

Before the first race, and then after each one, the season simulator plays out the rest of the year
from the real standings at that point, with the walk-forward model that never saw that season. Lined
up, those answers show the title fight the way the model lived it: who it backed before a wheel
turned, when the eventual champion took over, the biggest swings, the moment it was settled.

Twenty-odd replays take a minute or two, far too long for a request, so they're saved as JSON:

    python -m app.cli story                  # the current season
    python -m app.cli story --seasons 2014-2026
    python -m app.cli story --if-stale       # only when a race has finished since the last one

and /api/season-story/<season> serves the file.
"""

from __future__ import annotations

import json
import logging
from functools import lru_cache
from pathlib import Path

import numpy as np

from . import config
from .points import clinch_status, standings_progression
from .simulate import simulate_season

log = logging.getLogger(__name__)

STORIES = config.MODELS_DIR / "stories"
N_SIMS = 4000


def path_for(season: int) -> Path:
    return STORIES / f"season_{season}.json"


def in_100(p: float) -> str:
    n = round(p * 100)
    return "less than 1" if p > 0 and n == 0 else str(n)


def build(pred, season: int, n_sims: int = N_SIMS) -> dict:
    store = pred.store
    races = store.season_races(season)
    names = dict(zip(races["round"].astype(int), races["race_name"]))
    n_rounds = int(races["round"].max())
    done = sorted(int(r) for r in store.results[store.results["season"] == season]["round"].unique())
    last = max(done) if done else 0
    prog = {row["round"]: row for row in standings_progression(store, season)["progression"]}

    steps = []
    for after in range(0, last + 1):
        if after == n_rounds:
            # the season's over: the standings are the answer
            final = prog[after]["drivers"]
            odds = {max(final, key=final.get): 1.0}
        else:
            sim = simulate_season(pred, season, from_round=after + 1, n_sims=n_sims)
            odds = {d["driver_id"]: round(float(d["p_title"]), 4) for d in sim["drivers"] if d["p_title"] >= 0.002}
        pts = prog.get(after, {}).get("drivers", {})
        leader = max(pts, key=pts.get) if pts else None
        steps.append({"after": after, "race_name": names.get(after) if after else None, "odds": odds,
                      "leader": leader, "points": {d: pts.get(d, 0.0) for d in odds}})
        log.info("%s after round %d: %s", season, after, sorted(odds.items(), key=lambda kv: -kv[1])[:3])

    # everyone who was ever a real contender (at least 5 in 100 at some point), with their cards
    peak: dict[str, float] = {}
    for s in steps:
        for d, p in s["odds"].items():
            peak[d] = max(peak.get(d, 0.0), p)
    contenders = sorted((d for d, p in peak.items() if p >= 0.05), key=lambda d: -peak[d])[:8]
    res = store.results[store.results["season"] == season]
    teams = res.sort_values("round").groupby("driver_id")["constructor_id"].last().to_dict()
    cards = {c["driver_id"]: c for c in pred.driver_cards(season, [(d, teams[d]) for d in contenders if d in teams])}

    clinch = clinch_status(store, season).get("drivers")
    finished = last == n_rounds
    champ = clinch["winner"] if clinch else max(steps[-1]["odds"], key=steps[-1]["odds"].get)
    beats = _beats(steps, champ, cards, clinch, names, finished)
    upsets = _upsets(pred, store, season, done, names, cards)
    return {"season": season, "n_rounds": n_rounds, "rounds_done": last, "finished": finished, "n_sims": n_sims,
            "champion": champ, "decided": bool(clinch), "contenders": [cards[d] for d in contenders if d in cards],
            "steps": steps, "beats": beats, "upsets": upsets}


def _beats(steps, champ, cards, clinch, names, finished) -> list[dict]:
    """The turning points of the title fight, in order, each pinned to the round it happened after."""
    name = lambda d: cards[d]["name"] if d in cards else d
    surname = lambda d: cards[d]["family_name"] if d in cards else d
    odds = lambda s, d: s["odds"].get(d, 0.0)
    beats = []
    pre = steps[0]["odds"]
    fav = max(pre, key=pre.get)
    text = f"Before the first race, the model made {name(fav)} favourite at {in_100(pre[fav])} in 100."
    if fav != champ:
        text += f" {name(champ)} was {in_100(pre.get(champ, 0.0))} in 100."
    beats.append({"after": 0, "kind": "start", "text": text})

    favs = [max(s["odds"], key=s["odds"].get) for s in steps]
    took = next((k for k in range(len(steps)) if all(f == champ for f in favs[k:])), None)
    # the champion only became the favourite when the last race was run: the settled beat tells that one
    last_gasp = finished and took == len(steps) - 1
    if took and not last_gasp:
        beats.append({"after": took, "kind": "lead",
                      "text": f"After the {names[took]}, {surname(champ)} became the favourite at {in_100(odds(steps[took], champ))} in 100, and stayed that way."})

    # the final step of a finished season is the standings, not a forecast: it can't be a swing
    end = len(steps) - 1 if finished else len(steps)
    swings = [(odds(steps[k], champ) - odds(steps[k - 1], champ), k) for k in range(1, end)]
    if swings:
        jump, k = max(swings)
        if jump >= 0.1 and k != took:
            beats.append({"after": k, "kind": "swing",
                          "text": f"The {names[k]} was the biggest swing: {surname(champ)} went from {in_100(odds(steps[k - 1], champ))} to {in_100(odds(steps[k], champ))} in 100."})
        drop, k2 = min(swings)
        if drop <= -0.1:
            beats.append({"after": k2, "kind": "wobble",
                          "text": f"The {names[k2]} was the wobble: {surname(champ)} fell from {in_100(odds(steps[k2 - 1], champ))} to {in_100(odds(steps[k2], champ))} in 100."})

    if clinch:
        r = clinch["clinched_round"]
        spare = clinch["races_to_spare"]
        if spare:
            text = f"Settled at the {names.get(r, 'final round')}, with {spare} {'race' if spare == 1 else 'races'} to spare."
        else:
            text = f"Settled at the very last round, the {names.get(r, 'final race')}."
            if last_gasp and len(steps) > 1:
                before = steps[-2]["odds"]
                rival = max(before, key=before.get)
                text += (f" Going into it, the model had {name(rival)} ahead at {in_100(before[rival])} in 100,"
                         f" and {surname(champ)} at {in_100(before.get(champ, 0.0))}.")
        beats.append({"after": r, "kind": "settled", "text": text})
    elif not finished:
        beats.append({"after": steps[-1]["after"], "kind": "now",
                      "text": f"Right now: {surname(champ)} wins it {in_100(odds(steps[-1], champ))} times in 100."})
    return sorted(beats, key=lambda b: b["after"])


def _upsets(pred, store, season, done, names, cards) -> list[dict]:
    """The races the model saw least coming: the lowest chance it gave the driver who won."""
    info = store.driver_info()
    out = []
    for rnd in done:
        rec, _ = pred.pre_race_record("race", season, rnd)
        if not rec or 0 not in rec["actual"]:
            continue
        i = rec["actual"].index(0)
        fav = int(np.argmax(rec["p_win"]))
        out.append({"round": rnd, "race_name": names.get(rnd), "winner": rec["drivers"][i],
                    "winner_name": info.get(rec["drivers"][i], {}).get("name", rec["drivers"][i]),
                    "p_win": round(float(rec["p_win"][i]), 4),
                    "favourite_name": info.get(rec["drivers"][fav], {}).get("name", rec["drivers"][fav]),
                    "favourite_p_win": round(float(rec["p_win"][fav]), 4)})
    return sorted(out, key=lambda u: u["p_win"])[:3]


def save(pred, seasons: list[int], if_stale: bool = False) -> list[int]:
    STORIES.mkdir(parents=True, exist_ok=True)
    wrote = []
    for season in seasons:
        p = path_for(season)
        done = pred.store.results[pred.store.results["season"] == season]["round"]
        if done.empty:
            continue
        if if_stale and p.exists():
            try:
                if json.loads(p.read_text()).get("rounds_done") == int(done.max()):
                    continue
            except (OSError, ValueError):
                pass
        story = build(pred, season)
        p.write_text(json.dumps(story, separators=(",", ":")))
        wrote.append(season)
        load.cache_clear()
    return wrote


@lru_cache(maxsize=32)
def load(season: int) -> dict | None:
    try:
        return json.loads(path_for(season).read_text())
    except (OSError, ValueError):
        return None


def season_card(request, season: int | None):
    """The link preview for the season review page (see share.py)."""
    from .share import Card

    season = season or request.app.state.store.current_season()
    s = load(season)
    title = f"{season}: how sure was the model?"
    if not s:
        return Card(title=f"The {season} season, replayed", description="The title odds after every round, from the first race to the last.",
                    kicker=f"The {season} season, replayed", headline=title, sub="The title odds after every round, from the first race to the last.")
    champ = next((c for c in s["contenders"] if c["driver_id"] == s["champion"]), None)
    first = s["steps"][0]["odds"].get(s["champion"], 0.0)
    who = champ["name"] if champ else s["champion"]
    sub = f"{who} was {in_100(first)} in 100 before the first race."
    settled = next((b for b in s["beats"] if b["kind"] == "settled"), None)
    if settled:
        sub += " " + settled["text"]
    return Card(title=title, description=sub, kicker=f"The {season} season, replayed", headline=title, sub=sub,
                accent=champ["team"]["colour"] if champ else None)

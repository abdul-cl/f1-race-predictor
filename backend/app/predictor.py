"""Prediction service: turns models + data into what the API returns."""

from __future__ import annotations

import json
import logging
import threading
import time
from collections import OrderedDict
from datetime import datetime, timezone

import numpy as np
import pandas as pd

from . import config
from .features import FEATURE_GROUPS, History, Weekend, history_until, task_features, weekend_info
from .lineage import fallback_colour, lineage_of
from .ml.infer import NumpyEnsemble as Ensemble  # serving needs NumPy only, never PyTorch
from .ml.sampling import sample_positions, summarize
from .points import race_points
from .store import DataStore, parse_ts, utcnow

log = logging.getLogger(__name__)

RACE_POINTS = [25, 18, 15, 12, 10, 8, 6, 4, 2, 1]

# Live predictions are saved until their session starts, then shown next to the result:
# the file each task's are saved in, and the schedule column with that session's start.
SAVED_FILES = {"race": "live_predictions.json", "quali": "live_quali_predictions.json"}
SESSION_START = {"race": "race_start", "quali": "quali"}


class LRU:
    def __init__(self, size: int = 64):
        self.size = size
        self.data: OrderedDict = OrderedDict()
        self.lock = threading.Lock()

    def get(self, key):
        with self.lock:
            if key in self.data:
                self.data.move_to_end(key)
                return self.data[key]
        return None

    def put(self, key, value):
        with self.lock:
            self.data[key] = value
            self.data.move_to_end(key)
            while len(self.data) > self.size:
                self.data.popitem(last=False)
        return value


class Predictor:
    def __init__(self, store: DataStore, models_dir=None):
        self.store = store
        self.models_dir = models_dir or config.MODELS_DIR
        self.live: dict[str, Ensemble] = {}
        self.walkforward: dict[tuple[str, int], Ensemble | None] = {}
        self.metrics: dict = {}
        self.backtest: dict = {}
        self.frozen: dict = {}  # live pre-race predictions, saved until the lights go out
        self.frozen_quali: dict = {}  # live pre-qualifying predictions, saved until the session starts
        self.freeze_lock = threading.Lock()
        self.cache = LRU(128)
        self.hist_cache = LRU(24)
        self.reload_models()

    # ------------------------------------------------------------- models
    def reload_models(self) -> None:
        for task in ("quali", "race", "race_pre"):
            p = self.models_dir / f"{task}.npz"
            if p.exists():
                self.live[task] = Ensemble.load(p)
        self.walkforward = {}
        m = self.models_dir / "metrics.json"
        self.metrics = json.loads(m.read_text()) if m.exists() else {}
        b = self.models_dir / "backtest_predictions.json"
        self.backtest = json.loads(b.read_text()) if b.exists() else {}
        f = self.models_dir / SAVED_FILES["race"]
        self.frozen = json.loads(f.read_text()) if f.exists() else {}
        f = self.models_dir / SAVED_FILES["quali"]
        self.frozen_quali = json.loads(f.read_text()) if f.exists() else {}
        self.cache = LRU(128)

    # ------------------------------------ predictions made before a session
    def _saved(self, task: str) -> dict:
        return self.frozen_quali if task == "quali" else self.frozen

    def _freeze(self, task: str, season: int, rnd: int, out: dict) -> None:
        """Keep the latest live prediction for a race or qualifying session until the session
        starts; afterwards it is shown next to the result (sessions after the last walk-forward
        run have no backtest). Only written when the prediction itself changes, and never on a
        read-only deployment (there the GitHub Action saves it: python -m app.cli predict-next)."""
        if config.READ_ONLY:
            return
        start = parse_ts((self.store.race(season, rnd) or {}).get(SESSION_START[task]))
        if start is None or utcnow() >= start:
            return
        rows = out["drivers"]
        # saved under the backtest's names, so both are shown the same way: in qualifying, pole,
        # top three and Q3 play the parts of win, podium and points (and nobody retires)
        names = {"p_win": "p_pole", "p_podium": "p_top3", "p_points": "p_q3"} if task == "quali" else {}
        rec = {
            "season": season, "round": rnd, "circuit_id": out.get("circuit_id"), "mode": out["mode"],
            "made_at": utcnow().isoformat(),
            "drivers": [d["driver_id"] for d in rows], "constructors": [d["team"]["id"] for d in rows],
            **{k: [round(float(d.get(names.get(k, k), 0.0)), 4) for d in rows]
               for k in ("p_win", "p_podium", "p_points", "exp_pos", "p_dnf")},
        }
        saved = self._saved(task)
        key = f"{season}-{rnd}"
        old = saved.get(key)
        if old and {k: v for k, v in old.items() if k != "made_at"} == {k: v for k, v in rec.items() if k != "made_at"}:
            return  # same prediction: don't touch the file
        with self.freeze_lock:
            saved[key] = rec
            path = self.models_dir / SAVED_FILES[task]
            try:
                path.parent.mkdir(parents=True, exist_ok=True)
                tmp = path.with_suffix(".tmp")
                tmp.write_text(json.dumps(saved))
                tmp.replace(path)
            except OSError as exc:  # read-only filesystem somewhere unexpected: keep it in memory
                log.warning("could not save the %s prediction: %s", task, exc)

    def pre_race_record(self, task: str, season: int, rnd: int) -> tuple[dict | None, str | None]:
        """What the model said before a finished session: the walk-forward backtest when there
        is one, else the saved live prediction. Same shape either way, with `actual` filled in."""
        key = f"{season}-{rnd}"
        bt = self.backtest.get(task, {}).get(key)
        if bt:
            return bt, "backtest"
        fr = self._saved(task).get(key) if task in SAVED_FILES else None
        pos = self._actual(task, season, rnd) if fr else None
        if pos:
            return {**fr, "actual": [pos.get(d, -1) for d in fr["drivers"]]}, "live"
        return None, None

    def _actual(self, task: str, season: int, rnd: int) -> dict[str, int]:
        """Where each driver ended up in a session that has run: 0-based, -1 = not classified.
        Empty when there is no result yet."""
        st = self.store
        if task == "quali":
            q = st.qualifying[(st.qualifying["season"] == season) & (st.qualifying["round"] == rnd)]
            return {r.driver_id: int(r.position) - 1 for r in q.itertuples() if pd.notna(r.position)}
        res = st.results[(st.results["season"] == season) & (st.results["round"] == rnd)]
        return {r.driver_id: int(r.position_order) - 1 if r.classified else -1 for r in res.itertuples()}

    @property
    def ready(self) -> bool:
        return all(t in self.live for t in ("quali", "race", "race_pre"))

    def walkforward_model(self, task: str, season: int) -> Ensemble | None:
        """The walk-forward model for `season`, trained only on the seasons before it."""
        key = (task, season)
        if key not in self.walkforward:
            p = self.models_dir / "walkforward" / f"{task}_{season}.npz"
            self.walkforward[key] = Ensemble.load(p) if p.exists() else None
        return self.walkforward[key]

    def season_model(self, task: str, season: int) -> tuple[Ensemble, str]:
        """The walk-forward model for `season` (never saw that season), else the live model."""
        ens = self.walkforward_model(task, season)
        if ens is not None:
            return ens, (f"Played out by a version of the model trained only on {config.FIRST_SEASON} to {season - 1} "
                         f"races, so it never saw how {season} turned out.")
        return self.live[task], "Played out by the model trained on every race so far."

    # ------------------------------------------------------------ helpers
    def history(self, season: int, rnd: int) -> History:
        key = (self.store.version, season, rnd)
        h = self.hist_cache.get(key)
        if h is None:
            h = self.hist_cache.put(key, history_until(self.store, season, rnd))
        return h

    def n_rounds(self, season: int) -> int:
        races = self.store.season_races(season)
        return int(races["round"].max()) if not races.empty else 24

    def lineup(self, season: int, rnd: int) -> list[tuple[str, str]]:
        """Who is racing at (season, rnd): actual entrants if known, else the latest line-up."""
        st = self.store
        res = st.results[(st.results["season"] == season) & (st.results["round"] == rnd)]
        if not res.empty:
            return [(r.driver_id, r.constructor_id) for r in res.sort_values("position_order").itertuples()]
        q = st.qualifying[(st.qualifying["season"] == season) & (st.qualifying["round"] == rnd)]
        if not q.empty:
            return [(r.driver_id, r.constructor_id) for r in q.sort_values("position").itertuples()]
        prior = st.results[(st.results["season"] < season) | ((st.results["season"] == season) & (st.results["round"] < rnd))]
        last = prior.sort_values(["season", "round"]).iloc[-1]
        lr = prior[(prior["season"] == last["season"]) & (prior["round"] == last["round"])]
        return [(r.driver_id, r.constructor_id) for r in lr.sort_values("position_order").itertuples()]

    def team_colours(self, season: int) -> dict[str, str]:
        st = self.store
        out: dict[str, str] = {}
        if not st.openf1_drivers.empty:
            od = st.openf1_drivers[(st.openf1_drivers["season"] == season) & st.openf1_drivers["driver_id"].notna()]
            if not od.empty:
                res = st.results[st.results["season"] == season][["round", "driver_id", "constructor_id"]]
                q = st.qualifying[st.qualifying["season"] == season][["round", "driver_id", "constructor_id"]]
                both = pd.concat([res, q]).drop_duplicates(["round", "driver_id"])
                m = od.merge(both, on=["round", "driver_id"], how="inner")
                for cid, grp in m.groupby("constructor_id"):
                    col = grp["team_colour"].dropna()
                    if not col.empty:
                        out[cid] = str(col.mode().iloc[0])
        return out

    def driver_cards(self, season: int, entrants: list[tuple[str, str]]) -> list[dict]:
        st = self.store
        info = st.driver_info()
        names = st.constructor_names()
        colours = self.team_colours(season)
        numbers = {}
        res = st.results[st.results["season"] == season].sort_values("round")
        for r in res.itertuples():
            if pd.notna(r.number):
                numbers[r.driver_id] = int(r.number)
        heads = {}
        if not st.openf1_drivers.empty:
            od = st.openf1_drivers[st.openf1_drivers["driver_id"].notna()].sort_values(["season", "round"])
            for r in od.itertuples():
                if isinstance(r.headshot_url, str) and r.headshot_url:
                    heads[r.driver_id] = r.headshot_url
        cards = []
        for driver_id, cid in entrants:
            d = info.get(driver_id, {"driver_id": driver_id, "code": driver_id[:3].upper(), "name": driver_id,
                                     "given_name": "", "family_name": driver_id, "nationality": None, "number": None})
            cards.append({
                "driver_id": driver_id, "code": d["code"], "name": d["name"], "given_name": d["given_name"],
                "family_name": d["family_name"], "nationality": d["nationality"],
                "number": numbers.get(driver_id, d["number"]), "headshot": heads.get(driver_id),
                "team": {"id": cid, "name": names.get(cid, cid), "colour": "#" + colours.get(cid, fallback_colour(cid)),
                         "lineage": lineage_of(cid)},
            })
        return cards

    def event_meta(self, season: int, rnd: int) -> dict:
        race = self.store.race(season, rnd) or {}
        sessions = {k: race.get(k) for k in ("fp1", "fp2", "fp3", "sprint_quali", "sprint", "quali", "race_start")}
        return {
            "season": season, "round": rnd, "race_name": race.get("race_name"),
            "circuit_id": race.get("circuit_id"), "circuit_name": race.get("circuit_name"),
            "locality": race.get("locality"), "country": race.get("country"), "date": race.get("date"),
            "has_sprint": bool(race.get("has_sprint")), "n_rounds": self.n_rounds(season),
            "lat": race.get("lat"), "lng": race.get("lng"),
            "sessions": {k: (v if isinstance(v, str) else None) for k, v in sessions.items()},
        }

    # --------------------------------------------------------- qualifying
    def predict_quali(self, season: int, rnd: int) -> dict:
        key = ("quali", self.store.version, season, rnd)
        hit = self.cache.get(key)
        if hit:
            return hit
        st = self.store
        meta = self.event_meta(season, rnd)
        q_done = not st.qualifying[(st.qualifying["season"] == season) & (st.qualifying["round"] == rnd)].empty
        if q_done:
            # The odds from before the session, never the live model's: it may have been retrained on it.
            record, kind = self.pre_race_record("quali", season, rnd)
            if record is None:
                record = self._quali_walkforward(season, rnd, meta["circuit_id"])
            if record:
                out = self._from_backtest(record, meta, "quali")
                out["mode"] = "completed"
                if kind == "live":
                    out["model"] = {"task": "quali", "out_of_sample": True,
                                    "note": "These are the odds published before qualifying started"}
                return self.cache.put(key, out)
        entrants = self.lineup(season, rnd)
        wk = weekend_info(st, season, rnd, "quali")
        ens = self.live["quali"]
        summ, scores = self._quali_odds(ens, season, rnd, meta["circuit_id"], entrants, wk)
        cards = self.driver_cards(season, entrants)
        rows = []
        for i, c in enumerate(cards):
            fp = wk.fp.get(c["driver_id"])
            rows.append({**c,
                         "p_pole": float(summ["p_win"][i]), "p_front_row": float(summ["dist"][i, :2].sum()),
                         "p_top3": float(summ["p_podium"][i]), "p_q3": float(summ["dist"][i, :10].sum()),
                         "p_q2": float(summ["dist"][i, :15].sum()), "exp_pos": float(summ["exp_pos"][i]),
                         "dist": [round(float(v), 4) for v in summ["dist"][i]],
                         "fp_gap_pct": round(fp[0], 3) if fp else None,
                         "fp_long_gap_pct": round(fp[1], 3) if fp and fp[1] is not None else None,
                         "score": float(scores[i])})
        rows.sort(key=lambda r: r["exp_pos"])
        out = {**meta, "mode": "practice" if wk.fp else "pre_weekend", "drivers": rows,
               "practice_sessions": sorted(st.fp_pace[(st.fp_pace["season"] == season) & (st.fp_pace["round"] == rnd)]
                                           ["session"].unique().tolist()) if not st.fp_pace.empty else [],
               "model": self._model_info(ens), "samples": config.RACE_SAMPLES,
               "generated_at": utcnow().isoformat()}
        if not q_done:
            self._freeze("quali", season, rnd, out)
        return self.cache.put(key, out)

    def _quali_odds(self, ens: Ensemble, season: int, rnd: int, circuit_id: str,
                    entrants: list[tuple[str, str]], wk: Weekend) -> tuple[dict, np.ndarray]:
        """Play out qualifying with `ens`: the sampled summary, and each driver's rating."""
        X = task_features(self.history(season, rnd), season, rnd, self.n_rounds(season), circuit_id, entrants,
                          "quali", wk)
        pred = ens.predict(X, [e[0] for e in entrants])
        rng = np.random.default_rng(season * 100 + rnd)
        pos, dnf = sample_positions(pred.score, pred.win, None, config.RACE_SAMPLES, rng)
        return summarize(pos, dnf, RACE_POINTS), pred.score

    def _quali_walkforward(self, season: int, rnd: int, circuit_id: str) -> dict | None:
        """A finished qualifying with no backtest and nothing saved before it (it ran after the last
        full training run): the odds from the walk-forward model for that season, which never saw
        any of it, from what was known before the session. Same shape as a backtest record."""
        ens = self.walkforward_model("quali", season)
        pos = self._actual("quali", season, rnd)
        if ens is None or len(pos) < 2:
            return None
        st = self.store
        q = st.qualifying[(st.qualifying["season"] == season) & (st.qualifying["round"] == rnd)]
        entrants = [(r.driver_id, r.constructor_id) for r in q.sort_values("position").itertuples()
                    if r.driver_id in pos]
        summ, _ = self._quali_odds(ens, season, rnd, circuit_id, entrants, weekend_info(st, season, rnd, "quali"))

        def r4(v):
            return [round(float(x), 4) for x in v]

        return {"season": season, "round": rnd, "circuit_id": circuit_id,
                "drivers": [e[0] for e in entrants], "constructors": [e[1] for e in entrants],
                "p_win": r4(summ["p_win"]), "p_podium": r4(summ["p_podium"]), "p_points": r4(summ["p_points"]),
                "exp_pos": r4(summ["exp_pos"]), "p_dnf": r4(summ["p_dnf"]),
                "actual": [pos[e[0]] for e in entrants]}

    # --------------------------------------------------------------- race
    def predict_race(self, season: int, rnd: int, explain: bool = True) -> dict:
        key = ("race", self.store.version, season, rnd, explain)
        hit = self.cache.get(key)
        if hit:
            return hit
        st = self.store
        meta = self.event_meta(season, rnd)
        if st.has_results(season, rnd):
            record, kind = self.pre_race_record("race", season, rnd)
            if record:
                out = self._from_backtest(record, meta, "race")
                out["mode"] = "completed"
                if kind == "live":
                    out["model"] = {"task": "race", "out_of_sample": True,
                                    "note": "These are the odds published before the race started"}
                return self.cache.put(key, out)

        entrants = self.lineup(season, rnd)
        ids = [e[0] for e in entrants]
        hist = self.history(season, rnd)
        nr = self.n_rounds(season)
        q_done = not st.qualifying[(st.qualifying["season"] == season) & (st.qualifying["round"] == rnd)].empty
        rng = np.random.default_rng(season * 1000 + rnd)
        if q_done:
            mode = "post_quali"
            ens = self.live["race"]
            wk = weekend_info(st, season, rnd, "race", include_grid=True)
            X = task_features(hist, season, rnd, nr, meta["circuit_id"], entrants, "race", wk)
            grid = [wk.grid.get(d) for d in ids]
        else:
            # Before qualifying: the pre-qualifying race model, which uses everything known so far
            # (form, lap-time pace, practice, a sprint if it ran first). In the walk-forward backtest
            # it beat simulating qualifying first and racing from each sampled grid. The qualifying
            # model still gives each driver's likely grid slot.
            mode = "pre_quali"
            ens = self.live["race_pre"]
            wkq = weekend_info(st, season, rnd, "quali")
            Xq = task_features(hist, season, rnd, nr, meta["circuit_id"], entrants, "quali", wkq)
            qp = self.live["quali"].predict(Xq, ids)
            grids, _ = sample_positions(qp.score, qp.win, None, 256, rng)  # 0-based slots
            exp_grid = (grids + 1).mean(0)
            X = task_features(hist, season, rnd, nr, meta["circuit_id"], entrants, "race_pre", wkq)
            grid = [None] * len(ids)
        pred = ens.predict(X, ids)
        scores = pred.score
        pos, dnf = sample_positions(pred.score, pred.win, pred.dnf, config.RACE_SAMPLES, rng)
        summ = summarize(pos, dnf, RACE_POINTS)
        cards = self.driver_cards(season, entrants)
        factors = self.explain(ens, X, ids) if explain else None
        rows = []
        for i, c in enumerate(cards):
            row = {**c, **self._probs_row(summ, i), "grid": grid[i], "score": float(scores[i])}
            if mode == "pre_quali":
                row["exp_grid"] = float(exp_grid[i])
            if factors is not None:
                row["factors"] = factors[i]
            rows.append(row)
        rows.sort(key=lambda r: (-r["p_win"], r["exp_pos"]))
        out = {**meta, "mode": mode, "drivers": rows, "model": self._model_info(ens),
               "samples": int(len(pos)), "generated_at": utcnow().isoformat()}
        if not st.has_results(season, rnd):
            self._freeze("race", season, rnd, out)
        return self.cache.put(key, out)

    def predict_custom(self, season: int, circuit_id: str, grid: dict[str, int], rnd: int | None = None,
                       chaos: float = 1.0, explain: bool = True) -> dict:
        """Grid Lab: the race model on any grid you like (grid slot 0 = pit-lane start)."""
        st = self.store
        latest = st.latest_completed()
        nxt = st.next_race()
        if rnd is None:
            match = st.races[(st.races["season"] == season) & (st.races["circuit_id"] == circuit_id)]
            rnd = int(match["round"].iloc[0]) if not match.empty else (nxt["round"] if nxt else latest["round"] + 1)
        # use the most recent form we have (as of the next race), even for circuits earlier in the year
        as_of = (nxt["season"], nxt["round"]) if nxt else (latest["season"], latest["round"] + 1)
        hist = self.history(*as_of)
        entrants = [e for e in self.lineup(*as_of) if e[0] in grid]
        ids = [e[0] for e in entrants]
        wk = Weekend(grid={d: int(grid[d]) for d in ids})
        if st.has_results(as_of[0], as_of[1]) is False and (as_of[0], as_of[1]) == (season, rnd):
            real = weekend_info(st, season, rnd, "race")
            wk.fp, wk.sprint_pos = real.fp, real.sprint_pos
        # The grid you set is only where the cars start: it doesn't make a car faster. How quick each
        # car is over a lap still comes from its pace (the qualifying model at this circuit), so a slow
        # car put on pole is a slow car on pole, not one that out-qualified everybody.
        wk.quali_pos, wk.quali_gap = self.expected_quali(hist, as_of, circuit_id, entrants, wk)
        # form and season context are "now"; only the circuit is the one picked
        X = task_features(hist, as_of[0], as_of[1], self.n_rounds(as_of[0]), circuit_id, entrants, "race", wk)
        ens = self.live["race"]
        pred = ens.predict(X, ids)
        scores = pred.score
        chaos = float(min(max(chaos, 0.5), 3.0))
        seed = int.from_bytes(repr((circuit_id, sorted(grid.items()), chaos)).encode()[-8:], "little") % (2 ** 32)
        rng = np.random.default_rng(seed)
        pos, dnf = sample_positions(pred.score / chaos, pred.win / chaos,
                                    np.clip(pred.dnf * (1 + (chaos - 1) * 0.6), 0, 0.9), config.RACE_SAMPLES, rng)
        summ = summarize(pos, dnf, RACE_POINTS)
        cards = self.driver_cards(as_of[0], entrants)
        factors = self.explain(ens, X, ids) if explain else None
        rows = []
        for i, c in enumerate(cards):
            row = {**c, **self._probs_row(summ, i), "grid": int(grid[c["driver_id"]]), "score": float(scores[i])}
            if factors is not None:
                row["factors"] = factors[i]
            rows.append(row)
        rows.sort(key=lambda r: (-r["p_win"], r["exp_pos"]))
        race = st.races[st.races["circuit_id"] == circuit_id].sort_values(["season", "round"])
        circuit = race.iloc[-1].to_dict() if not race.empty else {}
        return {"season": as_of[0], "round": rnd, "circuit_id": circuit_id,
                "circuit_name": circuit.get("circuit_name"), "race_name": circuit.get("race_name"),
                "locality": circuit.get("locality"), "country": circuit.get("country"),
                "mode": "custom", "chaos": chaos, "drivers": rows, "model": self._model_info(ens),
                "samples": int(len(pos)), "form_as_of": {"season": as_of[0], "round": as_of[1]},
                "generated_at": utcnow().isoformat()}

    def expected_quali(self, hist: History, as_of: tuple[int, int], circuit_id: str,
                       entrants: list[tuple[str, str]], wk: Weekend) -> tuple[dict, dict]:
        """Where each car would qualify on pace at `circuit_id`, and its likely gap to pole there.

        Positions: the qualifying model's expected order. Gaps: the typical gap to pole for that
        position in the last two seasons (the qualifying model ranks, it doesn't time laps)."""
        ids = [e[0] for e in entrants]
        Xq = task_features(hist, as_of[0], as_of[1], self.n_rounds(as_of[0]), circuit_id, entrants, "quali",
                           Weekend(fp=wk.fp, sprint_pos=wk.sprint_pos))
        qp = self.live["quali"].predict(Xq, ids)
        pos, _ = sample_positions(qp.score, qp.win, None, 2000, np.random.default_rng(7))
        order = np.argsort(pos.mean(0), kind="stable")  # expected qualifying order, quickest first
        gaps = self.typical_quali_gaps()
        quali_pos, quali_gap = {}, {}
        for place, i in enumerate(order):
            quali_pos[ids[i]] = place + 1
            quali_gap[ids[i]] = float(gaps[min(place, len(gaps) - 1)])
        return quali_pos, quali_gap

    def typical_quali_gaps(self) -> np.ndarray:
        """Median gap to pole (%) for each qualifying position over the last two seasons."""
        key = ("quali_gaps", self.store.version)
        hit = self.cache.get(key)
        if hit is not None:
            return hit
        q = self.store.qualifying
        recent = q[q["season"] >= q["season"].max() - 1].copy()
        recent["best"] = recent[["q1_ms", "q2_ms", "q3_ms"]].min(axis=1)
        recent = recent[recent["best"].notna() & recent["position"].notna()]
        recent["gap"] = (recent["best"] / recent.groupby(["season", "round"])["best"].transform("min") - 1) * 100
        by_pos = recent.groupby("position")["gap"].median().sort_index()
        gaps = np.maximum.accumulate(by_pos.to_numpy()) if not by_pos.empty else np.linspace(0, 2.5, 24)
        return self.cache.put(key, gaps)

    # -------------------------------------------------------- explanation
    def explain(self, ens: Ensemble, X: np.ndarray, ids: list[str]) -> list[list[dict]]:
        """Per driver: how much each group of features moves them up (+) or down (-), measured by
        swapping that group for the field average and seeing how the driver's rating changes."""
        names = ens.features
        groups = [(g, [names.index(c) for c in cols if c in names]) for g, cols in FEATURE_GROUPS.items()]
        groups = [(g, ci) for g, ci in groups if ci]
        attr = ens.attributions(X, ids, [ci for _, ci in groups])
        out = []
        for i in range(len(ids)):
            rows = [{"factor": g, "value": round(float(attr[i, j]), 4)} for j, (g, _) in enumerate(groups)]
            rows.sort(key=lambda r: -abs(r["value"]))
            out.append(rows)
        return out

    # ------------------------------------------------------------ helpers
    @staticmethod
    def _probs_row(summ: dict, i: int) -> dict:
        return {
            "p_win": float(summ["p_win"][i]), "p_podium": float(summ["p_podium"][i]),
            "p_points": float(summ["p_points"][i]), "p_dnf": float(summ["p_dnf"][i]),
            "exp_pos": float(summ["exp_pos"][i]), "exp_points": float(summ["exp_points"][i]),
            "dist": [round(float(v), 4) for v in summ["dist"][i]],
        }

    def _model_info(self, ens: Ensemble) -> dict:
        info = ens.info or {}
        return {"task": ens.task, "trained_through": info.get("trained_through"), "seeds": len(ens.models),
                "temperature": round(ens.temperature, 3), "features": len(ens.features)}

    def _from_backtest(self, bt: dict, meta: dict, task: str) -> dict:
        season, rnd = bt["season"], bt["round"]
        entrants = list(zip(bt["drivers"], bt["constructors"]))
        cards = self.driver_cards(season, entrants)
        st = self.store
        res = st.results[(st.results["season"] == season) & (st.results["round"] == rnd)]
        grid = dict(zip(res["driver_id"], res["grid"]))
        status = dict(zip(res["driver_id"], res["status"]))
        rows = []
        for i, c in enumerate(cards):
            actual = bt["actual"][i]
            row = {**c, "p_win": bt["p_win"][i], "p_podium": bt["p_podium"][i], "p_points": bt["p_points"][i],
                   "exp_pos": bt["exp_pos"][i], "p_dnf": bt["p_dnf"][i],
                   "actual_pos": actual + 1 if actual >= 0 else None,
                   "actual_status": status.get(c["driver_id"]) if task == "race" else None,
                   "grid": int(grid[c["driver_id"]]) if task == "race" and c["driver_id"] in grid and pd.notna(grid[c["driver_id"]]) else None}
            if task == "quali":
                row["p_pole"] = row.pop("p_win")
                row["p_top3"] = row.pop("p_podium")
                row["p_q3"] = row.pop("p_points")
            rows.append(row)
        key = "p_win" if task == "race" else "p_pole"
        rows.sort(key=lambda r: -r[key])
        model_season = f"They come from a version of the model that had never seen a {season} result"
        return {**meta, "drivers": rows, "model": {"task": task, "note": model_season, "out_of_sample": True},
                "generated_at": utcnow().isoformat()}

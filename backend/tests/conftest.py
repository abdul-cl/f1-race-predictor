"""Shared fixtures: a small synthetic championship (no network, no real data files)."""

from __future__ import annotations

import sys
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.store import DataStore  # noqa: E402

TEAMS = {"alpha": ["a1", "a2"], "bravo": ["b1", "b2"], "charlie": ["c1", "c2"], "delta": ["d1", "d2"]}
STRENGTH = {"alpha": 2.0, "bravo": 1.2, "charlie": 0.5, "delta": 0.0}
SEASONS = [2027, 2028, 2029]
ROUNDS = 6
CIRCUITS = ["north", "south", "east", "west", "harbour", "desert"]
POINTS = [25, 18, 15, 12, 10, 8, 6, 4, 2, 1]


def make_store(tmp_path: Path, upcoming_last: int = 1, seed: int = 3) -> DataStore:
    """3 seasons x 6 rounds x 8 drivers. The last `upcoming_last` rounds of the final season have no results."""
    rng = np.random.default_rng(seed)
    races, results, quali = [], [], []
    for season in SEASONS:
        for rnd in range(1, ROUNDS + 1):
            date = f"{season}-0{min(rnd + 2, 9)}-1{rnd % 9}"
            races.append({
                "season": season, "round": rnd, "race_name": f"{CIRCUITS[rnd - 1].title()} Grand Prix",
                "circuit_id": CIRCUITS[rnd - 1], "circuit_name": f"{CIRCUITS[rnd - 1].title()} Circuit",
                "locality": "Town", "country": "Land", "lat": 0.0, "lng": 0.0, "date": date,
                "race_start": f"{date}T13:00:00Z", "fp1": f"{date}T09:00:00Z", "fp2": None, "fp3": None,
                "quali": f"{date}T11:00:00Z", "sprint": None, "sprint_quali": None, "has_sprint": False,
            })
            if season == SEASONS[-1] and rnd > ROUNDS - upcoming_last:
                continue
            drivers = [(d, t) for t, ds in TEAMS.items() for d in ds]
            pace = {d: STRENGTH[t] + (0.4 if d.endswith("1") else 0.0) + rng.normal(0, 0.5) for d, t in drivers}
            q_order = sorted(drivers, key=lambda x: -pace[x[0]])
            for pos, (d, t) in enumerate(q_order, 1):
                quali.append({"season": season, "round": rnd, "driver_id": d, "constructor_id": t,
                              "number": 10 + len(d), "position": pos, "q1_ms": 80000.0 + pos * 100,
                              "q2_ms": None, "q3_ms": None})
            race_pace = {d: pace[d] + rng.normal(0, 0.6) for d, _ in drivers}
            dnf = {d: rng.random() < 0.08 for d, _ in drivers}
            finish = sorted(drivers, key=lambda x: (dnf[x[0]], -race_pace[x[0]]))
            grid = {d: i for i, (d, _) in enumerate(q_order, 1)}
            for pos, (d, t) in enumerate(finish, 1):
                classified = not dnf[d]
                results.append({
                    "season": season, "round": rnd, "driver_id": d, "constructor_id": t, "number": 10 + len(d),
                    "grid": grid[d], "position_order": pos, "position_text": str(pos) if classified else "R",
                    "classified": classified, "points": float(POINTS[pos - 1]) if classified and pos <= 10 else 0.0,
                    "laps": 50 if classified else 20, "status": "Finished" if classified else "Engine",
                    "time_ms": None, "fastest_lap_rank": None, "fastest_lap_ms": None,
                })
    store = DataStore(snapshot_dir=tmp_path / "snapshot")
    store.races = pd.DataFrame(races)
    store.results = pd.DataFrame(results)
    store.qualifying = pd.DataFrame(quali)
    store.sprints = pd.DataFrame(columns=["season", "round", "driver_id", "constructor_id", "grid", "position_order",
                                          "position_text", "classified", "points", "status"])
    store.drivers = pd.DataFrame([{"driver_id": d, "code": d.upper(), "permanent_number": 10 + i,
                                   "given_name": "Test", "family_name": d.upper(), "dob": None,
                                   "nationality": "Nowhere"} for i, d in enumerate(sum(TEAMS.values(), []))])
    store.constructors = pd.DataFrame([{"constructor_id": t, "constructor_name": t.title(),
                                        "constructor_nationality": None} for t in TEAMS])
    store.fp_pace = pd.DataFrame(columns=["season", "round", "session", "session_start", "driver_id", "number",
                                          "best_s", "long_run_s", "laps"])
    store.openf1_drivers = pd.DataFrame(columns=["season", "round", "driver_id", "number", "acronym", "full_name",
                                                 "team_name", "team_colour", "headshot_url"])
    store._normalize()
    store.meta = {"last_refresh": "2027-01-01T00:00:00+00:00"}
    store.version = 1
    return store


@pytest.fixture
def store(tmp_path):
    return make_store(tmp_path)


@pytest.fixture(scope="session")
def trained(tmp_path_factory):
    """Tiny live models trained on the synthetic data (a few seconds)."""
    from app.features import build_samples
    from app.ml.train import TrainConfig, fit_ensemble

    tmp = tmp_path_factory.mktemp("models")
    st = make_store(tmp)
    samples = build_samples(st)
    cfg = TrainConfig(epochs=40, d_model=8, patience=15, val_every=4)
    for task in ("quali", "race", "race_pre"):
        fit_ensemble(samples[task], task, cfg, seeds=1, info={"trained_through": [2029, 5]}).save(tmp / f"{task}.pt")
    return tmp

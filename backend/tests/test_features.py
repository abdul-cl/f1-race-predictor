import numpy as np

from app.features import TASK_FEATURES, build_samples, history_until, race_pace_times, relative_gaps, task_features


def test_samples_have_expected_shapes(store):
    samples = build_samples(store)
    assert len(samples["race"]) == 17  # 3 x 6 rounds, last one not raced yet
    for task, rows in samples.items():
        for s in rows:
            assert s.X.shape == (len(s.driver_ids), len(TASK_FEATURES[task]))
            assert np.isfinite(s.X).all()


def test_features_never_see_the_future(store):
    """Changing a later race must not change the features of any earlier race."""
    before = build_samples(store)
    res = store.results
    last = res[(res["season"] == 2029) & (res["round"] == 5)].index
    store.results.loc[last, "position_order"] = store.results.loc[last, "position_order"].to_numpy()[::-1]
    store.results.loc[last, "points"] = 25.0
    after = build_samples(store)
    for task in ("quali", "race", "race_pre"):
        for a, b in zip(before[task], after[task]):
            if (a.season, a.round) < (2029, 5):
                np.testing.assert_array_equal(a.X, b.X)
            if (a.season, a.round) == (2029, 5):
                # its own result isn't a feature either (rows are listed in finishing order, so align by driver)
                rows_a = {d: a.X[i] for i, d in enumerate(a.driver_ids)}
                rows_b = {d: b.X[i] for i, d in enumerate(b.driver_ids)}
                assert rows_a.keys() == rows_b.keys()
                for d in rows_a:
                    np.testing.assert_array_equal(rows_a[d], rows_b[d])


def test_history_until_matches_training_walk(store):
    samples = build_samples(store)
    target = next(s for s in samples["race_pre"] if (s.season, s.round) == (2029, 3))
    hist = history_until(store, 2029, 3)
    entrants = list(zip(target.driver_ids, target.constructor_ids))
    X = task_features(hist, 2029, 3, 6, target.circuit_id, entrants, "race_pre")
    np.testing.assert_allclose(X, target.X, rtol=1e-6)


def test_strong_team_looks_strong(store):
    hist = history_until(store, 2029, 6)
    entrants = [("a1", "alpha"), ("d2", "delta")]
    X = task_features(hist, 2029, 6, 6, "desert", entrants, "race_pre")
    i = TASK_FEATURES["race_pre"].index("t_race_form")
    assert X[0, i] < X[1, i]  # lower normalised finish = better


def test_lap_time_pace_ignores_how_spread_out_the_field_is():
    dry = {"a": 80.0, "b": 80.4, "c": 80.8, "d": 81.2, "e": 81.6, "f": 82.0}
    wet = {k: 95.0 + (v - 80.0) * 3 for k, v in dry.items()}  # rain: everyone three times further apart
    a, b = relative_gaps(dry), relative_gaps(wet)
    assert a["a"] == 0.0
    for k in dry:
        assert abs(a[k] - b[k]) < 1e-9
    assert relative_gaps({"a": 80.0, "b": 81.0}) == {}  # too few cars to say anything


def test_lapped_cars_count_as_slower_and_retirements_dont_count():
    starters = [
        {"driver_id": "w", "classified": True, "position_order": 1, "laps": 50, "time_ms": 5_000_000.0},
        {"driver_id": "s", "classified": True, "position_order": 2, "laps": 50, "time_ms": 5_010_000.0},
        {"driver_id": "l", "classified": True, "position_order": 3, "laps": 49, "time_ms": None},
        {"driver_id": "x", "classified": False, "position_order": 4, "laps": 12, "time_ms": None},
    ]
    t = race_pace_times(starters)
    assert t["w"] < t["s"] < t["l"]
    assert "x" not in t


def test_fast_car_has_the_better_lap_time_pace(store):
    hist = history_until(store, 2029, 6)
    X = task_features(hist, 2029, 6, 6, "desert", [("a1", "alpha"), ("d2", "delta")], "race_pre")
    i = TASK_FEATURES["race_pre"].index("t_qpace_rel")
    assert X[0, i] == 0.0 < X[1, i]  # alpha is the quickest car in this field


def test_fia_team_names_map_to_the_right_team():
    from app.sources.fia import team_lineage

    assert team_lineage("Visa Cash App Racing Bulls") == "faenza"  # not Red Bull
    assert team_lineage("ORACLE RED BULL RACING") == "red_bull"
    assert team_lineage("Stake F1 Team KICK Sauber") == "hinwil"
    assert team_lineage("Audi F1 Team") == "hinwil"
    assert team_lineage("ATLASSIAN WILLIAMS RACING") == "williams"
    assert team_lineage("Mercedes-AMG PETRONAS F1 Team") == "mercedes"
    assert team_lineage("Updated component Primary reason for update") is None


def test_upgrade_inputs_follow_the_fia_table(store):
    import pandas as pd

    from app.features import UPGRADE_FEATURES, Weekend, team_upgrades, upgrade_features

    store.upgrades = pd.DataFrame([
        {"season": 2029, "round": 4, "lineage": "alpha", "parts": 2, "performance": 2, "circuit": 0, "reliability": 0},
        {"season": 2029, "round": 5, "lineage": "alpha", "parts": 3, "performance": 1, "circuit": 2, "reliability": 0},
        {"season": 2029, "round": 5, "lineage": "delta", "parts": 6, "performance": 5, "circuit": 1, "reliability": 0},
    ])
    up = team_upgrades(store, 2029, 5)
    assert up["delta"] == (5, 6, 0) and up["alpha"] == (1, 3, 2)  # alpha brought 2 speed parts the race before
    X = upgrade_features([("a1", "alpha"), ("d1", "delta"), ("c1", "charlie")], Weekend(upgrades=up))
    assert X.shape == (3, len(UPGRADE_FEATURES))
    assert X[1, 0] > X[0, 0] > X[2, 0] == 0  # delta brought the most speed parts, charlie none
    assert (X[:, -1] == 1).all()  # there is a document for this weekend
    assert team_upgrades(store, 2029, 3) is None  # no document: unknown, not "no upgrades"


_TEAMS = {"a1": "alpha", "a2": "alpha", "b1": "bravo", "b2": "bravo", "c1": "charlie", "c2": "charlie",
          "d1": "delta", "d2": "delta"}


def _event(rnd, quali_s, practice=None):
    from app.features import EventResult

    order = sorted(quali_s, key=quali_s.get)
    quali = [{"driver_id": d, "constructor_id": _TEAMS[d], "position": i + 1, "best_ms": quali_s[d] * 1000}
             for i, d in enumerate(order)]
    race = [{"driver_id": d, "constructor_id": _TEAMS[d], "grid": i + 1, "position_order": i + 1, "classified": True,
             "points": 0.0, "laps": 50, "time_ms": None, "fl_ms": None} for i, d in enumerate(order)]
    return EventResult(2030, rnd, "ring", race, quali, [], practice or {})


def test_a_sudden_step_forward_shows_up_straight_away():
    from app.features import History

    h = History()
    usual = {"a1": 80.8, "a2": 80.9, "b1": 80.0, "b2": 80.1, "c1": 80.4, "c2": 80.5, "d1": 81.0, "d2": 81.1}
    for rnd in range(1, 6):
        h.update(_event(rnd, usual))
    h.update(_event(6, dict(usual, a1=79.9, a2=80.0)))  # alpha's upgrade: from the back to pole
    ents = list(_TEAMS.items())
    X = task_features(h, 2030, 7, 10, "ring", ents, "quali")
    names = TASK_FEATURES["quali"]
    step, last = X[:, names.index("t_qpace_step")], X[:, names.index("t_qpace_last_rel")]
    a = [d for d, _ in ents].index("a1")
    assert last[a] == 0.0  # the quickest car at the latest race
    assert step[a] == step.min() < -0.3  # the biggest step forward in the field


def test_practice_is_read_the_way_each_team_practises():
    from app.features import History, Weekend

    h = History()
    quali = {"a1": 80.0, "a2": 80.2, "b1": 80.05, "b2": 80.25, "c1": 80.5, "c2": 80.6, "d1": 81.0, "d2": 81.1}
    sandbag = {"a1": 1.0, "a2": 1.2, "b1": 0.0, "b2": 0.2, "c1": 1.3, "c2": 1.4, "d1": 2.0, "d2": 2.1}
    for rnd in range(1, 5):  # alpha always looks a median gap slower on Friday than it qualifies
        h.update(_event(rnd, quali, practice=sandbag))
    ents = list(_TEAMS.items())
    wk = Weekend(fp_rel=dict(sandbag))
    X = task_features(h, 2030, 5, 10, "ring", ents, "quali", wk)
    adj = X[:, TASK_FEATURES["quali"].index("fp_adj_rel")]
    a = [d for d, _ in ents].index("a1")
    assert adj[a] < 0.7  # well under the 1.0 it shows on the timesheet

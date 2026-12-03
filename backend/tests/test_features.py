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

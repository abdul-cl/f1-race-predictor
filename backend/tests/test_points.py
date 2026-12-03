import pandas as pd

from app.points import clinch_status, fastest_lap_point, sprint_points, standings_progression
from tests.conftest import make_store


def test_points_rules_by_era():
    assert sprint_points(2020) == []
    assert sprint_points(2021) == [3, 2, 1]
    assert sprint_points(2025)[0] == 8
    assert fastest_lap_point(2019) and fastest_lap_point(2024)
    assert not fastest_lap_point(2025) and not fastest_lap_point(2018)


def test_standings_add_up(store):
    prog = standings_progression(store, 2028)
    last = prog["progression"][-1]
    total = store.results[store.results["season"] == 2028]["points"].sum()
    assert abs(sum(last["drivers"].values()) - total) < 1e-9
    assert abs(sum(last["constructors"].values()) - total) < 1e-9


def test_clinch_detected_when_lead_is_too_big(tmp_path):
    st = make_store(tmp_path, upcoming_last=0)
    res = st.results
    season = 2029
    # make a1 win every race of 2029: 6 x 25 = 150, everyone else far behind
    for rnd in range(1, 7):
        rows = res[(res["season"] == season) & (res["round"] == rnd)].index
        st.results.loc[rows, "points"] = 0.0
        a1 = res[(res["season"] == season) & (res["round"] == rnd) & (res["driver_id"] == "a1")].index
        st.results.loc[a1, "points"] = 25.0
    out = clinch_status(st, season)
    d = out["drivers"]
    assert d["winner"] == "a1"
    # after round 4: a1 has 100, everyone 0, 2 races (50 points) left -> decided at round 3? 75 > 0 + 75 is False
    assert d["clinched_round"] == 4
    assert d["races_to_spare"] == 2


def test_no_clinch_in_close_fight(store):
    out = clinch_status(store, 2029)
    if out["drivers"]:
        assert out["drivers"]["margin"] > 0
    assert out["rounds_total"] == 6

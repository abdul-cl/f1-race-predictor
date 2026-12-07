import numpy as np
import pytest
from fastapi.testclient import TestClient

from app.main import build_app
from app.predictor import Predictor
from app.simulate import simulate_season
from tests.conftest import make_store


@pytest.fixture
def client(tmp_path, trained):
    st = make_store(tmp_path)
    pred = Predictor(st, models_dir=trained)
    app = build_app(st, pred, background=False)
    with TestClient(app) as c:
        yield c


def test_health_and_seasons(client):
    h = client.get("/api/health").json()
    assert h["status"] == "ok" and h["models_ready"]
    s = client.get("/api/seasons").json()
    assert s["seasons"] == [2027, 2028, 2029]


def test_next_race_prediction_pre_quali_and_probabilities(client):
    nxt = client.get("/api/next").json()["next"]
    assert (nxt["season"], nxt["round"]) == (2029, 6)
    r = client.get("/api/race/2029/6").json()
    assert r["mode"] == "pre_quali"  # the synthetic final round has no qualifying yet
    assert r["model"]["task"] == "race_pre"  # the model graded as "race, before qualifying"
    n = len(r["drivers"])
    assert all(1 <= d["exp_grid"] <= n for d in r["drivers"])  # likely grid from the qualifying model
    assert all(d["factors"] for d in r["drivers"])  # explanations before qualifying too
    p_win = sum(d["p_win"] for d in r["drivers"])
    assert abs(p_win - 1) < 1e-6
    assert all(len(d["dist"]) == len(r["drivers"]) for d in r["drivers"])
    q = client.get("/api/quali/2029/6").json()
    assert abs(sum(d["p_pole"] for d in q["drivers"]) - 1) < 1e-6


def _grid_only_model(pred):
    """Hand-set weights (served by the NumPy model): the score depends only on the grid slot."""
    from app.features import TASK_FEATURES

    ens = pred.live["race"]
    gi = TASK_FEATURES["race"].index("grid_norm")
    for m in ens.models:
        for k in ("head.3.weight", "head.3.bias", "wide.weight", "wide.bias"):
            m.p[k][...] = 0.0
        m.p["wide.weight"][0, gi] = -4.0
        m.p["wide.weight"][1, gi] = -4.0
    ens.temperature = ens.win_temperature = 1.0
    pred.cache = type(pred.cache)(128)


def test_grid_lab_takes_qualifying_pace_from_the_model_not_the_grid(client):
    from app.features import Weekend

    pred = client.app.state.predictor
    nxt = pred.store.next_race()
    as_of = (int(nxt["season"]), int(nxt["round"]))
    entrants = pred.lineup(*as_of)
    qpos, qgap = pred.expected_quali(pred.history(*as_of), as_of, "north", entrants, Weekend())
    assert sorted(qpos.values()) == list(range(1, len(entrants) + 1))
    order = sorted(qpos, key=qpos.get)
    assert qgap[order[0]] == 0.0
    assert all(qgap[a] <= qgap[b] for a, b in zip(order, order[1:]))  # further back, further off pole


def test_grid_lab_grid_does_not_make_a_car_faster(client):
    """Putting a slow car on pole must not tell the race model that it out-qualified everyone."""
    from app.features import TASK_FEATURES

    pred = client.app.state.predictor
    ens = pred.live["race"]
    qi = TASK_FEATURES["race"].index("q_gap")
    for m in ens.models:  # a race model that only looks at one-lap pace
        for k in ("head.3.weight", "head.3.bias", "wide.weight", "wide.bias"):
            m.p[k][...] = 0.0
        m.p["wide.weight"][0, qi] = -4.0
        m.p["wide.weight"][1, qi] = -4.0
    ens.temperature = ens.win_temperature = 1.0
    pred.cache = type(pred.cache)(128)
    ids = client.get("/api/grid-lab/options").json()["default_grid"]

    def favourite(order):
        grid = [{"driver_id": d, "position": i + 1} for i, d in enumerate(order)]
        r = client.post("/api/grid-lab", json={"circuit_id": "north", "grid": grid}).json()
        best = max(r["drivers"], key=lambda d: d["p_win"])
        assert best["p_win"] > 2 / len(r["drivers"])  # pace is known, so the odds aren't flat
        return best["driver_id"]

    assert favourite(ids) == favourite(ids[::-1])


def test_grid_lab_respects_the_grid(client):
    _grid_only_model(client.app.state.predictor)
    opts = client.get("/api/grid-lab/options").json()
    ids = opts["default_grid"]
    grid = [{"driver_id": d, "position": i + 1} for i, d in enumerate(ids)]
    a = client.post("/api/grid-lab", json={"circuit_id": "north", "grid": grid}).json()
    rev = [{"driver_id": d, "position": len(ids) - i} for i, d in enumerate(ids)]
    b = client.post("/api/grid-lab", json={"circuit_id": "north", "grid": rev}).json()
    pole_a = next(d for d in a["drivers"] if d["driver_id"] == ids[0])
    pole_b = next(d for d in b["drivers"] if d["driver_id"] == ids[0])
    assert pole_a["exp_pos"] < pole_b["exp_pos"]  # starting at the back hurts
    assert "factors" in a["drivers"][0]


def test_grid_lab_rejects_duplicate_slots(client):
    bad = [{"driver_id": "a1", "position": 1}, {"driver_id": "a2", "position": 1}]
    r = client.post("/api/grid-lab", json={"circuit_id": "north", "grid": bad})
    assert r.status_code == 422
    assert "same grid slot" in r.json()["detail"]


def test_championship_and_simulator(client):
    c = client.get("/api/championship/2028").json()
    assert c["standings"]["drivers"][0]["points"] >= c["standings"]["drivers"][1]["points"]
    live = client.get("/api/championship/2029").json()
    assert "clinch" in live
    opts = client.get("/api/simulate/options/2029").json()
    assert opts["last_completed_round"] == 5
    sim = client.post("/api/simulate", json={"season": 2029, "from_round": 3, "n_sims": 2000}).json()
    assert abs(sum(d["p_title"] for d in sim["drivers"]) - 1) < 1e-6
    assert abs(sum(t["p_title"] for t in sim["constructors"]) - 1) < 1e-6
    assert sim["from_round"] == 3 and len(sim["simulated_races"]) == 4


def test_simulator_from_the_end_returns_the_real_champion(tmp_path, trained):
    st = make_store(tmp_path, upcoming_last=0)
    pred = Predictor(st, models_dir=trained)
    sim = simulate_season(pred, 2028, from_round=6, n_sims=1000)
    assert sim["actual"] is not None
    assert len(sim["simulated_races"]) == 1
    # one race left: whoever leads on points going into it is the favourite
    leader = max(sim["drivers"], key=lambda d: d["points_now"])
    assert sim["drivers"][0]["driver_id"] == leader["driver_id"]
    assert all(d["pct"][0] >= d["points_now"] for d in sim["drivers"])  # points never go down


def test_alternative_points_system(client):
    sim = client.post("/api/simulate", json={"season": 2028, "from_round": 1, "n_sims": 1000,
                                             "points_system": "winner_takes_all"}).json()
    assert sim["points_system"] == "winner_takes_all"
    assert all(d["pct"][4] <= 6 for d in sim["drivers"])  # at most 6 wins in 6 races
    bad = client.post("/api/simulate", json={"season": 2028, "points_system": "nonsense"})
    assert bad.status_code == 422


def test_drivers_and_overview(client):
    d = client.get("/api/drivers/2029").json()
    assert len(d["drivers"]) == 8
    assert d["power_ranking"] is not None
    o = client.get("/api/overview").json()
    assert o["next"]["round"] == 6
    assert o["last"]["round"] == 5


def test_pre_race_prediction_is_kept_after_the_race(tmp_path, trained):
    """A prediction made before the race is shown next to the result once the race is run."""
    import shutil

    models = tmp_path / "models"
    shutil.copytree(trained, models)
    st = make_store(tmp_path)  # round 6 of 2029 not raced yet (its date is in the future)
    pred = Predictor(st, models_dir=models)
    before = pred.predict_race(2029, 6, explain=False)
    assert before["mode"] in ("pre_quali", "post_quali")
    assert "2029-6" in pred.frozen and (models / "live_predictions.json").exists()

    done = make_store(tmp_path / "after", upcoming_last=0)  # now the race has happened
    pred2 = Predictor(done, models_dir=models)
    after = pred2.predict_race(2029, 6, explain=False)
    assert after["mode"] == "completed"
    assert "published before the race" in after["model"]["note"]
    fav = before["drivers"][0]
    same = next(d for d in after["drivers"] if d["driver_id"] == fav["driver_id"])
    assert abs(same["p_win"] - round(fav["p_win"], 4)) < 1e-9
    assert any(d["actual_pos"] == 1 for d in after["drivers"])


def _models_only(tmp_path, trained):
    """A private copy of the trained models, with no predictions saved yet."""
    import shutil

    models = tmp_path / "models"
    shutil.copytree(trained, models, ignore=shutil.ignore_patterns("*.json"))
    return models


def _flatten(ens):
    """Hand-set weights: every driver gets the same rating, so everyone has the same chance."""
    for m in ens.models:
        for k in ("head.3.weight", "head.3.bias", "wide.weight", "wide.bias"):
            if k in m.p:
                m.p[k][...] = 0.0


def _quali_order(store, season, rnd):
    q = store.qualifying[(store.qualifying["season"] == season) & (store.qualifying["round"] == rnd)]
    return dict(zip(q["driver_id"], q["position"].astype(int)))


def test_pre_quali_prediction_is_kept_after_qualifying(tmp_path, trained):
    """Odds saved before qualifying are shown next to the result once the session has run, even for
    an event the backtest doesn't cover, and after the live model has been retrained."""
    models = _models_only(tmp_path, trained)
    before = Predictor(make_store(tmp_path), models_dir=models).predict_quali(2029, 6)  # still to come
    assert before["mode"] in ("pre_weekend", "practice")
    published = {d["driver_id"]: d["p_pole"] for d in before["drivers"]}
    assert max(published.values()) > 0.2  # a clear favourite, unlike the flat model below

    done = make_store(tmp_path / "after", upcoming_last=0)  # qualifying has run
    pred = Predictor(done, models_dir=models)
    _flatten(pred.live["quali"])  # retrained since: its odds must not be the ones shown
    with TestClient(build_app(done, pred, background=False)) as c:
        q = c.get("/api/quali/2029/6").json()
    assert q["mode"] == "completed"
    assert "published before qualifying" in q["model"]["note"]
    assert {d["driver_id"]: d["p_pole"] for d in q["drivers"]} == pytest.approx(published, abs=1e-4)
    assert {d["driver_id"]: d["actual_pos"] for d in q["drivers"]} == _quali_order(done, 2029, 6)


def test_finished_qualifying_with_nothing_saved_uses_a_model_that_never_saw_the_season(tmp_path, trained):
    """No backtest and no odds saved before the session: the walk-forward model for that season
    stands in, never the live model (which has already seen the session)."""
    import shutil

    models = _models_only(tmp_path, trained)
    (models / "walkforward").mkdir()
    shutil.copy(models / "quali.npz", models / "walkforward" / "quali_2029.npz")
    done = make_store(tmp_path, upcoming_last=0)
    pred = Predictor(done, models_dir=models)
    _flatten(pred.live["quali"])
    q = pred.predict_quali(2029, 6)
    assert q["mode"] == "completed"
    assert "never seen" in q["model"]["note"]
    assert max(d["p_pole"] for d in q["drivers"]) > 0.2  # the walk-forward model, not the flat live one
    assert {d["driver_id"]: d["actual_pos"] for d in q["drivers"]} == _quali_order(done, 2029, 6)


def test_quali_odds_are_not_saved_once_the_session_has_started(tmp_path, trained):
    """Only a prediction made before qualifying starts may be shown as the odds from before it."""
    models = _models_only(tmp_path, trained)
    st = make_store(tmp_path)
    started = (st.races["season"] == 2029) & (st.races["round"] == 6)
    st.races.loc[started, "quali"] = "2026-01-01T11:00:00Z"  # under way, no result yet; the race is still to come
    Predictor(st, models_dir=models).predict_quali(2029, 6)
    done = make_store(tmp_path / "after", upcoming_last=0)
    assert Predictor(done, models_dir=models).predict_quali(2029, 6)["mode"] != "completed"


def test_errors_are_json(client):
    r = client.get("/api/race/1999/1")
    assert r.status_code == 404 and "detail" in r.json()
    r = client.post("/api/simulate", json={"season": "x"})
    assert r.status_code == 422 and "detail" in r.json()


def test_link_previews_give_each_page_a_card(client):
    """Social apps' link-preview fetchers (routed here by vercel.json) get the page's title and picture."""
    bot = {"user-agent": "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)"}
    page = client.get("/race/2029/5", headers=bot)
    assert page.status_code == 200 and page.headers["content-type"].startswith("text/html")
    assert 'property="og:title"' in page.text and 'name="twitter:card" content="summary_large_image"' in page.text
    img = page.text.split('property="og:image" content="')[1].split('"')[0]
    assert img.split("://", 1)[1].startswith("testserver/api/og/race/2029/5.png?v=")  # absolute, as apps need
    png = client.get(img.split("testserver", 1)[1])
    assert png.status_code == 200 and png.headers["content-type"] == "image/png"
    assert png.content[:8] == b"\x89PNG\r\n\x1a\n"
    assert "og:title" in client.get("/", headers=bot).text  # the homepage
    assert client.get("/api/og/somewhere/unknown.png").status_code == 200  # anything else: the default card
    assert client.get("/api/no-such-thing").status_code == 404  # unknown API paths are still JSON 404s


def test_driver_page_has_the_season_the_teammate_and_the_circuits(client):
    table = client.get("/api/drivers/2029").json()["drivers"]
    who = table[0]["driver_id"]
    d = client.get(f"/api/driver/2029/{who}").json()
    assert d["driver"]["driver_id"] == who and d["position"] == 1
    assert d["rounds"] and all({"round", "pos", "model"} <= set(r) for r in d["rounds"])
    assert d["teammate"] and sum(d["teammate"]["races"]) <= d["teammate"]["rounds"]
    assert d["teammate"]["points"][0] == table[0]["points"]  # season totals, sprints included
    assert 2029 in d["seasons"]
    assert client.get("/api/driver/2029/nobody").status_code == 404


def test_season_story_follows_the_title_fight(client):
    """The season replayed: the title odds after every round, and the turning points."""
    from app import story

    pred = client.app.state.predictor
    s = story.build(pred, 2029, n_sims=500)
    assert s["steps"][0]["after"] == 0 and len(s["steps"]) == s["rounds_done"] + 1
    for step in s["steps"]:
        assert 0.98 <= sum(step["odds"].values()) <= 1.02 or step["after"] == s["n_rounds"]
    assert s["beats"][0]["kind"] == "start" and s["beats"] == sorted(s["beats"], key=lambda b: b["after"])
    assert all(u["p_win"] <= 1 for u in s["upsets"])
    assert client.get("/api/season-story/1999").status_code == 404  # nothing replayed


def test_turning_points_read_right_when_the_last_race_decides_it():
    """A title won at the last race is told once, with who the model backed going in; an earlier
    takeover is told as the moment the champion became the favourite."""
    from app.story import _beats

    names = {1: "Bahrain Grand Prix", 2: "Abu Dhabi Grand Prix"}
    cards = {"ver": {"name": "Max Verstappen", "family_name": "Verstappen"},
             "ham": {"name": "Lewis Hamilton", "family_name": "Hamilton"}}
    clinch = {"winner": "ver", "clinched_round": 2, "races_to_spare": 0}

    late = [{"after": 0, "odds": {"ham": 0.7, "ver": 0.3}},
            {"after": 1, "odds": {"ham": 0.65, "ver": 0.35}},
            {"after": 2, "odds": {"ver": 1.0}}]
    beats = _beats(late, "ver", cards, clinch, names, True)
    assert [b["kind"] for b in beats] == ["start", "settled"]
    assert beats[-1]["text"] == ("Settled at the very last round, the Abu Dhabi Grand Prix. Going into it, the model had "
                                 "Lewis Hamilton ahead at 65 in 100, and Verstappen at 35.")

    early = [{"after": 0, "odds": {"ham": 0.6, "ver": 0.4}},
             {"after": 1, "odds": {"ver": 0.55, "ham": 0.45}},
             {"after": 2, "odds": {"ver": 1.0}}]
    beats = _beats(early, "ver", cards, clinch, names, True)
    assert [b["kind"] for b in beats] == ["start", "lead", "settled"]
    assert beats[1]["text"] == "After the Bahrain Grand Prix, Verstappen became the favourite at 55 in 100, and stayed that way."
    assert beats[2]["text"] == "Settled at the very last round, the Abu Dhabi Grand Prix."

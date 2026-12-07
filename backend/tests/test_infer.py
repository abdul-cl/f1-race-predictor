"""The NumPy forward pass (used to serve) must match PyTorch (used to train)."""

import json

import numpy as np
import pytest
import torch

from app.features import FEATURE_GROUPS, TASK_FEATURES
from app.ml.ensemble import Ensemble
from app.ml.infer import NumpyEnsemble, gelu
from app.ml.model import RankNet


def _random_ensemble(tmp_path, task="race", attention=True, linear=False, seeds=2, n_drivers=12):
    F = len(TASK_FEATURES[task])
    cfg = dict(n_features=F, n_drivers=n_drivers, d_model=16, n_heads=4, n_layers=2 if attention else 1, emb_dim=4,
               dropout=0.1, attention=attention, dnf_head=task != "quali", linear=linear, wide=True)
    states = []
    for seed in range(seeds):
        torch.manual_seed(seed)
        m = RankNet(**cfg)
        for p in m.parameters():  # the deep head starts at zero; give every weight a value
            torch.nn.init.normal_(p, std=0.25)
        states.append({k: v.detach().clone() for k, v in m.state_dict().items()})
    rng = np.random.default_rng(0)
    std = rng.uniform(0.5, 2, F)
    std[3] = np.inf  # a feature that never varied in training
    art = {"task": task, "features": TASK_FEATURES[task], "mean": rng.normal(size=F).tolist(), "std": std.tolist(),
           "driver_index": {f"d{i}": i + 1 for i in range(n_drivers)}, "model_config": cfg, "states": states,
           "info": {}}
    ens = Ensemble(art)
    ens.temperature, ens.win_temperature = 0.9, 1.1
    path = tmp_path / f"{task}.pt"
    ens.save(path)
    return Ensemble.load(path), NumpyEnsemble.load(path.with_suffix(".npz"))


def _batch(task, B=5, n_max=10, seed=1):
    rng = np.random.default_rng(seed)
    F = len(TASK_FEATURES[task])
    X = rng.normal(size=(B, n_max, F)).astype(np.float32)
    ids = [[f"d{(b + i) % 14}" for i in range(n_max - b % 3)] for b in range(B)]  # some unknown drivers, padding
    return X, ids


@pytest.mark.parametrize("task,attention,linear", [("race", True, False), ("quali", True, False),
                                                    ("race_pre", False, False), ("race", False, True)])
def test_numpy_matches_pytorch(tmp_path, task, attention, linear):
    t_ens, n_ens = _random_ensemble(tmp_path, task, attention, linear)
    X, ids = _batch(task)
    tp = t_ens.predict(X, ids)
    nps = n_ens.predict(X, ids)
    for b, row in enumerate(ids):
        n = len(row)
        np.testing.assert_allclose(nps.score[b, :n], tp.score[b, :n], atol=2e-4)
        np.testing.assert_allclose(nps.win[b, :n], tp.win[b, :n], atol=2e-4)
        if tp.dnf is not None:
            np.testing.assert_allclose(nps.dnf[b, :n], tp.dnf[b, :n], atol=2e-4)
    single = n_ens.predict(X[0, : len(ids[0])], ids[0])
    np.testing.assert_allclose(single.score, nps.score[0, : len(ids[0])], atol=1e-9)


def test_gelu_matches_torch():
    x = np.linspace(-6, 6, 241)
    np.testing.assert_allclose(gelu(x), torch.nn.functional.gelu(torch.tensor(x)).numpy(), atol=1e-6)


def test_attributions_point_the_right_way(tmp_path):
    _, n_ens = _random_ensemble(tmp_path, "race", attention=True)
    F = len(TASK_FEATURES["race"])
    X = np.zeros((6, F), np.float32)
    ids = [f"d{i}" for i in range(6)]
    names = TASK_FEATURES["race"]
    groups = [[names.index(c) for c in cols if c in names] for cols in FEATURE_GROUPS.values()]
    attr = n_ens.attributions(X, ids, groups)
    assert attr.shape == (6, len(groups))
    np.testing.assert_allclose(attr, 0.0, atol=1e-9)  # identical drivers: nothing to explain
    X[2, groups[0]] = 3.0
    attr = n_ens.attributions(X, ids, groups)
    assert abs(attr[2, 0]) > 1e-3        # the driver whose grid features differ gets a grid effect
    np.testing.assert_allclose(attr[:, 1:], attr[:, 1:] * 0, atol=0.5)  # other groups stay small


def test_live_models_have_numpy_twins():
    from app import config

    for task in ("quali", "race", "race_pre"):
        pt, npz = config.MODELS_DIR / f"{task}.pt", config.MODELS_DIR / f"{task}.npz"
        if not pt.exists():
            pytest.skip("no trained models in this checkout")
        assert npz.exists(), f"{npz.name} missing: run python -m app.cli export"
        t, n = Ensemble.load(pt), NumpyEnsemble.load(npz)
        X = np.random.default_rng(3).normal(size=(20, len(t.features))).astype(np.float32) * 0.5 + t.mean
        ids = list(t.driver_index)[:20]
        np.testing.assert_allclose(n.predict(X, ids).win, t.predict(X, ids).win, atol=2e-4)


def test_live_models_match_the_code():
    """The API loads these files when it starts. A metrics file that isn't valid JSON (a merge left
    half done) or a live model trained on other inputs takes the whole site down."""
    from app import config

    metrics = config.MODELS_DIR / "metrics.json"
    if not metrics.exists():
        pytest.skip("no trained models in this checkout")
    json.loads(metrics.read_text())
    for task in ("quali", "race", "race_pre"):
        npz = config.MODELS_DIR / f"{task}.npz"
        if npz.exists():
            assert NumpyEnsemble.load(npz).features == TASK_FEATURES[task], (
                f"the live {task} model was trained on other inputs: python -m app.cli train --live-only --only {task}")

"""Training, walk-forward backtesting and baselines.

Walk-forward = for every season S, train only on seasons before S and test on S.
That is how the model would have done if it had been running live that year.
The "live" models are then trained on everything up to the latest race.
"""

from __future__ import annotations

import copy
import json
import logging
import math
import time
from dataclasses import asdict, dataclass

import numpy as np
import torch

from .. import config
from ..features import FEATURE_GROUPS, TASK_FEATURES, Sample, build_samples
from ..store import DataStore
from .ensemble import Ensemble
from .model import RankNet, dnf_loss, plackett_luce_nll, rest_rank, winner_bce, winner_nll
from .sampling import sample_positions, summarize

log = logging.getLogger(__name__)

N_MAX = 26
TASKS = ("quali", "race", "race_pre")


@dataclass
class TrainConfig:
    d_model: int = 32
    n_heads: int = 4
    n_layers: int = 1
    emb_dim: int = 6
    dropout: float = 0.25
    attention: bool = True
    linear: bool = False
    wide: bool = True
    lr: float = 2e-3
    weight_decay: float = 0.05
    wide_decay: float = 0.05
    epochs: int = 160
    batch_size: int = 16
    patience: int = 25
    emb_dropout: float = 0.15
    dnf_weight: float = 0.5
    win_weight: float = 1.0
    val_every: int = 7
    oot_calibration: bool = False
    win_link: str = "logistic"   # "logistic" (bounded win odds) or "softmax"
    win_loss: str = "bce"        # "bce": per-driver win/no-win (best in backtests); "ce": winner vs field


def model_config(cfg: TrainConfig, n_features: int, n_drivers: int, task: str) -> dict:
    return dict(n_features=n_features, n_drivers=n_drivers, d_model=cfg.d_model, n_heads=cfg.n_heads,
                n_layers=cfg.n_layers, emb_dim=cfg.emb_dim, dropout=cfg.dropout, attention=cfg.attention,
                dnf_head=task != "quali", linear=cfg.linear, wide=cfg.wide, win_link=cfg.win_link)


def to_tensors(samples: list[Sample], mean, std, driver_index: dict[str, int]) -> dict:
    B = len(samples)
    F = samples[0].X.shape[1]
    X = np.zeros((B, N_MAX, F), np.float32)
    idx = np.zeros((B, N_MAX), np.int64)
    mask = np.zeros((B, N_MAX), bool)
    rank = np.full((B, N_MAX), -1, np.int64)
    dnf = np.zeros((B, N_MAX), np.float32)
    for b, s in enumerate(samples):
        n = len(s.driver_ids)
        X[b, :n] = (s.X - mean) / std
        idx[b, :n] = [driver_index.get(d, 0) for d in s.driver_ids]
        mask[b, :n] = True
        rank[b, :n] = s.rank
        dnf[b, :n] = s.dnf
    return {k: torch.from_numpy(v) for k, v in dict(X=X, idx=idx, mask=mask, rank=rank, dnf=dnf).items()}


def _loss(model, batch, cfg: TrainConfig, task: str, train: bool):
    idx = batch["idx"]
    if train and cfg.emb_dropout > 0:
        idx = torch.where(torch.rand(idx.shape) < cfg.emb_dropout, torch.zeros_like(idx), idx)
    s, w, d, u = model(batch["X"], idx, batch["mask"], return_u=True)
    if cfg.win_loss == "bce":
        loss = cfg.win_weight * winner_bce(u, batch["rank"], batch["mask"])
    else:
        loss = cfg.win_weight * winner_nll(w, batch["rank"], batch["mask"])
    loss = loss + plackett_luce_nll(s, rest_rank(batch["rank"]), batch["mask"])
    if d is not None and task != "quali":
        loss = loss + cfg.dnf_weight * dnf_loss(d, batch["dnf"], batch["mask"])
    return loss


def fit_one(train_t: dict, val_t: dict, cfg: TrainConfig, mcfg: dict, task: str, seed: int):
    torch.manual_seed(seed)
    np.random.seed(seed)
    model = RankNet(**mcfg)
    # the linear "wide" part is only lightly regularised (like a plain logistic model);
    # the deep part gets the strong weight decay
    wide = [p for n, p in model.named_parameters() if n.startswith("wide.")]
    deep = [p for n, p in model.named_parameters() if not n.startswith("wide.")]
    opt = torch.optim.AdamW([{"params": wide, "weight_decay": cfg.wide_decay},
                             {"params": deep, "weight_decay": cfg.weight_decay}], lr=cfg.lr)
    B = train_t["X"].shape[0]
    best, best_state, best_epoch, bad = math.inf, None, 0, 0
    for epoch in range(cfg.epochs):
        model.train()
        perm = torch.randperm(B)
        for i in range(0, B, cfg.batch_size):
            batch = {k: v[perm[i:i + cfg.batch_size]] for k, v in train_t.items()}
            loss = _loss(model, batch, cfg, task, train=True)
            opt.zero_grad()
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
            opt.step()
        model.eval()
        with torch.no_grad():
            val_loss = _loss(model, val_t, cfg, task, train=False).item()
        if val_loss < best - 1e-4:
            best, best_state, best_epoch, bad = val_loss, copy.deepcopy(model.state_dict()), epoch, 0
        else:
            bad += 1
            if bad >= cfg.patience:
                break
    model.load_state_dict(best_state)
    model.eval()
    return model, best_epoch, best


def feature_scaling(allX: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Mean / std per feature. A feature that never varies in the training data (e.g. practice
    pace before 2023) gets std = inf, so it reads as 0: the model can't use what it never saw."""
    mean = allX.mean(0)
    std = allX.std(0)
    std = np.where(std < 1e-4, np.inf, std)
    return mean, std


def split_train_val(samples: list[Sample], every: int):
    val = [s for i, s in enumerate(samples) if i % every == every - 1]
    train = [s for i, s in enumerate(samples) if i % every != every - 1]
    return train, val


def fit_ensemble(samples: list[Sample], task: str, cfg: TrainConfig, seeds: int, info: dict | None = None) -> Ensemble:
    """Train an ensemble, then calibrate its confidence out-of-time.

    Held-out weekends from the *same* seasons the model trained on make it look better
    calibrated than it is: next season the pecking order shifts. So a helper model is
    trained without the latest season and tested on it; how much its probabilities had
    to be softened there is applied to the real ensemble.
    """
    ens = _fit(samples, task, cfg, seeds, info)
    if not cfg.oot_calibration:
        return ens
    last = max(s.season for s in samples)
    hold = [s for s in samples if s.season == last]
    early = [s for s in samples if s.season < last]
    if len(hold) < 8 or len(early) < 60:
        return ens
    aux = _fit(early, task, cfg, 1, None)
    t_s, t_w = calibrate_temperatures(aux, hold)
    f_s = float(np.clip(t_s / aux.temperature, 0.8, 2.5))
    f_w = float(np.clip(t_w / aux.win_temperature, 0.8, 2.5))
    ens.info["in_sample_temperatures"] = [ens.temperature, ens.win_temperature]
    ens.temperature *= f_s
    ens.win_temperature *= f_w
    ens.info["out_of_time_factors"] = [f_s, f_w]
    ens.info["calibrated_on_season"] = last
    return ens


def _fit(samples: list[Sample], task: str, cfg: TrainConfig, seeds: int, info: dict | None = None) -> Ensemble:
    """Train `seeds` networks on `samples` (every `val_every`-th weekend held out for early stopping)."""
    train, val = split_train_val(samples, cfg.val_every)
    allX = np.concatenate([s.X for s in train])
    mean, std = feature_scaling(allX)
    drivers = sorted({d for s in train for d in s.driver_ids})
    driver_index = {d: i + 1 for i, d in enumerate(drivers)}
    train_t = to_tensors(train, mean, std, driver_index)
    val_t = to_tensors(val, mean, std, driver_index)
    mcfg = model_config(cfg, allX.shape[1], len(drivers), task)
    states, epochs, vals = [], [], []
    for seed in range(seeds):
        model, ep, vl = fit_one(train_t, val_t, cfg, mcfg, task, seed)
        states.append({k: v.detach().clone() for k, v in model.state_dict().items()})
        epochs.append(ep)
        vals.append(vl)
    artifact = {
        "task": task, "features": TASK_FEATURES[task], "mean": mean.tolist(), "std": std.tolist(),
        "driver_index": driver_index, "model_config": mcfg, "states": states,
        "info": {**(info or {}), "best_epochs": epochs, "val_loss": vals, "train_events": len(train),
                 "val_events": len(val), "train_config": asdict(cfg)},
    }
    ens = Ensemble(artifact)
    ens.temperature, ens.win_temperature = calibrate_temperatures(ens, val)
    return ens


def calibrate_temperatures(ens: Ensemble, val: list[Sample]) -> tuple[float, float]:
    """Softmax temperatures for the rank and win scores that best fit held-out weekends."""
    rows = []
    for smp in val:
        s, w, _, _ = ens.raw(smp.X, smp.driver_ids)
        rows.append((torch.tensor(s), torch.tensor(w), torch.tensor(smp.rank)[None]))
    grid = np.arange(0.5, 2.51, 0.05)

    def best(fn):
        vals = [float(np.mean([fn(t, r) for r in rows])) for t in grid]
        return float(grid[int(np.argmin(vals))])

    ones = lambda r: torch.ones_like(r[2], dtype=torch.bool)  # noqa: E731
    t_s = best(lambda t, r: plackett_luce_nll(r[0] / t, rest_rank(r[2]), ones(r)).item())
    t_w = best(lambda t, r: winner_nll(r[1] / t, r[2], ones(r)).item())
    return t_s, t_w


# ------------------------------------------------------------- evaluation

def event_probs(pred, rng, n: int = 4000) -> dict:
    pos, dnf = sample_positions(pred.score, pred.win, pred.dnf, n, rng)
    return summarize(pos, dnf, [25, 18, 15, 12, 10, 8, 6, 4, 2, 1], win=pred.win)


def score_event(sample: Sample, probs: dict) -> dict:
    """Compare predicted probabilities with what happened."""
    actual = sample.rank
    winner = int(np.where(actual == 0)[0][0]) if (actual == 0).any() else None
    top3 = set(np.where((actual >= 0) & (actual < 3))[0].tolist())
    p_win = np.asarray(probs["p_win"])
    out = {}
    if winner is not None:
        out["winner_logloss"] = float(-math.log(max(p_win[winner], 1e-4)))
        out["winner_hit"] = float(int(np.argmax(p_win)) == winner)
        y = np.zeros_like(p_win)
        y[winner] = 1
        out["brier"] = float(((p_win - y) ** 2).sum())
    pred_top3 = set(np.argsort(-np.asarray(probs["p_podium"]))[:3].tolist())
    out["podium_overlap"] = len(pred_top3 & top3) / 3.0
    finished = actual >= 0
    if finished.sum() > 3:
        exp_pos = np.asarray(probs["exp_pos"])[finished]
        a = actual[finished]
        ra = np.argsort(np.argsort(exp_pos))
        out["spearman"] = float(np.corrcoef(ra, a)[0, 1])
    return out


def aggregate(rows: list[dict]) -> dict:
    keys = sorted({k for r in rows for k in r})
    return {k: float(np.mean([r[k] for r in rows if k in r])) for k in keys} | {"events": len(rows)}


def grid_baseline_table(train: list[Sample]) -> np.ndarray:
    """P(finish in k | start in slot g) from training races (+ smoothing)."""
    table = np.ones((N_MAX + 1, N_MAX)) * 0.05
    gi = TASK_FEATURES["race"].index("grid_norm")
    for s in train:
        n = len(s.driver_ids)
        for i in range(n):
            g = int(round(s.X[i, gi] * (n - 1))) + 1
            r = s.rank[i]
            table[g, r if r >= 0 else n - 1] += 1
    return table / table.sum(1, keepdims=True)


def grid_baseline_probs(sample: Sample, table: np.ndarray) -> dict:
    n = len(sample.driver_ids)
    gi = TASK_FEATURES["race"].index("grid_norm")
    g = np.clip(np.round(sample.X[:, gi] * (n - 1)).astype(int) + 1, 1, N_MAX)
    t = table[g, :n]
    p_win = t[:, 0] / t[:, 0].sum()
    p_pod = t[:, :3].sum(1)
    p_pod = p_pod / p_pod.sum() * 3
    return {"p_win": p_win, "p_podium": p_pod, "exp_pos": g.astype(float)}


def fit_logreg(train: list[Sample], seed: int = 0):
    """Version-1-style baseline: an independent 'does this driver win?' classifier."""
    X = np.concatenate([s.X for s in train])
    y = np.concatenate([(s.rank == 0).astype(np.float32) for s in train])
    mean, std = feature_scaling(X)
    torch.manual_seed(seed)
    lin = torch.nn.Linear(X.shape[1], 1)
    opt = torch.optim.LBFGS(lin.parameters(), max_iter=200)
    xt = torch.from_numpy((X - mean) / std)
    yt = torch.from_numpy(y)

    def closure():
        opt.zero_grad()
        loss = torch.nn.functional.binary_cross_entropy_with_logits(lin(xt).squeeze(-1), yt) \
            + 1e-3 * lin.weight.pow(2).sum()
        loss.backward()
        return loss

    opt.step(closure)

    def predict(s: Sample) -> dict:
        with torch.no_grad():
            p = torch.sigmoid(lin(torch.from_numpy((s.X - mean) / std)).squeeze(-1)).numpy()
        order = np.argsort(-p)
        exp_pos = np.empty(len(p))
        exp_pos[order] = np.arange(1, len(p) + 1)
        p_pod = np.zeros(len(p))
        p_pod[order[:3]] = 1.0
        return {"p_win": p / p.sum(), "p_podium": p_pod, "exp_pos": exp_pos}

    return predict


def session_nll(ens: Ensemble, samples: list[Sample], Xs: list[np.ndarray] | None = None) -> float:
    vals = []
    for i, s in enumerate(samples):
        X = Xs[i] if Xs is not None else s.X
        p = ens.predict(X, s.driver_ids)
        r = torch.tensor(s.rank)[None]
        m = torch.ones_like(r, dtype=torch.bool)
        vals.append(winner_nll(torch.tensor(p.win)[None], r, m).item()
                    + plackett_luce_nll(torch.tensor(p.score)[None], rest_rank(r), m).item())
    return float(np.mean(vals))


def permutation_importance(ens: Ensemble, test: list[Sample], rng, repeats: int = 2) -> dict:
    """How much worse the likelihood of the real results gets when one feature group is
    shuffled between the drivers of each race."""
    names = ens.features
    base = session_nll(ens, test)
    out = {}
    for group, cols in FEATURE_GROUPS.items():
        ci = [names.index(c) for c in cols if c in names]
        if not ci:
            continue
        deltas = []
        for _ in range(repeats):
            Xs = []
            for s in test:
                X = s.X.copy()
                perm = rng.permutation(len(X))
                X[:, ci] = s.X[perm][:, ci]
                Xs.append(X)
            deltas.append(session_nll(ens, test, Xs) - base)
        out[group] = float(np.mean(deltas))
    return out


# ------------------------------------------------------------- pipeline

def _round(x, n=4):
    return [round(float(v), n) for v in x]


def train_live_only(final_seeds: int = 5, epochs: int = 160, only: str = "", if_new: bool = False) -> bool:
    """Retrain just the live models on all data (after a new race). The backtest is left alone.
    With if_new, does nothing when the live models already include the latest race. Returns
    whether anything was trained."""
    cfg = TrainConfig(epochs=epochs)
    store = DataStore()
    if not store.load():
        raise SystemExit("No data snapshot. Run: python -m app.cli refresh")
    out_dir = config.MODELS_DIR
    metrics_path = out_dir / "metrics.json"
    report = json.loads(metrics_path.read_text()) if metrics_path.exists() else {"tasks": {}}
    latest = store.latest_completed()
    if if_new and latest:
        done = [report.get("tasks", {}).get(t, {}).get("live_model", {}).get("trained_through") for t in TASKS]
        if all(d and list(d) == [latest["season"], latest["round"]] for d in done):
            log.info("live models already include %s round %s; nothing to retrain", latest["season"], latest["round"])
            return False
    samples = build_samples(store)
    for task in [t for t in TASKS if not only or t in only.split(",")]:
        all_s = samples[task]
        final = fit_ensemble(all_s, task, cfg, final_seeds, info={"trained_through": [all_s[-1].season, all_s[-1].round]})
        final.save(out_dir / f"{task}.pt")
        report.setdefault("tasks", {}).setdefault(task, {})["live_model"] = {
            "trained_through": [all_s[-1].season, all_s[-1].round], "events": len(all_s),
            "temperature": final.temperature, "win_temperature": final.win_temperature, "seeds": final_seeds,
            "params": sum(p.numel() for p in final.models[0].parameters()),
        }
        log.info("%s live model retrained through %s round %s", task, all_s[-1].season, all_s[-1].round)
    report.setdefault("data", {})["latest"] = store.latest_completed()
    metrics_path.write_text(json.dumps(report, indent=1))
    return True


def train_everything(first_eval: int = 2014, last_eval: int = 2026, seeds: int = 3, final_seeds: int = 5,
                     epochs: int = 160, only: str = "", cfg: TrainConfig | None = None) -> dict:
    cfg = cfg or TrainConfig(epochs=epochs)
    store = DataStore()
    if not store.load():
        raise SystemExit("No data snapshot. Run: python -m app.cli refresh")
    t_start = time.time()
    samples = build_samples(store)
    tasks = [t for t in TASKS if not only or t in only.split(",")]
    rng = np.random.default_rng(0)
    out_dir = config.MODELS_DIR
    (out_dir / "walkforward").mkdir(parents=True, exist_ok=True)
    report: dict = {"generated_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "tasks": {}}
    predictions: dict = {}

    for task in tasks:
        all_s = samples[task]
        seasons_metrics = {}
        baseline_metrics: dict = {"grid": {}, "linear": {}, "logreg": {}}
        calib_p, calib_y = [], []
        importance_rows = []
        for season in range(first_eval, last_eval + 1):
            train = [s for s in all_s if s.season < season]
            test = [s for s in all_s if s.season == season]
            if not test or len(train) < 40:
                continue
            t0 = time.time()
            ens = fit_ensemble(train, task, cfg, seeds, info={"trained_through": [season - 1, None], "test_season": season})
            ens.save(out_dir / "walkforward" / f"{task}_{season}.pt")
            rows, rows_grid, rows_lin, rows_lr = [], [], [], []
            table = grid_baseline_table(train) if task == "race" else None
            lin = fit_ensemble(train, task, TrainConfig(**{**asdict(cfg), "linear": True}), 1)
            lr_pred = fit_logreg(train)
            for s in test:
                probs = event_probs(ens.predict(s.X, s.driver_ids), rng)
                rows.append(score_event(s, probs))
                calib_p.extend(probs["p_win"].tolist())
                calib_y.extend((s.rank == 0).astype(float).tolist())
                predictions.setdefault(task, {})[f"{s.season}-{s.round}"] = {
                    "season": s.season, "round": s.round, "circuit_id": s.circuit_id,
                    "drivers": s.driver_ids, "constructors": s.constructor_ids,
                    "p_win": _round(probs["p_win"]), "p_podium": _round(probs["p_podium"]),
                    "p_points": _round(probs["p_points"]), "exp_pos": _round(probs["exp_pos"], 2),
                    "p_dnf": _round(probs["p_dnf"]), "actual": [int(r) for r in s.rank],
                }
                rows_lin.append(score_event(s, event_probs(lin.predict(s.X, s.driver_ids), rng, 2000)))
                rows_lr.append(score_event(s, lr_pred(s)))
                if table is not None:
                    rows_grid.append(score_event(s, grid_baseline_probs(s, table)))
            seasons_metrics[season] = aggregate(rows)
            baseline_metrics["linear"][season] = aggregate(rows_lin)
            baseline_metrics["logreg"][season] = aggregate(rows_lr)
            if rows_grid:
                baseline_metrics["grid"][season] = aggregate(rows_grid)
            importance_rows.append(permutation_importance(ens, test, rng))
            log.info("%s %d: %s (%.0fs)", task, season,
                     {k: round(v, 3) for k, v in seasons_metrics[season].items()}, time.time() - t0)

        report["tasks"][task] = {
            "seasons": seasons_metrics,
            "overall": _weighted(seasons_metrics),
            "baselines": {k: {"seasons": v, "overall": _weighted(v)} for k, v in baseline_metrics.items() if v},
            "calibration": calibration_bins(np.array(calib_p), np.array(calib_y)),
            "importance": {g: float(np.mean([r.get(g, 0.0) for r in importance_rows])) for g in FEATURE_GROUPS
                           if any(g in r for r in importance_rows)},
            "features": TASK_FEATURES[task],
        }

        # the live model: everything we know
        final = fit_ensemble(all_s, task, cfg, final_seeds, info={"trained_through": [all_s[-1].season, all_s[-1].round]})
        final.save(out_dir / f"{task}.pt")
        report["tasks"][task]["live_model"] = {
            "trained_through": [all_s[-1].season, all_s[-1].round], "events": len(all_s),
            "temperature": final.temperature, "win_temperature": final.win_temperature, "seeds": final_seeds,
            "params": sum(p.numel() for p in final.models[0].parameters()),
        }
        log.info("%s live model trained (%d events)", task, len(all_s))

    report["config"] = asdict(cfg)
    report["duration_s"] = round(time.time() - t_start, 1)
    report["data"] = {"first_season": int(store.races["season"].min()), "latest": store.latest_completed(),
                      "events": {t: len(samples[t]) for t in samples}}
    _merge_json(out_dir / "metrics.json", report, tasks)
    _merge_predictions(out_dir / "backtest_predictions.json", predictions)
    log.info("training finished in %.0fs", time.time() - t_start)
    return report


def _weighted(by_season: dict) -> dict:
    if not by_season:
        return {}
    keys = sorted({k for m in by_season.values() for k in m if k != "events"})
    total = sum(m["events"] for m in by_season.values())
    return {k: float(sum(m[k] * m["events"] for m in by_season.values() if k in m) / total) for k in keys} | {
        "events": total}


def calibration_bins(p: np.ndarray, y: np.ndarray) -> list[dict]:
    edges = [0, 0.02, 0.05, 0.1, 0.2, 0.35, 0.5, 0.7, 1.0001]
    out = []
    for lo, hi in zip(edges[:-1], edges[1:]):
        m = (p >= lo) & (p < hi)
        if m.sum() == 0:
            continue
        out.append({"lo": lo, "hi": min(hi, 1.0), "predicted": float(p[m].mean()), "observed": float(y[m].mean()),
                    "count": int(m.sum())})
    return out


def _merge_json(path, report: dict, tasks: list[str]) -> None:
    if path.exists():
        old = json.loads(path.read_text())
        for t, v in old.get("tasks", {}).items():
            if t not in tasks:
                report["tasks"][t] = v
    path.write_text(json.dumps(report, indent=1))


def _merge_predictions(path, preds: dict) -> None:
    old = json.loads(path.read_text()) if path.exists() else {}
    old.update(preds)
    path.write_text(json.dumps(old))

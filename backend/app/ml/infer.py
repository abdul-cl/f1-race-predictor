"""NumPy inference: the trained networks without PyTorch.

Training uses PyTorch (app/ml/model.py, app/ml/train.py). Every saved model is also written as a
.npz file, and this module runs exactly the same forward pass with NumPy. That keeps the deployed
API small enough for serverless hosting (PyTorch alone is several hundred MB).
tests/test_infer.py checks that both give the same numbers.
"""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np

# ------------------------------------------------------------- building blocks


def _erf(x: np.ndarray) -> np.ndarray:
    """Abramowitz & Stegun 7.1.26 (error below 1.5e-7), vectorised."""
    s = np.sign(x)
    a = np.abs(x)
    t = 1.0 / (1.0 + 0.3275911 * a)
    poly = ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t
    return s * (1.0 - poly * np.exp(-a * a))


def gelu(x: np.ndarray) -> np.ndarray:
    """Exact GELU, as torch.nn.GELU() computes it."""
    return 0.5 * x * (1.0 + _erf(x / np.sqrt(2.0)))


def layer_norm(x: np.ndarray, w: np.ndarray, b: np.ndarray, eps: float = 1e-5) -> np.ndarray:
    mu = x.mean(-1, keepdims=True)
    var = ((x - mu) ** 2).mean(-1, keepdims=True)
    return (x - mu) / np.sqrt(var + eps) * w + b


def linear(x: np.ndarray, w: np.ndarray, b: np.ndarray) -> np.ndarray:
    return x @ w.T + b


def log_sigmoid(u: np.ndarray) -> np.ndarray:
    return -np.logaddexp(0.0, -u)


def sigmoid(z: np.ndarray) -> np.ndarray:
    return 0.5 * (1.0 + np.tanh(0.5 * z))


# ----------------------------------------------------------------- network


class NumpyRankNet:
    """Mirror of app.ml.model.RankNet (eval mode) for one set of weights."""

    def __init__(self, state: dict[str, np.ndarray], config: dict):
        self.p = {k: np.asarray(v, dtype=np.float64) for k, v in state.items()}
        self.linear = bool(config.get("linear", False))
        self.attention = bool(config.get("attention", True)) and not self.linear
        self.has_dnf = bool(config.get("dnf_head", True))
        self.win_link = config.get("win_link", "logistic")
        self.n_heads = int(config.get("n_heads", 4))
        self.wide = "wide.weight" in self.p
        self.layers = sorted({int(k.split(".")[2]) for k in self.p if k.startswith("encoder.layers.")})

    def __call__(self, x: np.ndarray, idx: np.ndarray, mask: np.ndarray):
        """x: (B, N, F) standardised, idx: (B, N) driver rows, mask: (B, N) -> (score, win, dnf logit)."""
        p = self.p
        if self.linear:
            out = linear(x, p["wide.weight"], p["wide.bias"])
        else:
            h = np.concatenate([x, p["driver_emb.weight"][idx]], axis=-1)
            h = linear(gelu(linear(h, p["inp.0.weight"], p["inp.0.bias"])), p["inp.3.weight"], p["inp.3.bias"])
            if self.attention:
                for layer in self.layers:
                    h = self._encoder_layer(h, mask, f"encoder.layers.{layer}.")
            h = layer_norm(h, p["norm.weight"], p["norm.bias"])
            out = linear(gelu(linear(h, p["head.0.weight"], p["head.0.bias"])), p["head.3.weight"], p["head.3.bias"])
            if self.wide:
                out = out + linear(x, p["wide.weight"], p["wide.bias"])
        s, u = out[..., 0], out[..., 1]
        w = log_sigmoid(u) if self.win_link == "logistic" else u
        d = out[..., 2] if self.has_dnf else None
        return s, w, d

    def _encoder_layer(self, h: np.ndarray, mask: np.ndarray, pre: str) -> np.ndarray:
        """nn.TransformerEncoderLayer(norm_first=True, activation="gelu"), dropout off."""
        p = self.p
        B, N, d = h.shape
        H = self.n_heads
        dh = d // H
        a = layer_norm(h, p[pre + "norm1.weight"], p[pre + "norm1.bias"])
        qkv = linear(a, p[pre + "self_attn.in_proj_weight"], p[pre + "self_attn.in_proj_bias"])
        q, k, v = (t.reshape(B, N, H, dh).transpose(0, 2, 1, 3) for t in np.split(qkv, 3, axis=-1))
        scores = (q @ k.transpose(0, 1, 3, 2)) / np.sqrt(dh)
        scores = np.where(mask[:, None, None, :], scores, -1e9)  # padding never gets attention
        scores = scores - scores.max(-1, keepdims=True)
        att = np.exp(scores)
        att = att / att.sum(-1, keepdims=True)
        o = (att @ v).transpose(0, 2, 1, 3).reshape(B, N, d)
        h = h + linear(o, p[pre + "self_attn.out_proj.weight"], p[pre + "self_attn.out_proj.bias"])
        f = layer_norm(h, p[pre + "norm2.weight"], p[pre + "norm2.bias"])
        f = linear(gelu(linear(f, p[pre + "linear1.weight"], p[pre + "linear1.bias"])),
                   p[pre + "linear2.weight"], p[pre + "linear2.bias"])
        return h + f


# ---------------------------------------------------------------- ensemble


class Prediction:
    __slots__ = ("score", "win", "dnf")

    def __init__(self, score: np.ndarray, win: np.ndarray, dnf: np.ndarray | None):
        self.score, self.win, self.dnf = score, win, dnf


class NumpyEnsemble:
    """Same interface as app.ml.ensemble.Ensemble, loaded from a .npz file."""

    def __init__(self, meta: dict, states: list[dict[str, np.ndarray]]):
        self.meta = meta
        self.task: str = meta["task"]
        self.features: list[str] = meta["features"]
        self.mean = np.asarray(meta["mean"], dtype=np.float64)
        self.inv_std = np.asarray(meta["inv_std"], dtype=np.float64)
        self.driver_index: dict[str, int] = meta["driver_index"]
        self.temperature = float(meta.get("temperature", 1.0))
        self.win_temperature = float(meta.get("win_temperature", 1.0))
        self.config: dict = meta["model_config"]
        self.info: dict = meta.get("info", {})
        self.models = [NumpyRankNet(s, self.config) for s in states]

    @classmethod
    def load(cls, path: Path) -> "NumpyEnsemble":
        with np.load(path, allow_pickle=False) as z:
            meta = json.loads(str(z["__meta__"]))
            states: list[dict[str, np.ndarray]] = [{} for _ in range(meta["n_models"])]
            for key in z.files:
                if key == "__meta__":
                    continue
                model, name = key.split(".", 1)
                states[int(model[1:])][name] = z[key]
        return cls(meta, states)

    def _inputs(self, X: np.ndarray, driver_ids):
        if X.ndim == 2:
            X = X[None]
            driver_ids = [driver_ids]
        B, N, _ = X.shape
        x = (np.asarray(X, dtype=np.float64) - self.mean) * self.inv_std
        idx = np.zeros((B, N), dtype=np.int64)
        mask = np.zeros((B, N), dtype=bool)
        for b, ids in enumerate(driver_ids):
            idx[b, : len(ids)] = [self.driver_index.get(d, 0) for d in ids]
            mask[b, : len(ids)] = True
        return x, idx, mask

    def raw(self, X: np.ndarray, driver_ids, center: bool = True):
        """Ensemble-averaged (rank score, win score, dnf prob, mask) before temperature scaling."""
        x, idx, mask = self._inputs(X, driver_ids)
        ss, ws, ds = [], [], []
        for m in self.models:
            s, w, d = m(x, idx, mask)
            ss.append(s)
            ws.append(w)
            if d is not None:
                ds.append(sigmoid(d))
        s = np.mean(ss, axis=0)
        w = np.mean(ws, axis=0)
        d = np.mean(ds, axis=0) if ds else None
        if center:
            cnt = mask.sum(1, keepdims=True)
            s = s - np.where(mask, s, 0).sum(1, keepdims=True) / cnt
            w = w - np.where(mask, w, 0).sum(1, keepdims=True) / cnt
        return s, w, d, mask

    def predict(self, X: np.ndarray, driver_ids) -> Prediction:
        single = X.ndim == 2
        s, w, d, _ = self.raw(X, driver_ids)
        s = s / self.temperature
        w = w / self.win_temperature
        if single:
            n = len(driver_ids)
            return Prediction(s[0, :n], w[0, :n], d[0, :n] if d is not None else None)
        return Prediction(s, w, d)

    def attributions(self, X: np.ndarray, driver_ids: list[str], groups: list[list[int]]) -> np.ndarray:
        """How much each group of inputs moves each driver, compared with an average car in this race.

        For driver i and group g, the group's features are swapped for the field average and the
        driver's rating (rank score + win score, temperature-scaled) is recomputed; the drop is the
        group's contribution. Positive = helps. Returns (n, len(groups)).
        """
        n = X.shape[0]
        G = len(groups)
        base = X.mean(0)
        batch = np.repeat(X[None], n * G, axis=0)
        for i in range(n):
            for g, cols in enumerate(groups):
                batch[i * G + g, i, cols] = base[cols]
        s0, w0, _, _ = self.raw(X, driver_ids, center=False)
        s1, w1, _, _ = self.raw(batch, [driver_ids] * (n * G), center=False)
        full = s0[0, :n] / self.temperature + w0[0, :n] / self.win_temperature
        rows = np.arange(n * G)
        drivers = np.repeat(np.arange(n), G)
        occluded = s1[rows, drivers] / self.temperature + w1[rows, drivers] / self.win_temperature
        return (full[drivers] - occluded).reshape(n, G)


# ------------------------------------------------------------------ export


def write_npz(path: Path, meta: dict, states: list[dict[str, np.ndarray]]) -> None:
    """Save weights (float16, as the .pt files keep them) + metadata in one .npz file."""
    path.parent.mkdir(parents=True, exist_ok=True)
    arrays: dict[str, np.ndarray] = {"__meta__": np.array(json.dumps({**meta, "n_models": len(states)}))}
    for i, state in enumerate(states):
        for k, v in state.items():
            arr = np.asarray(v)
            arrays[f"m{i}.{k}"] = arr.astype(np.float16) if np.issubdtype(arr.dtype, np.floating) else arr
    np.savez_compressed(path, **arrays)


def meta_from_artifact(artifact: dict, temperature: float, win_temperature: float) -> dict:
    std = np.asarray(artifact["std"], dtype=np.float64)
    inv_std = np.where(np.isfinite(std) & (std > 0), 1.0 / np.where(std > 0, std, 1.0), 0.0)
    return {
        "task": artifact["task"], "features": artifact["features"], "mean": list(map(float, artifact["mean"])),
        "inv_std": inv_std.tolist(), "driver_index": artifact["driver_index"],
        "temperature": float(temperature), "win_temperature": float(win_temperature),
        "model_config": artifact["model_config"], "info": artifact.get("info", {}),
    }

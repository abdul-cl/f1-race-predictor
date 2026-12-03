"""A trained model on disk: several RankNets (different seeds) + everything needed to use them."""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

import numpy as np
import torch

from .model import RankNet

torch.set_num_threads(max(1, min(4, torch.get_num_threads())))


@dataclass
class Prediction:
    score: np.ndarray            # rank scores (temperature-scaled, centred per event)
    win: np.ndarray              # win scores (temperature-scaled)
    dnf: np.ndarray | None       # probability of not finishing


class Ensemble:
    def __init__(self, artifact: dict):
        self.artifact = artifact
        self.task: str = artifact["task"]
        self.features: list[str] = artifact["features"]
        self.mean = np.asarray(artifact["mean"], dtype=np.float32)
        self.std = np.asarray(artifact["std"], dtype=np.float32)
        self.driver_index: dict[str, int] = artifact["driver_index"]
        self.temperature: float = float(artifact.get("temperature", 1.0))
        self.win_temperature: float = float(artifact.get("win_temperature", 1.0))
        self.config: dict = artifact["model_config"]
        self.info: dict = artifact.get("info", {})
        self.models: list[RankNet] = []
        for state in artifact["states"]:
            m = RankNet(**self.config)
            m.load_state_dict({k: v.float() for k, v in state.items()})
            m.eval()
            self.models.append(m)

    # ------------------------------------------------------------------ io
    def save(self, path: Path) -> None:
        """Write the PyTorch artifact (.pt) and its NumPy twin (.npz) that the API serves from."""
        path.parent.mkdir(parents=True, exist_ok=True)
        art = dict(self.artifact)
        art["temperature"] = self.temperature
        art["win_temperature"] = self.win_temperature
        art["states"] = [{k: v.half() if v.is_floating_point() else v for k, v in s.items()} for s in art["states"]]
        torch.save(art, path)
        self.export_npz(path.with_suffix(".npz"))

    def export_npz(self, path: Path) -> None:
        from .infer import meta_from_artifact, write_npz

        states = [{k: v.detach().half().float().numpy() for k, v in m.state_dict().items()} for m in self.models]
        write_npz(path, meta_from_artifact(self.artifact, self.temperature, self.win_temperature), states)

    @classmethod
    def load(cls, path: Path) -> "Ensemble":
        return cls(torch.load(path, map_location="cpu", weights_only=False))

    # ----------------------------------------------------------- inference
    def _tensors(self, X: np.ndarray, driver_ids):
        if X.ndim == 2:
            X = X[None]
            driver_ids = [driver_ids]
        B, N, _ = X.shape
        x = torch.from_numpy(((X - self.mean) / self.std).astype(np.float32))
        idx = torch.tensor([[self.driver_index.get(d, 0) for d in ids] + [0] * (N - len(ids)) for ids in driver_ids])
        mask = torch.zeros((B, N), dtype=torch.bool)
        for b, ids in enumerate(driver_ids):
            mask[b, : len(ids)] = True
        return x, idx, mask

    @torch.no_grad()
    def raw(self, X: np.ndarray, driver_ids):
        """Ensemble-averaged (rank score, win score, dnf prob) before temperature scaling."""
        x, idx, mask = self._tensors(X, driver_ids)
        ss, ws, ds = [], [], []
        for m in self.models:
            s, w, d = m(x, idx, mask)
            ss.append(s)
            ws.append(w)
            if d is not None:
                ds.append(torch.sigmoid(d))
        s = torch.stack(ss).mean(0)
        w = torch.stack(ws).mean(0)
        d = torch.stack(ds).mean(0) if ds else None
        cnt = mask.sum(1, keepdim=True)
        s = s - s.masked_fill(~mask, 0).sum(1, keepdim=True) / cnt
        w = w - w.masked_fill(~mask, 0).sum(1, keepdim=True) / cnt
        return s.numpy(), w.numpy(), (d.numpy() if d is not None else None), mask.numpy()

    def predict(self, X: np.ndarray, driver_ids) -> Prediction:
        """X: (n, F) for one session or (B, n, F) padded for many."""
        single = X.ndim == 2
        s, w, d, _ = self.raw(X, driver_ids)
        s = s / self.temperature
        w = w / self.win_temperature
        if single:
            n = len(driver_ids)
            return Prediction(s[0, :n], w[0, :n], d[0, :n] if d is not None else None)
        return Prediction(s, w, d)

    def attributions(self, X: np.ndarray, driver_ids: list[str], output: str = "score", steps: int = 20) -> np.ndarray:
        """Integrated gradients of a driver's score w.r.t. their own features (PyTorch only, for
        experiments; the API explains predictions with NumpyEnsemble.attributions).

        Baseline = the field-average driver, so an attribution answers "how much does this
        feature push the driver above or below an average car in this race?". (n, F).
        """
        n, F = X.shape
        x, idx, mask = self._tensors(X, driver_ids)
        x = x[0]
        base = x.mean(0, keepdim=True).expand_as(x)
        alphas = torch.linspace(0.0, 1.0, steps + 1)[1:]
        total = torch.zeros(n, F)
        out_i = 0 if output == "score" else 1
        for m in self.models:
            # all drivers at once: path p moves driver i only, for every i (batch = n * steps)
            path = x.unsqueeze(0).unsqueeze(0).repeat(n, steps, 1, 1)  # (n, steps, n, F)
            ar = torch.arange(n)
            interp = base[ar][:, None, :] + alphas[None, :, None] * (x[ar] - base[ar])[:, None, :]
            path[ar, :, ar, :] = interp
            path = path.reshape(n * steps, n, F).requires_grad_(True)
            outs = m(path, idx.repeat(n * steps, 1), mask.repeat(n * steps, 1))
            sc = outs[out_i].reshape(n, steps, n)
            target = sc[ar, :, ar].sum()
            grad = torch.autograd.grad(target, path)[0].reshape(n, steps, n, F)
            g = grad[ar, :, ar, :].mean(1)  # (n, F)
            total += (g * (x - base)).detach()
        scale = self.temperature if output == "score" else self.win_temperature
        return (total / len(self.models)).numpy() / scale

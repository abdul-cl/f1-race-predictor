"""Monte Carlo: turn model outputs into finishing-order probabilities.

Adding Gumbel noise to scores and taking the argmax draws from softmax(scores)
exactly (the "Gumbel-max trick"); sorting the noisy scores draws a whole
Plackett-Luce order. So 20,000 races cost one vectorised sort:
  1. the winner is drawn from softmax(win scores),
  2. retirements are drawn from each car's DNF probability (never the winner),
  3. everyone else is ordered by noisy rank scores, retirements last.
"""

from __future__ import annotations

import numpy as np


def sample_positions(scores: np.ndarray, win: np.ndarray | None, dnf_p: np.ndarray | None, n: int,
                     rng: np.random.Generator) -> tuple[np.ndarray, np.ndarray]:
    """positions (n, k) 0-based and a DNF mask (n, k)."""
    k = len(scores)
    rows = np.arange(n)
    keys = scores[None, :] + rng.gumbel(size=(n, k))
    winner = None
    if win is not None:
        winner = np.argmax(win[None, :] + rng.gumbel(size=(n, k)), axis=1)
    if dnf_p is not None:
        dnf = rng.random((n, k)) < dnf_p[None, :]
        if winner is not None:
            dnf[rows, winner] = False
        keys = np.where(dnf, keys - 1e6, keys)
    else:
        dnf = np.zeros((n, k), dtype=bool)
    if winner is not None:
        keys[rows, winner] = 1e9
    order = np.argsort(-keys, axis=1)
    pos = np.empty_like(order)
    pos[rows[:, None], order] = np.arange(k)[None, :]
    return pos, dnf


def softmax(x: np.ndarray) -> np.ndarray:
    z = np.exp(x - x.max())
    return z / z.sum()


def summarize(pos: np.ndarray, dnf: np.ndarray, points: list[int], win: np.ndarray | None = None) -> dict:
    """Probabilities from sampled orders. Pass `win` (the win scores used for sampling) to get
    exact win probabilities: the sampler draws the winner from softmax(win), so a long shot's
    small chance shouldn't round to zero just because it never came up in the samples."""
    n, k = pos.shape
    pts_table = np.zeros(k)
    pts_table[: min(len(points), k)] = points[:k]
    dist = np.zeros((k, k))
    for d in range(k):
        dist[d] = np.bincount(pos[:, d], minlength=k)[:k] / n
    exp_pts = (pts_table[pos] * ~dnf).mean(0)
    return {
        "p_win": softmax(win) if win is not None else dist[:, 0],
        "p_podium": dist[:, :3].sum(1),
        "p_points": dist[:, : min(10, k)].sum(1),
        "exp_pos": (pos + 1).mean(0),
        "p_dnf": dnf.mean(0),
        "exp_points": exp_pts,
        "dist": dist,
    }

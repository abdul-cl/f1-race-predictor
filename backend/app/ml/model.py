"""The ranking network and its loss.

Every driver gets two numbers from the network:
  * a win score  w  -> who wins:              P(win) = softmax(w)
  * a rank score s  -> the order behind them: Plackett-Luce on s
plus, for races, the chance of not finishing.

Plackett-Luce draws a finishing order one place at a time: P2 is drawn from the
drivers left after the winner with probability softmax(s) among them, and so on.
A single score has to explain the whole order, and in testing that made it too
timid about the winner (the gap between P1 and P2 cars is not like the gap
between P11 and P12). So the winner gets its own head: the likelihood of an
order is softmax(w)[winner] x PL_s(rest of the order). Both are trained together.

The network is permutation-equivariant: drivers are a *set*, not a sequence.
A small transformer encoder (no positional encoding) lets each score depend on
who else is in the field. With ~350 races of data, a linear "wide" part carries
the main effects and the deep part (zero-initialised) learns corrections.
"""

from __future__ import annotations

import torch
import torch.nn as nn
import torch.nn.functional as F

NEG = -1e4


class RankNet(nn.Module):
    def __init__(self, n_features: int, n_drivers: int, d_model: int = 32, n_heads: int = 4,
                 n_layers: int = 1, emb_dim: int = 6, dropout: float = 0.25, attention: bool = True,
                 dnf_head: bool = True, linear: bool = False, wide: bool = True, win_link: str = "logistic"):
        super().__init__()
        # "logistic": the win head predicts each driver's own win odds u, and the win score is
        # log sigmoid(u), i.e. P(win) = sigmoid(u_i) / sum_j sigmoid(u_j). The sigmoid tops out at 1,
        # so one driver can't look 99.9% certain just because their form numbers are extreme.
        self.win_link = win_link
        self.linear = linear
        self.attention = attention and not linear
        self.has_dnf = dnf_head
        use_wide = wide or linear
        # wide part: one linear layer for each output (rank score, win score, dnf)
        self.wide = nn.Linear(n_features, 3 if dnf_head else 2) if use_wide else None
        if linear:
            return
        self.driver_emb = nn.Embedding(n_drivers + 1, emb_dim)  # row 0 = unknown / new driver
        nn.init.normal_(self.driver_emb.weight, std=0.02)
        self.inp = nn.Sequential(
            nn.Linear(n_features + emb_dim, d_model), nn.GELU(), nn.Dropout(dropout), nn.Linear(d_model, d_model),
        )
        if self.attention:
            layer = nn.TransformerEncoderLayer(d_model, n_heads, dim_feedforward=2 * d_model, dropout=dropout,
                                               batch_first=True, norm_first=True, activation="gelu")
            self.encoder = nn.TransformerEncoder(layer, n_layers, enable_nested_tensor=False)
        self.norm = nn.LayerNorm(d_model)
        self.head = nn.Sequential(nn.Linear(d_model, d_model), nn.GELU(), nn.Dropout(dropout),
                                  nn.Linear(d_model, 3 if dnf_head else 2))
        if use_wide:  # start as the linear model, learn corrections
            nn.init.zeros_(self.head[-1].weight)
            nn.init.zeros_(self.head[-1].bias)

    def forward(self, x: torch.Tensor, driver_idx: torch.Tensor, mask: torch.Tensor, return_u: bool = False):
        """x: (B, N, F), driver_idx: (B, N), mask: (B, N) -> rank scores, win scores, dnf logits (or None)
        (+ the raw win logits u when return_u)."""
        if self.linear:
            out = self.wide(x)
        else:
            h = self.inp(torch.cat([x, self.driver_emb(driver_idx)], dim=-1))
            if self.attention:
                h = self.encoder(h, src_key_padding_mask=~mask)
            out = self.head(self.norm(h))
            if self.wide is not None:
                out = out + self.wide(x)
        s, u = out[..., 0], out[..., 1]
        w = F.logsigmoid(u) if self.win_link == "logistic" else u
        d = out[..., 2] if self.has_dnf else None
        if return_u:
            return s, w, d, u
        return s, w, d


def plackett_luce_nll(scores: torch.Tensor, rank: torch.Tensor, mask: torch.Tensor) -> torch.Tensor:
    """Mean negative log-likelihood (per placing) of the observed order under Plackett-Luce.

    rank: 0-based finishing position, -1 = not part of the order (retired / padding).
    """
    ranked = (rank >= 0) & mask
    key = torch.where(ranked, rank, torch.full_like(rank, 10_000))
    order = torch.argsort(key, dim=1)
    s = torch.gather(scores, 1, order)
    valid = torch.gather(ranked, 1, order)
    s_masked = torch.where(valid, s, torch.full_like(s, NEG))
    tail = torch.flip(torch.logcumsumexp(torch.flip(s_masked, [1]), dim=1), [1])
    step = torch.where(valid, s - tail, torch.zeros_like(s))
    return -(step.sum(1) / valid.sum(1).clamp(min=1)).mean()


def winner_nll(win_scores: torch.Tensor, rank: torch.Tensor, mask: torch.Tensor) -> torch.Tensor:
    """Cross-entropy of the actual winner under softmax(win scores) over the whole field."""
    has = ((rank == 0) & mask).any(1)
    logits = torch.where(mask, win_scores, torch.full_like(win_scores, NEG))
    target = torch.argmax(((rank == 0) & mask).long(), dim=1)
    return F.cross_entropy(logits[has], target[has])


def winner_bce(u: torch.Tensor, rank: torch.Tensor, mask: torch.Tensor) -> torch.Tensor:
    """Per-driver 'did they win?' log-loss on the raw win logits (logistic-regression style)."""
    return F.binary_cross_entropy_with_logits(u[mask], (rank[mask] == 0).float())


def rest_rank(rank: torch.Tensor) -> torch.Tensor:
    """Drop the winner from the order: P2 becomes position 0 of the remaining order."""
    return torch.where(rank > 0, rank - 1, torch.full_like(rank, -1))


def dnf_loss(logits: torch.Tensor, dnf: torch.Tensor, mask: torch.Tensor) -> torch.Tensor:
    return F.binary_cross_entropy_with_logits(logits[mask], dnf[mask])

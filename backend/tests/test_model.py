import math

import numpy as np
import torch

from app.ml.model import RankNet, plackett_luce_nll, rest_rank, winner_nll
from app.ml.sampling import sample_positions, summarize


def test_plackett_luce_matches_hand_calculation():
    s = torch.tensor([[2.0, 1.0, 0.0]])
    rank = torch.tensor([[0, 1, 2]])
    mask = torch.ones_like(rank, dtype=torch.bool)
    p1 = math.exp(2) / (math.exp(2) + math.exp(1) + 1)
    p2 = math.exp(1) / (math.exp(1) + 1)
    expected = -(math.log(p1) + math.log(p2) + 0.0) / 3
    assert abs(plackett_luce_nll(s, rank, mask).item() - expected) < 1e-5


def test_plackett_luce_skips_retirements_and_padding():
    s = torch.tensor([[2.0, 1.0, 5.0, 9.0]])
    rank = torch.tensor([[0, 1, -1, -1]])
    mask = torch.tensor([[True, True, True, False]])
    p1 = math.exp(2) / (math.exp(2) + math.exp(1))
    assert abs(plackett_luce_nll(s, rank, mask).item() - (-math.log(p1) / 2)) < 1e-5


def test_correct_order_is_more_likely():
    rank = torch.tensor([[0, 1, 2, 3]])
    mask = torch.ones_like(rank, dtype=torch.bool)
    good = plackett_luce_nll(torch.tensor([[3.0, 2.0, 1.0, 0.0]]), rank, mask)
    bad = plackett_luce_nll(torch.tensor([[0.0, 1.0, 2.0, 3.0]]), rank, mask)
    assert good < bad


def test_winner_head_and_rest_rank():
    rank = torch.tensor([[2, 0, 1, -1]])
    mask = torch.ones_like(rank, dtype=torch.bool)
    assert rest_rank(rank).tolist() == [[1, -1, 0, -1]]
    w = torch.tensor([[0.0, 3.0, 0.0, 0.0]])
    assert winner_nll(w, rank, mask).item() < winner_nll(torch.zeros_like(w), rank, mask).item()


def test_network_is_permutation_equivariant():
    torch.manual_seed(0)
    net = RankNet(n_features=5, n_drivers=6, d_model=16, dropout=0.0)
    for p in net.head.parameters():  # break the zero-init so the deep part matters
        torch.nn.init.normal_(p, std=0.3)
    net.eval()
    x = torch.randn(1, 6, 5)
    idx = torch.arange(1, 7)[None]
    mask = torch.ones(1, 6, dtype=torch.bool)
    s, w, _ = net(x, idx, mask)
    perm = torch.tensor([3, 0, 5, 1, 4, 2])
    s2, w2, _ = net(x[:, perm], idx[:, perm], mask)
    torch.testing.assert_close(s2, s[:, perm], atol=1e-5, rtol=1e-5)
    torch.testing.assert_close(w2, w[:, perm], atol=1e-5, rtol=1e-5)


def test_sampling_probabilities():
    rng = np.random.default_rng(0)
    scores = np.array([3.0, 1.0, 0.0, -1.0])
    win = np.array([4.0, 0.0, 0.0, 0.0])
    pos, dnf = sample_positions(scores, win, np.array([0.0, 0.0, 0.5, 0.0]), 20000, rng)
    summ = summarize(pos, dnf, [25, 18, 15, 12])
    assert abs(summ["p_win"].sum() - 1) < 1e-9
    assert abs(summ["p_podium"].sum() - 3) < 1e-9
    expected_win = np.exp(4) / (np.exp(4) + 3)
    assert abs(summ["p_win"][0] - expected_win) < 0.02
    assert abs(summ["p_dnf"][2] - 0.5) < 0.03
    # a retired car is never classified ahead of a finisher
    finishers_behind = (pos[:, 2] < pos[:, 3]) & dnf[:, 2]
    assert not finishers_behind.any()
    # every sample is a permutation
    assert (np.sort(pos, axis=1) == np.arange(4)).all()


def test_dnf_never_wins():
    rng = np.random.default_rng(1)
    pos, dnf = sample_positions(np.zeros(5), np.array([5.0, 0, 0, 0, 0]), np.full(5, 0.9), 5000, rng)
    assert not (dnf & (pos == 0)).any()

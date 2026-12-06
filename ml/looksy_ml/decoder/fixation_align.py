"""Dynamic-programming alignment of fixations to collapsed key sequences."""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from .fixations import Fixation
from .geometry import KeyCentreDegrees
from .simulate import collapse_duplicate_letters


@dataclass(frozen=True)
class AlignParams:
    sigma_deg: float = 1.5
    skip_key_penalty: float = 3.0
    extra_fix_penalty: float = 2.5
    short_fix_ms: float = 80.0
    short_extra_scale: float = 0.4


@dataclass(frozen=True)
class AlignResult:
    cost: float
    n_matched: int
    bias_x: float
    bias_y: float


def _match_cost(
    fx: float,
    fy: float,
    kx: float,
    ky: float,
    sigma: float,
) -> float:
    d2 = (fx - kx) ** 2 + (fy - ky) ** 2
    return d2 / (2.0 * sigma * sigma)


def align_fixations_to_keys(
    fixations: list[Fixation],
    key_xy: np.ndarray,
    *,
    params: AlignParams | None = None,
    bias: tuple[float, float] = (0.0, 0.0),
) -> AlignResult:
    """
    Align fixation sequence (length M) to key centres (length N) with DP.

    Operations: match, skip key (deletion), extra fixation (insertion).
    Returns alignment cost and duration-weighted bias of matched pairs.
    """
    p = params or AlignParams()
    m = len(fixations)
    n = int(key_xy.shape[0])
    if m == 0 and n == 0:
        return AlignResult(0.0, 0, 0.0, 0.0)
    if m == 0:
        return AlignResult(p.skip_key_penalty * n, 0, 0.0, 0.0)
    if n == 0:
        cost = 0.0
        for f in fixations:
            pen = p.extra_fix_penalty
            if f.duration_ms < p.short_fix_ms:
                pen *= p.short_extra_scale
            cost += pen
        return AlignResult(cost, 0, 0.0, 0.0)

    bx, by = bias
    # DP[i][j] = min cost aligning first i fixations to first j keys.
    inf = 1e12
    dp = np.full((m + 1, n + 1), inf, dtype=np.float64)
    # Backpointers: 0=match, 1=skip key, 2=extra fix
    bt = np.zeros((m + 1, n + 1), dtype=np.int8)
    dp[0, 0] = 0.0
    for j in range(1, n + 1):
        dp[0, j] = dp[0, j - 1] + p.skip_key_penalty
        bt[0, j] = 1
    for i in range(1, m + 1):
        pen = p.extra_fix_penalty
        if fixations[i - 1].duration_ms < p.short_fix_ms:
            pen *= p.short_extra_scale
        dp[i, 0] = dp[i - 1, 0] + pen
        bt[i, 0] = 2

    for i in range(1, m + 1):
        f = fixations[i - 1]
        fx, fy = f.x_deg - bx, f.y_deg - by
        for j in range(1, n + 1):
            kx, ky = float(key_xy[j - 1, 0]), float(key_xy[j - 1, 1])
            match = dp[i - 1, j - 1] + _match_cost(fx, fy, kx, ky, p.sigma_deg)
            skip = dp[i, j - 1] + p.skip_key_penalty
            pen = p.extra_fix_penalty
            if f.duration_ms < p.short_fix_ms:
                pen *= p.short_extra_scale
            extra = dp[i - 1, j] + pen
            best = match
            op = 0
            if skip < best:
                best = skip
                op = 1
            if extra < best:
                best = extra
                op = 2
            dp[i, j] = best
            bt[i, j] = op

    # Reconstruct matches for bias estimation.
    i, j = m, n
    matched: list[tuple[Fixation, np.ndarray]] = []
    while i > 0 or j > 0:
        op = int(bt[i, j])
        if i == 0:
            j -= 1
            continue
        if j == 0:
            i -= 1
            continue
        if op == 0:
            matched.append((fixations[i - 1], key_xy[j - 1]))
            i -= 1
            j -= 1
        elif op == 1:
            j -= 1
        else:
            i -= 1

    if matched:
        wsum = 0.0
        sx = sy = 0.0
        for f, k in matched:
            w = max(1.0, f.duration_ms)
            sx += w * (f.x_deg - float(k[0]))
            sy += w * (f.y_deg - float(k[1]))
            wsum += w
        bias_x = sx / wsum
        bias_y = sy / wsum
    else:
        bias_x = bias_y = 0.0

    return AlignResult(
        cost=float(dp[m, n]),
        n_matched=len(matched),
        bias_x=bias_x,
        bias_y=bias_y,
    )


def align_word(
    fixations: list[Fixation],
    word: str,
    keys: dict[str, KeyCentreDegrees],
    *,
    params: AlignParams | None = None,
    refine_bias: bool = True,
) -> AlignResult:
    """Align fixations to a word's collapsed key centres; optionally re-score after bias removal."""
    letters = collapse_duplicate_letters(word.lower())
    key_xy = np.array(
        [[keys[ch].x_deg, keys[ch].y_deg] for ch in letters],
        dtype=np.float64,
    )
    first = align_fixations_to_keys(fixations, key_xy, params=params)
    if not refine_bias or first.n_matched == 0:
        return first
    second = align_fixations_to_keys(
        fixations,
        key_xy,
        params=params,
        bias=(first.bias_x, first.bias_y),
    )
    return AlignResult(
        cost=second.cost,
        n_matched=second.n_matched,
        bias_x=first.bias_x,
        bias_y=first.bias_y,
    )

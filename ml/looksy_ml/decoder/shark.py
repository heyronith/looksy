"""SHARK²-style geometric template decoder (Task 05.1 v1)."""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from .geometry import KeyCentreDegrees, letter_key_centres_deg
from .lexicon import Lexicon
from .simulate import GazeTrace, collapse_duplicate_letters

N_RESAMPLE = 32


@dataclass(frozen=True)
class SharkParams:
    """Channel weights + language prior; tuned on a held-out dev split."""

    lambda_lm: float = 0.1
    w_location: float = 1.0
    w_shape: float = 2.8
    prune_first_last_deg: float = 12.0
    top_k: int = 5


@dataclass(frozen=True)
class SharkCandidate:
    word: str
    score: float
    location_dist: float
    shape_dist: float
    neg_log_prob: float


def _resample_polyline(points: np.ndarray, n: int = N_RESAMPLE) -> np.ndarray:
    if points.shape[0] == 0:
        return np.zeros((n, 2), dtype=np.float64)
    if points.shape[0] == 1:
        return np.repeat(points, n, axis=0)
    diffs = np.diff(points, axis=0)
    seg = np.hypot(diffs[:, 0], diffs[:, 1])
    cum = np.concatenate([[0.0], np.cumsum(seg)])
    total = float(cum[-1])
    if total <= 1e-12:
        return np.repeat(points[:1], n, axis=0)
    targets = np.linspace(0.0, total, n)
    out = np.empty((n, 2), dtype=np.float64)
    j = 0
    for i, t in enumerate(targets):
        while j + 1 < len(cum) and cum[j + 1] < t:
            j += 1
        if j + 1 >= len(cum):
            out[i] = points[-1]
            continue
        span = cum[j + 1] - cum[j]
        u = 0.0 if span <= 1e-12 else (t - cum[j]) / span
        out[i] = points[j] + u * (points[j + 1] - points[j])
    return out


def _smooth_trace(pts: np.ndarray) -> np.ndarray:
    if pts.shape[0] < 5:
        return pts
    kernel = np.array([1.0, 2.0, 3.0, 2.0, 1.0], dtype=np.float64)
    kernel /= kernel.sum()
    pad = 2
    xp = np.pad(pts[:, 0], pad, mode="edge")
    yp = np.pad(pts[:, 1], pad, mode="edge")
    return np.column_stack(
        [np.convolve(xp, kernel, mode="valid"), np.convolve(yp, kernel, mode="valid")]
    )


def _normalize_shape(pts: np.ndarray) -> np.ndarray:
    c = pts.mean(axis=0)
    centered = pts - c
    rms = float(np.sqrt(np.mean(np.sum(centered**2, axis=1))))
    if rms <= 1e-12:
        return centered
    return centered / rms


def _path_length(pts: np.ndarray) -> float:
    if pts.shape[0] < 2:
        return 0.0
    d = np.diff(pts, axis=0)
    return float(np.sum(np.hypot(d[:, 0], d[:, 1])))


def word_template(
    word: str,
    keys: dict[str, KeyCentreDegrees],
    n: int = N_RESAMPLE,
) -> np.ndarray:
    letters = collapse_duplicate_letters(word.lower())
    pts = np.array([[keys[ch].x_deg, keys[ch].y_deg] for ch in letters], dtype=np.float64)
    return _resample_polyline(pts, n)


def location_distance(trace_rs: np.ndarray, tmpl_rs: np.ndarray) -> float:
    unaligned = float(
        np.mean(np.hypot(trace_rs[:, 0] - tmpl_rs[:, 0], trace_rs[:, 1] - tmpl_rs[:, 1]))
    )
    shift = trace_rs.mean(axis=0) - tmpl_rs.mean(axis=0)
    aligned = tmpl_rs + shift
    aligned_d = float(
        np.mean(np.hypot(trace_rs[:, 0] - aligned[:, 0], trace_rs[:, 1] - aligned[:, 1]))
    )
    tmpl_len = _path_length(tmpl_rs)
    abs_w = float(np.clip(1.0 - tmpl_len / 8.0, 0.25, 0.85))
    return abs_w * unaligned + (1.0 - abs_w) * aligned_d


def shape_distance(trace_rs: np.ndarray, tmpl_rs: np.ndarray) -> float:
    if _path_length(tmpl_rs) < 1e-6:
        return float(
            np.hypot(
                trace_rs[:, 0].mean() - tmpl_rs[:, 0].mean(),
                trace_rs[:, 1].mean() - tmpl_rs[:, 1].mean(),
            )
        ) / 10.0
    a = _normalize_shape(trace_rs)
    b = _normalize_shape(tmpl_rs)
    return float(np.mean(np.hypot(a[:, 0] - b[:, 0], a[:, 1] - b[:, 1])))


class SharkDecoder:
    def __init__(
        self,
        lexicon: Lexicon,
        *,
        params: SharkParams | None = None,
        keys: dict[str, KeyCentreDegrees] | None = None,
        candidate_words: list[str] | None = None,
    ):
        self.lexicon = lexicon
        self.params = params or SharkParams()
        self.keys = keys or letter_key_centres_deg()
        words = candidate_words if candidate_words is not None else lexicon.words()
        word_list: list[str] = []
        tmpls: list[np.ndarray] = []
        for w in words:
            if not w.isalpha():
                continue
            letters = collapse_duplicate_letters(w)
            if any(ch not in self.keys for ch in letters):
                continue
            word_list.append(w)
            tmpls.append(word_template(w, self.keys))
        self._words = word_list
        if tmpls:
            self._templates = np.stack(tmpls)  # (N, 32, 2)
        else:
            self._templates = np.zeros((0, N_RESAMPLE, 2), dtype=np.float64)
        self._firsts = self._templates[:, 0, :]
        self._lasts = self._templates[:, -1, :]
        self._tmpl_spans = self._lasts - self._firsts
        self._neg_log = np.asarray(
            [-lexicon.log_prob(w) for w in word_list], dtype=np.float64
        )
        # Precompute template path lengths and shape-normalized templates.
        diffs = np.diff(self._templates, axis=1)
        self._tmpl_lens = np.sum(np.hypot(diffs[:, :, 0], diffs[:, :, 1]), axis=1)
        cents = self._templates.mean(axis=1, keepdims=True)
        centered = self._templates - cents
        rms = np.sqrt(np.mean(np.sum(centered**2, axis=2), axis=1, keepdims=True))
        rms = np.maximum(rms, 1e-12)
        self._tmpl_shape = centered / rms[:, :, None]

    def decode_trace(self, trace: GazeTrace) -> list[SharkCandidate]:
        return self.decode_trace_topk(trace, top_k=self.params.top_k)

    def decode_trace_topk(self, trace: GazeTrace, *, top_k: int) -> list[SharkCandidate]:
        pts = np.column_stack([trace.x_deg, trace.y_deg])
        return self.decode_points(pts, top_k=top_k)

    def decode_points(
        self, points: np.ndarray, *, top_k: int | None = None
    ) -> list[SharkCandidate]:
        p = self.params
        k_out = p.top_k if top_k is None else top_k
        n_cand = self._templates.shape[0]
        if points.shape[0] < 2 or n_cand == 0:
            return []
        pts = points.astype(np.float64)
        # Upsample sparse traces (typical 15 Hz swipes) before smoothing/matching.
        if 2 <= pts.shape[0] < 28:
            n_up = min(72, pts.shape[0] * 3)
            t_old = np.linspace(0.0, 1.0, pts.shape[0])
            t_new = np.linspace(0.0, 1.0, n_up)
            pts = np.column_stack(
                [np.interp(t_new, t_old, pts[:, 0]), np.interp(t_new, t_old, pts[:, 1])]
            )
        pts = _smooth_trace(pts)
        trace_rs = _resample_polyline(pts, N_RESAMPLE)
        first = trace_rs[0]
        last = trace_rs[-1]
        trace_span = last - first
        prune = p.prune_first_last_deg

        span_err = np.hypot(
            self._tmpl_spans[:, 0] - trace_span[0],
            self._tmpl_spans[:, 1] - trace_span[1],
        )
        d0 = np.hypot(self._firsts[:, 0] - first[0], self._firsts[:, 1] - first[1])
        d1 = np.hypot(self._lasts[:, 0] - last[0], self._lasts[:, 1] - last[1])
        trace_len = _path_length(trace_rs)
        # Keep templates whose path length is in a reasonable band of the trace.
        len_ok = np.abs(self._tmpl_lens - trace_len) <= max(6.0, 0.75 * trace_len + 3.0)
        keep = np.where(
            ((span_err <= prune) | ((d0 <= prune) & (d1 <= prune))) & len_ok
        )[0]
        if keep.size < 8:
            keep = np.where((span_err <= prune * 1.75) & len_ok)[0]
        if keep.size == 0:
            keep = np.argsort(span_err)[: max(80, k_out)]

        tmpls = self._templates[keep]  # (K, 32, 2)
        # Unaligned mean distance.
        unaligned = np.mean(
            np.hypot(trace_rs[None, :, 0] - tmpls[:, :, 0], trace_rs[None, :, 1] - tmpls[:, :, 1]),
            axis=1,
        )
        # Centroid-aligned distance.
        shift = trace_rs.mean(axis=0)[None, :] - tmpls.mean(axis=1)
        aligned = tmpls + shift[:, None, :]
        aligned_d = np.mean(
            np.hypot(
                trace_rs[None, :, 0] - aligned[:, :, 0],
                trace_rs[None, :, 1] - aligned[:, :, 1],
            ),
            axis=1,
        )
        tmpl_lens = self._tmpl_lens[keep]
        # Short / near-stationary templates: lean hard on absolute location
        # (centroid alignment alone cannot separate single-key words).
        abs_w = np.clip(1.0 - tmpl_lens / 6.0, 0.35, 0.95)
        loc = abs_w * unaligned + (1.0 - abs_w) * aligned_d

        # Shape distance (vectorized); degenerate templates use absolute centroid err.
        trace_shape = _normalize_shape(trace_rs)
        shp = np.mean(
            np.hypot(
                trace_shape[None, :, 0] - self._tmpl_shape[keep, :, 0],
                trace_shape[None, :, 1] - self._tmpl_shape[keep, :, 1],
            ),
            axis=1,
        )
        deg = tmpl_lens < 1e-6
        if np.any(deg):
            cents = tmpls[deg].mean(axis=1)
            shp[deg] = (
                np.hypot(trace_rs[:, 0].mean() - cents[:, 0], trace_rs[:, 1].mean() - cents[:, 1])
                / 10.0
            )

        nlp = self._neg_log[keep]
        scores = p.w_location * loc + p.w_shape * shp + p.lambda_lm * nlp
        order = np.argsort(scores)[:k_out]
        out: list[SharkCandidate] = []
        for j in order:
            idx = int(keep[int(j)])
            out.append(
                SharkCandidate(
                    word=self._words[idx],
                    score=float(scores[int(j)]),
                    location_dist=float(loc[int(j)]),
                    shape_dist=float(shp[int(j)]),
                    neg_log_prob=float(nlp[int(j)]),
                )
            )
        return out

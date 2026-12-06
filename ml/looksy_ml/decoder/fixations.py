"""Dispersion-threshold (I-DT) fixation detection for gaze swipes."""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from .simulate import GazeTrace

DEFAULT_MIN_DURATION_MS = 100.0
DEFAULT_DISPERSION_DEG = 2.0
DEFAULT_SMOOTH_SAMPLES = 5


@dataclass(frozen=True)
class Fixation:
    x_deg: float
    y_deg: float
    duration_ms: float
    t_start_ms: float
    t_end_ms: float


def _dispersion(xs: np.ndarray, ys: np.ndarray) -> float:
    """I-DT dispersion: (max_x - min_x) + (max_y - min_y)."""
    return float((xs.max() - xs.min()) + (ys.max() - ys.min()))


def _smooth_xy(x: np.ndarray, y: np.ndarray, samples: int) -> tuple[np.ndarray, np.ndarray]:
    """Moving-average denoise before I-DT (helps under per-sample jitter)."""
    k = int(samples)
    if k <= 1 or x.size < k:
        return x, y
    if k % 2 == 0:
        k += 1
    ker = np.ones(k, dtype=np.float64) / float(k)
    pad = k // 2
    xp = np.pad(x.astype(np.float64), pad, mode="edge")
    yp = np.pad(y.astype(np.float64), pad, mode="edge")
    return np.convolve(xp, ker, mode="valid"), np.convolve(yp, ker, mode="valid")


def detect_fixations(
    t_ms: np.ndarray,
    x_deg: np.ndarray,
    y_deg: np.ndarray,
    *,
    min_duration_ms: float = DEFAULT_MIN_DURATION_MS,
    dispersion_deg: float = DEFAULT_DISPERSION_DEG,
    smooth_samples: int = DEFAULT_SMOOTH_SAMPLES,
) -> list[Fixation]:
    """
    Dispersion-based I-DT fixation detection on a raw gaze trace.

    Optionally smooths gaze with a short moving average, then grows a window
    while dispersion stays ≤ `dispersion_deg` and covers at least
    `min_duration_ms`. Returns centroid (mean) and duration for each fixation.
    """
    n = int(t_ms.shape[0])
    if n == 0:
        return []
    t = t_ms.astype(np.float64)
    x, y = _smooth_xy(x_deg, y_deg, smooth_samples)

    fixations: list[Fixation] = []
    i = 0
    while i < n:
        j = i
        # Expand until duration reaches minimum (or end of trace).
        while j + 1 < n and (t[j] - t[i]) < min_duration_ms:
            j += 1
        if (t[j] - t[i]) < min_duration_ms:
            # Not enough remaining duration for another fixation.
            break
        # Grow while dispersion stays under threshold.
        while j + 1 < n:
            disp = _dispersion(x[i : j + 2], y[i : j + 2])
            if disp > dispersion_deg:
                break
            j += 1
        disp = _dispersion(x[i : j + 1], y[i : j + 1])
        if disp <= dispersion_deg and (t[j] - t[i]) >= min_duration_ms:
            xs = x[i : j + 1]
            ys = y[i : j + 1]
            fixations.append(
                Fixation(
                    x_deg=float(xs.mean()),
                    y_deg=float(ys.mean()),
                    duration_ms=float(t[j] - t[i]),
                    t_start_ms=float(t[i]),
                    t_end_ms=float(t[j]),
                )
            )
            i = j + 1
        else:
            i += 1
    return fixations


def detect_fixations_from_trace(
    trace: GazeTrace,
    *,
    min_duration_ms: float = DEFAULT_MIN_DURATION_MS,
    dispersion_deg: float = DEFAULT_DISPERSION_DEG,
    smooth_samples: int = DEFAULT_SMOOTH_SAMPLES,
) -> list[Fixation]:
    return detect_fixations(
        trace.t_ms,
        trace.x_deg,
        trace.y_deg,
        min_duration_ms=min_duration_ms,
        dispersion_deg=dispersion_deg,
        smooth_samples=smooth_samples,
    )

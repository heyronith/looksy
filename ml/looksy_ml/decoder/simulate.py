"""Seeded gaze-swipe trajectory simulator (Task 05.1)."""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from .geometry import KeyCentreDegrees, letter_key_centres_deg

# Median bias magnitude 1.5° for isotropic 2D Gaussian ⇒ σ = 1.5 / √(2 ln 2).
BIAS_SIGMA_1X_DEG = 1.5 / float(np.sqrt(2.0 * np.log(2.0)))
JITTER_SIGMA_1X_DEG = 1.0
BLINK_DROPOUT_RATE = 0.02
BLINK_RUN_MIN = 3
BLINK_RUN_MAX = 6
DWELL_MS_MIN = 150.0
DWELL_MS_MAX = 300.0
SACCADE_MS = 40.0


@dataclass(frozen=True)
class GazeTrace:
    word: str
    sample_hz: int
    noise_scale: float
    t_ms: np.ndarray
    x_deg: np.ndarray
    y_deg: np.ndarray


def collapse_duplicate_letters(word: str) -> str:
    """Consecutive duplicate letters share one fixation (SHARK-style)."""
    if not word:
        return word
    out = [word[0]]
    for ch in word[1:]:
        if ch != out[-1]:
            out.append(ch)
    return "".join(out)


def _bias_sigma(noise_scale: float) -> float:
    return BIAS_SIGMA_1X_DEG * noise_scale


def _jitter_sigma(noise_scale: float) -> float:
    return JITTER_SIGMA_1X_DEG * noise_scale


def simulate_word_trace(
    word: str,
    *,
    sample_hz: int,
    noise_scale: float = 1.0,
    seed: int,
    keys: dict[str, KeyCentreDegrees] | None = None,
    zero_noise: bool = False,
) -> GazeTrace:
    """
    Simulate a gaze swipe for `word`.

    Fixation on each letter key (consecutive duplicates collapsed), dwell
    U[150, 300] ms, 40 ms straight saccades, sampled at `sample_hz`.
    """
    if sample_hz not in (15, 30):
        raise ValueError("sample_hz must be 15 or 30")
    w = word.lower()
    if not w.isalpha():
        raise ValueError(f"word must be a–z: {word!r}")
    keys = keys or letter_key_centres_deg()
    letters = collapse_duplicate_letters(w)
    for ch in letters:
        if ch not in keys:
            raise KeyError(ch)

    rng = np.random.default_rng(seed)
    centres = np.array([[keys[ch].x_deg, keys[ch].y_deg] for ch in letters], dtype=np.float64)

    # Build piecewise-linear ideal path in time.
    timeline: list[dict[str, float]] = []
    t = 0.0
    for i, (x, y) in enumerate(centres):
        dwell = float(rng.uniform(DWELL_MS_MIN, DWELL_MS_MAX))
        timeline.append({"t0": t, "t1": t + dwell, "x0": x, "y0": y, "x1": x, "y1": y})
        t += dwell
        if i + 1 < len(centres):
            nx, ny = centres[i + 1]
            timeline.append(
                {
                    "t0": t,
                    "t1": t + SACCADE_MS,
                    "x0": x,
                    "y0": y,
                    "x1": nx,
                    "y1": ny,
                }
            )
            t += SACCADE_MS
    duration_ms = t
    dt = 1000.0 / sample_hz
    n = max(2, int(np.floor(duration_ms / dt)) + 1)
    t_ms = np.arange(n, dtype=np.float64) * dt
    t_ms = t_ms[t_ms <= duration_ms + 1e-9]
    if t_ms.size == 0:
        t_ms = np.array([0.0], dtype=np.float64)

    xs = np.empty(t_ms.shape, dtype=np.float64)
    ys = np.empty(t_ms.shape, dtype=np.float64)
    seg_i = 0
    for i, ti in enumerate(t_ms):
        while seg_i + 1 < len(timeline) and ti > timeline[seg_i]["t1"]:
            seg_i += 1
        seg = timeline[seg_i]
        span = max(1e-9, seg["t1"] - seg["t0"])
        u = (ti - seg["t0"]) / span
        u = float(np.clip(u, 0.0, 1.0))
        xs[i] = seg["x0"] + u * (seg["x1"] - seg["x0"])
        ys[i] = seg["y0"] + u * (seg["y1"] - seg["y0"])

    if not zero_noise:
        bias = rng.normal(0.0, _bias_sigma(noise_scale), size=2)
        xs = xs + bias[0] + rng.normal(0.0, _jitter_sigma(noise_scale), size=xs.shape)
        ys = ys + bias[1] + rng.normal(0.0, _jitter_sigma(noise_scale), size=ys.shape)
        # Blink dropout: remove ~2% of samples in runs of 3–6.
        keep = np.ones(xs.shape[0], dtype=bool)
        n_drop_target = int(round(BLINK_DROPOUT_RATE * xs.shape[0]))
        dropped = 0
        while dropped < n_drop_target and xs.shape[0] - dropped > 2:
            run = int(rng.integers(BLINK_RUN_MIN, BLINK_RUN_MAX + 1))
            start = int(rng.integers(0, max(1, xs.shape[0] - run + 1)))
            for j in range(start, min(xs.shape[0], start + run)):
                if keep[j] and dropped < n_drop_target:
                    keep[j] = False
                    dropped += 1
        t_ms = t_ms[keep]
        xs = xs[keep]
        ys = ys[keep]

    return GazeTrace(
        word=w,
        sample_hz=sample_hz,
        noise_scale=noise_scale,
        t_ms=t_ms,
        x_deg=xs,
        y_deg=ys,
    )

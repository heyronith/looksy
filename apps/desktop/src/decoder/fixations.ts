/**
 * Dispersion-threshold (I-DT) fixation detection for gaze swipes
 * (port of ml/looksy_ml/decoder/fixations.py).
 */

import { convolveEdgePadded, pairwiseMean } from "./numeric";
import type { Fixation, GazeTrace } from "./types";

export const DEFAULT_MIN_DURATION_MS = 100.0;
export const DEFAULT_DISPERSION_DEG = 2.0;
export const DEFAULT_SMOOTH_SAMPLES = 5;

export type FixationOptions = {
  minDurationMs?: number;
  dispersionDeg?: number;
  smoothSamples?: number;
};

/** Moving-average denoise before I-DT (helps under per-sample jitter). */
function smoothXY(
  x: ArrayLike<number>,
  y: ArrayLike<number>,
  samples: number,
): [ArrayLike<number>, ArrayLike<number>] {
  let k = Math.trunc(samples);
  if (k <= 1 || x.length < k) return [x, y];
  if (k % 2 === 0) k += 1;
  const ker = new Float64Array(k).fill(1.0 / k);
  return [convolveEdgePadded(x, ker), convolveEdgePadded(y, ker)];
}

/**
 * Optionally smooths gaze with a short moving average, then grows a window
 * while dispersion ((max_x − min_x) + (max_y − min_y)) stays ≤ `dispersionDeg`
 * and covers at least `minDurationMs`. Returns centroid and duration per fixation.
 */
export function detectFixations(
  tMs: ArrayLike<number>,
  xDeg: ArrayLike<number>,
  yDeg: ArrayLike<number>,
  options: FixationOptions = {},
): Fixation[] {
  const minDur = options.minDurationMs ?? DEFAULT_MIN_DURATION_MS;
  const maxDisp = options.dispersionDeg ?? DEFAULT_DISPERSION_DEG;
  const smooth = options.smoothSamples ?? DEFAULT_SMOOTH_SAMPLES;
  const n = tMs.length;
  if (n === 0) return [];
  const t = tMs;
  const [x, y] = smoothXY(xDeg, yDeg, smooth);

  const fixations: Fixation[] = [];
  let i = 0;
  while (i < n) {
    let j = i;
    while (j + 1 < n && t[j]! - t[i]! < minDur) j += 1;
    if (t[j]! - t[i]! < minDur) break;

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (let q = i; q <= j; q += 1) {
      const xv = x[q]!;
      const yv = y[q]!;
      if (xv < minX) minX = xv;
      if (xv > maxX) maxX = xv;
      if (yv < minY) minY = yv;
      if (yv > maxY) maxY = yv;
    }
    while (j + 1 < n) {
      const xv = x[j + 1]!;
      const yv = y[j + 1]!;
      const nMinX = xv < minX ? xv : minX;
      const nMaxX = xv > maxX ? xv : maxX;
      const nMinY = yv < minY ? yv : minY;
      const nMaxY = yv > maxY ? yv : maxY;
      if (nMaxX - nMinX + (nMaxY - nMinY) > maxDisp) break;
      minX = nMinX;
      maxX = nMaxX;
      minY = nMinY;
      maxY = nMaxY;
      j += 1;
    }
    const disp = maxX - minX + (maxY - minY);
    if (disp <= maxDisp && t[j]! - t[i]! >= minDur) {
      const len = j - i + 1;
      fixations.push({
        x_deg: pairwiseMean(x, i, len),
        y_deg: pairwiseMean(y, i, len),
        duration_ms: t[j]! - t[i]!,
        t_start_ms: t[i]!,
        t_end_ms: t[j]!,
      });
      i = j + 1;
    } else {
      i += 1;
    }
  }
  return fixations;
}

export function detectFixationsFromTrace(
  trace: GazeTrace,
  options: FixationOptions = {},
): Fixation[] {
  return detectFixations(trace.t_ms, trace.x_deg, trace.y_deg, options);
}

/**
 * Online affine correction in keyboard-degree space (Task 05.4).
 * Huber-weighted 2×3 affine with a ridge pull toward identity.
 */

import { INTERACTION } from "./interactionConstants";
import { applyAffine2x3Flat } from "../gaze/webEyeTrackSpikeRefit";
import { solveLinearSystem } from "../gaze/linalg";
import { wordKeyXY } from "../decoder/fixationAlign";
import { detectFixationsFromTrace } from "../decoder/fixations";
import { DEFAULT_ALIGN_PARAMS, V2_30_PARAMS } from "../decoder/params";
import type { Fixation, GazeTrace, KeyCentreMap } from "../decoder/types";
import { collapseDuplicateLetters } from "../decoder/simulate";

export const IDENTITY_AFFINE_2X3 = [1, 0, 0, 0, 1, 0] as const;

export type AffinePair = {
  src: { x: number; y: number };
  dst: { x: number; y: number };
};

export type OnlineAffineState = {
  /** Row-major 2×3. */
  matrix: number[];
  pairs: AffinePair[];
};

export function identityOnlineAffine(): OnlineAffineState {
  return { matrix: [...IDENTITY_AFFINE_2X3], pairs: [] };
}

export function applyOnlineAffine(
  matrix: readonly number[],
  p: { x: number; y: number },
): { x: number; y: number } {
  return applyAffine2x3Flat([...matrix], p);
}

export function transformTrace(
  trace: GazeTrace,
  matrix: readonly number[],
): GazeTrace {
  const x_deg: number[] = [];
  const y_deg: number[] = [];
  for (let i = 0; i < trace.x_deg.length; i += 1) {
    const p = applyOnlineAffine(matrix, {
      x: trace.x_deg[i]!,
      y: trace.y_deg[i]!,
    });
    x_deg.push(p.x);
    y_deg.push(p.y);
  }
  const t_ms: number[] = [];
  for (let i = 0; i < trace.t_ms.length; i += 1) t_ms.push(trace.t_ms[i]!);
  return { t_ms, x_deg, y_deg };
}

/**
 * Backtrack DP matches into fixation → key-centre pairs.
 *
 * DP runs on `alignFixations` (already in keyboard space). Pair `src` always
 * comes from `rawFixations` at the same index so the fitted matrix maps
 * raw → keyboard.
 */
export function fixationKeyPairs(
  alignFixations: readonly Fixation[],
  word: string,
  keys: KeyCentreMap,
  rawFixations: readonly Fixation[] = alignFixations,
): AffinePair[] {
  const letters = collapseDuplicateLetters(word.toLowerCase());
  if (!letters.length || !alignFixations.length) return [];
  if (rawFixations.length !== alignFixations.length) {
    throw new Error("rawFixations and alignFixations must be the same length");
  }
  const keyXY = wordKeyXY(word, keys);
  const params = DEFAULT_ALIGN_PARAMS;
  const m = alignFixations.length;
  const n = letters.length;
  const cols = n + 1;
  const dp = new Float64Array((m + 1) * cols).fill(1e12);
  const bt = new Uint8Array((m + 1) * cols);
  const OP_MATCH = 0;
  const OP_SKIP = 1;
  const OP_EXTRA = 2;
  dp[0] = 0;
  for (let j = 1; j <= n; j += 1) {
    dp[j] = dp[j - 1]! + params.skip_key_penalty;
    bt[j] = OP_SKIP;
  }
  for (let i = 1; i <= m; i += 1) {
    const f = alignFixations[i - 1]!;
    let pen = params.extra_fix_penalty;
    if (f.duration_ms < params.short_fix_ms) pen *= params.short_extra_scale;
    dp[i * cols] = dp[(i - 1) * cols]! + pen;
    bt[i * cols] = OP_EXTRA;
  }
  const twoSigmaSq = 2 * params.sigma_deg * params.sigma_deg;
  for (let i = 1; i <= m; i += 1) {
    const f = alignFixations[i - 1]!;
    let pen = params.extra_fix_penalty;
    if (f.duration_ms < params.short_fix_ms) pen *= params.short_extra_scale;
    const row = i * cols;
    const prev = (i - 1) * cols;
    for (let j = 1; j <= n; j += 1) {
      const dx = f.x_deg - keyXY[(j - 1) * 2]!;
      const dy = f.y_deg - keyXY[(j - 1) * 2 + 1]!;
      const match = dp[prev + j - 1]! + (dx * dx + dy * dy) / twoSigmaSq;
      const skip = dp[row + j - 1]! + params.skip_key_penalty;
      const extra = dp[prev + j]! + pen;
      let best = match;
      let op = OP_MATCH;
      if (skip < best) {
        best = skip;
        op = OP_SKIP;
      }
      if (extra < best) {
        best = extra;
        op = OP_EXTRA;
      }
      dp[row + j] = best;
      bt[row + j] = op;
    }
  }
  const pairs: AffinePair[] = [];
  let i = m;
  let j = n;
  while (i > 0 || j > 0) {
    const op = bt[i * cols + j]!;
    if (i === 0) {
      j -= 1;
      continue;
    }
    if (j === 0) {
      i -= 1;
      continue;
    }
    if (op === OP_MATCH) {
      const raw = rawFixations[i - 1]!;
      pairs.push({
        src: { x: raw.x_deg, y: raw.y_deg },
        dst: { x: keyXY[(j - 1) * 2]!, y: keyXY[(j - 1) * 2 + 1]! },
      });
      i -= 1;
      j -= 1;
    } else if (op === OP_SKIP) {
      j -= 1;
    } else {
      i -= 1;
    }
  }
  pairs.reverse();
  return pairs;
}

/**
 * Detect fixations on the raw trace; align DP on centres transformed by the
 * current matrix; store raw centres as pair.src. The fitted matrix always
 * maps raw → keyboard space.
 */
export function pairsFromLabeledRawTrace(options: {
  rawTrace: GazeTrace;
  labelWord: string;
  keys: KeyCentreMap;
  /** Current raw→keyboard matrix (identity before the first refit). */
  matrix: readonly number[];
}): AffinePair[] {
  const rawFixations = detectFixationsFromTrace(options.rawTrace, {
    minDurationMs: V2_30_PARAMS.min_duration_ms,
    dispersionDeg: V2_30_PARAMS.dispersion_deg,
    smoothSamples: V2_30_PARAMS.smooth_samples,
  });
  if (!rawFixations.length) return [];
  const alignFixations = rawFixations.map((f) => {
    const t = applyOnlineAffine(options.matrix, { x: f.x_deg, y: f.y_deg });
    return { ...f, x_deg: t.x, y_deg: t.y };
  });
  return fixationKeyPairs(
    alignFixations,
    options.labelWord,
    options.keys,
    rawFixations,
  );
}

/** @deprecated Prefer {@link pairsFromLabeledRawTrace}. */
export function pairsFromLabeledTrace(options: {
  trace: GazeTrace;
  labelWord: string;
  keys: KeyCentreMap;
}): AffinePair[] {
  return pairsFromLabeledRawTrace({
    rawTrace: options.trace,
    labelWord: options.labelWord,
    keys: options.keys,
    matrix: IDENTITY_AFFINE_2X3,
  });
}

/** Median residual of pairs under a candidate matrix (degrees). */
export function medianPairResidualDeg(
  matrix: readonly number[],
  pairs: readonly AffinePair[],
): number | null {
  if (!pairs.length) return null;
  const errs = pairs.map((p) => {
    const pred = applyOnlineAffine(matrix, p.src);
    return Math.hypot(pred.x - p.dst.x, pred.y - p.dst.y);
  });
  errs.sort((a, b) => a - b);
  const mid = errs.length >> 1;
  return errs.length % 2 === 1
    ? errs[mid]!
    : (errs[mid - 1]! + errs[mid]!) / 2;
}

/**
 * Fit a 2×3 affine src→dst with Huber weights and ridge pull toward identity
 * on the linear part (a00→1, a11→1, off-diagonals→0). Translation unpenalized.
 */
export function fitHuberRidgeAffineTowardIdentity(
  pairs: readonly AffinePair[],
  options?: { huberDeltaDeg?: number; ridge?: number },
): number[] {
  if (pairs.length < 3) return [...IDENTITY_AFFINE_2X3];
  const delta =
    options?.huberDeltaDeg ?? INTERACTION.swipeLabOnlineAffineHuberDeltaDeg;
  const ridge = options?.ridge ?? INTERACTION.swipeLabOnlineAffineRidge;

  // Identity warm-start, then IRLS.
  let matrix: number[] = [...IDENTITY_AFFINE_2X3];
  for (let iter = 0; iter < 8; iter += 1) {
    const next = irlsStep(pairs, matrix, delta, ridge);
    let maxDiff = 0;
    for (let k = 0; k < 6; k += 1) {
      maxDiff = Math.max(maxDiff, Math.abs(next[k]! - matrix[k]!));
    }
    matrix = next;
    if (maxDiff < 1e-6) break;
  }
  return matrix;
}

function irlsStep(
  pairs: readonly AffinePair[],
  current: readonly number[],
  delta: number,
  ridge: number,
): number[] {
  // Separate X and Y rows of the 2×3: [a00,a01,a02] and [a10,a11,a12].
  const phi: number[][] = [];
  const yx: number[] = [];
  const yy: number[] = [];
  const weights: number[] = [];

  for (const p of pairs) {
    const pred = applyOnlineAffine(current, p.src);
    const rx = pred.x - p.dst.x;
    const ry = pred.y - p.dst.y;
    const r = Math.hypot(rx, ry);
    const w = r <= delta ? 1 : delta / Math.max(r, 1e-9);
    weights.push(w);
    phi.push([p.src.x, p.src.y, 1]);
    yx.push(p.dst.x);
    yy.push(p.dst.y);
  }

  const betaX = weightedRidgeToward(
    phi,
    yx,
    weights,
    ridge,
    [1, 0, 0], // a00,a01,a02 target
  );
  const betaY = weightedRidgeToward(
    phi,
    yy,
    weights,
    ridge,
    [0, 1, 0], // a10,a11,a12 target
  );
  return [betaX[0]!, betaX[1]!, betaX[2]!, betaY[0]!, betaY[1]!, betaY[2]!];
}

/**
 * Weighted ridge: argmin Σ w (φ·β − y)² + λ Σ_{j in 0,1} (β_j − target_j)²
 * (translation β_2 unpenalized).
 */
function weightedRidgeToward(
  phi: number[][],
  y: number[],
  weights: number[],
  lambda: number,
  target: readonly [number, number, number],
): number[] {
  const p = 3;
  const ata: number[][] = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  const aty = [0, 0, 0];
  for (let i = 0; i < phi.length; i += 1) {
    const row = phi[i]!;
    const w = weights[i]!;
    const yi = y[i]!;
    for (let j = 0; j < p; j += 1) {
      aty[j]! += w * row[j]! * yi;
      for (let k = 0; k < p; k += 1) {
        ata[j]![k]! += w * row[j]! * row[k]!;
      }
    }
  }
  // Ridge on linear coeffs toward target (indices 0 and 1).
  for (const j of [0, 1] as const) {
    ata[j]![j]! += lambda;
    aty[j]! += lambda * target[j]!;
  }
  return solveLinearSystem(ata, aty);
}

export function maybeRefitOnlineAffine(
  state: OnlineAffineState,
  newPairs: readonly AffinePair[],
  minPairs = INTERACTION.swipeLabOnlineAffineMinPairs,
): OnlineAffineState {
  const pairs = [...state.pairs, ...newPairs];
  if (pairs.length < minPairs) {
    return { matrix: state.matrix, pairs };
  }
  return {
    matrix: fitHuberRidgeAffineTowardIdentity(pairs),
    pairs,
  };
}

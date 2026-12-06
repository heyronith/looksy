/**
 * Dynamic-programming alignment of fixations to collapsed key sequences
 * (port of ml/looksy_ml/decoder/fixation_align.py).
 */

import { DEFAULT_ALIGN_PARAMS } from "./params";
import { collapseDuplicateLetters } from "./simulate";
import type { AlignParams, AlignResult, Fixation, KeyCentreMap } from "./types";

const OP_MATCH = 0;
const OP_SKIP_KEY = 1;
const OP_EXTRA_FIX = 2;

function extraPenalty(f: Fixation, p: AlignParams): number {
  let pen = p.extra_fix_penalty;
  if (f.duration_ms < p.short_fix_ms) pen *= p.short_extra_scale;
  return pen;
}

/**
 * Align a fixation sequence (length M) to key centres (flat [x0,y0,x1,y1,…],
 * length N) with DP. Operations: match, skip key (deletion), extra fixation
 * (insertion). Returns alignment cost and duration-weighted bias of matches.
 */
export function alignFixationsToKeys(
  fixations: readonly Fixation[],
  keyXY: ArrayLike<number>,
  params: AlignParams = DEFAULT_ALIGN_PARAMS,
  bias: readonly [number, number] = [0.0, 0.0],
): AlignResult {
  const p = params;
  const m = fixations.length;
  const n = keyXY.length >> 1;
  if (m === 0 && n === 0) return { cost: 0, n_matched: 0, bias_x: 0, bias_y: 0 };
  if (m === 0) {
    return { cost: p.skip_key_penalty * n, n_matched: 0, bias_x: 0, bias_y: 0 };
  }
  if (n === 0) {
    let cost = 0;
    for (const f of fixations) cost += extraPenalty(f, p);
    return { cost, n_matched: 0, bias_x: 0, bias_y: 0 };
  }

  const [bx, by] = bias;
  const cols = n + 1;
  const dp = new Float64Array((m + 1) * cols).fill(1e12);
  const bt = new Uint8Array((m + 1) * cols);
  dp[0] = 0.0;
  for (let j = 1; j <= n; j += 1) {
    dp[j] = dp[j - 1]! + p.skip_key_penalty;
    bt[j] = OP_SKIP_KEY;
  }
  for (let i = 1; i <= m; i += 1) {
    dp[i * cols] = dp[(i - 1) * cols]! + extraPenalty(fixations[i - 1]!, p);
    bt[i * cols] = OP_EXTRA_FIX;
  }

  const twoSigmaSq = 2.0 * p.sigma_deg * p.sigma_deg;
  for (let i = 1; i <= m; i += 1) {
    const f = fixations[i - 1]!;
    const fx = f.x_deg - bx;
    const fy = f.y_deg - by;
    const pen = extraPenalty(f, p);
    const row = i * cols;
    const prev = (i - 1) * cols;
    for (let j = 1; j <= n; j += 1) {
      const dx = fx - keyXY[(j - 1) * 2]!;
      const dy = fy - keyXY[(j - 1) * 2 + 1]!;
      const match = dp[prev + j - 1]! + (dx * dx + dy * dy) / twoSigmaSq;
      const skip = dp[row + j - 1]! + p.skip_key_penalty;
      const extra = dp[prev + j]! + pen;
      let best = match;
      let op = OP_MATCH;
      if (skip < best) {
        best = skip;
        op = OP_SKIP_KEY;
      }
      if (extra < best) {
        best = extra;
        op = OP_EXTRA_FIX;
      }
      dp[row + j] = best;
      bt[row + j] = op;
    }
  }

  // Backtrack matches (end → start, same order as Python) for bias estimation.
  let i = m;
  let j = n;
  let nMatched = 0;
  let sx = 0.0;
  let sy = 0.0;
  let wsum = 0.0;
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
      const f = fixations[i - 1]!;
      const w = Math.max(1.0, f.duration_ms);
      sx += w * (f.x_deg - keyXY[(j - 1) * 2]!);
      sy += w * (f.y_deg - keyXY[(j - 1) * 2 + 1]!);
      wsum += w;
      nMatched += 1;
      i -= 1;
      j -= 1;
    } else if (op === OP_SKIP_KEY) {
      j -= 1;
    } else {
      i -= 1;
    }
  }

  return {
    cost: dp[m * cols + n]!,
    n_matched: nMatched,
    bias_x: nMatched ? sx / wsum : 0.0,
    bias_y: nMatched ? sy / wsum : 0.0,
  };
}

/** Flat [x0,y0,…] key centres for a word's collapsed letter sequence. */
export function wordKeyXY(word: string, keys: KeyCentreMap): Float64Array {
  const letters = collapseDuplicateLetters(word.toLowerCase());
  const out = new Float64Array(letters.length * 2);
  for (let i = 0; i < letters.length; i += 1) {
    const k = keys[letters[i]!];
    if (!k) throw new Error(`missing key centre for '${letters[i]}'`);
    out[i * 2] = k.x_deg;
    out[i * 2 + 1] = k.y_deg;
  }
  return out;
}

/**
 * Align fixations to a word's collapsed key centres; optionally re-score
 * after removing the duration-weighted bias of the first pass.
 */
export function alignWord(
  fixations: readonly Fixation[],
  word: string,
  keys: KeyCentreMap,
  options: {
    params?: AlignParams;
    refineBias?: boolean;
    /** Fixed bias subtracted from fixations (Task 05.6 measured noise). */
    bias?: readonly [number, number];
    keyXY?: ArrayLike<number>;
  } = {},
): AlignResult {
  const params = options.params ?? DEFAULT_ALIGN_PARAMS;
  const keyXY = options.keyXY ?? wordKeyXY(word, keys);
  if (options.bias) {
    const withBias = alignFixationsToKeys(
      fixations,
      keyXY,
      params,
      options.bias,
    );
    return {
      cost: withBias.cost,
      n_matched: withBias.n_matched,
      bias_x: options.bias[0],
      bias_y: options.bias[1],
    };
  }
  const first = alignFixationsToKeys(fixations, keyXY, params);
  if (options.refineBias === false || first.n_matched === 0) return first;
  const second = alignFixationsToKeys(fixations, keyXY, params, [
    first.bias_x,
    first.bias_y,
  ]);
  return {
    cost: second.cost,
    n_matched: second.n_matched,
    bias_x: first.bias_x,
    bias_y: first.bias_y,
  };
}

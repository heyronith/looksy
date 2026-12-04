/** Train-only standardization of expanded ridge basis features. */

export const FEATURE_NORM_EPS = 1e-6;

export type FeatureNormStats = {
  mean: number[];
  std: number[];
  /** Floor applied to std for near-zero variance columns. */
  eps: number;
};

/**
 * Fit per-column mean/std on training basis rows only.
 * Column 0 (bias) is never standardized — ridge leaves it unpenalized.
 * Near-zero variance → std clamped to `eps` so apply stays finite.
 */
export function fitFeatureNorm(
  rows: number[][],
  eps: number = FEATURE_NORM_EPS,
): FeatureNormStats {
  if (!rows.length) {
    throw new Error("Cannot fit feature normalization without training rows");
  }
  const dim = rows[0]!.length;
  const mean = new Array(dim).fill(0);
  const std = new Array(dim).fill(0);

  for (const row of rows) {
    if (row.length !== dim) {
      throw new Error("Inconsistent basis row length for feature normalization");
    }
    for (let j = 1; j < dim; j += 1) mean[j]! += row[j]!;
  }
  for (let j = 1; j < dim; j += 1) mean[j]! /= rows.length;

  // Bias stays raw 1.
  mean[0] = 0;
  std[0] = 1;

  if (rows.length === 1) {
    for (let j = 1; j < dim; j += 1) std[j] = eps;
    return { mean, std, eps };
  }

  for (const row of rows) {
    for (let j = 1; j < dim; j += 1) {
      const d = row[j]! - mean[j]!;
      std[j]! += d * d;
    }
  }
  for (let j = 1; j < dim; j += 1) {
    const s = Math.sqrt(std[j]! / (rows.length - 1));
    std[j] = s < eps ? eps : s;
  }
  return { mean, std, eps };
}

export function applyFeatureNorm(
  values: number[],
  stats: FeatureNormStats,
): number[] {
  const n = Math.min(values.length, stats.mean.length, stats.std.length);
  const out = new Array(n);
  if (n > 0) out[0] = 1; // preserve bias for unpenalized ridge intercept
  for (let i = 1; i < n; i += 1) {
    const s = Math.max(stats.std[i]!, stats.eps);
    out[i] = (values[i]! - stats.mean[i]!) / s;
  }
  return out;
}

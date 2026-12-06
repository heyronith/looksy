/**
 * Measured noise model for swipe lab v2 (Task 05.6).
 * σ / bias from the post-calib 12-letter glance check; soft per-key likelihood.
 */

import { MAD_TO_SIGMA } from "./glanceLabStats";
import { median } from "./glanceLabDistance";

/** Gate fails when median Euclidean glance error exceeds this. */
export const SWIPE_LAB_V2_GATE_MEDIAN_DEG = 2.6;

/** Decoder σ floor (degrees). */
export const SWIPE_LAB_V2_SIGMA_FLOOR_DEG = 1.0;

export type GlanceCheckSample = {
  /** Gaze − target, degrees. */
  dxDeg: number;
  dyDeg: number;
};

export type GlanceCheckStats = {
  n: number;
  medianErrDeg: number | null;
  biasDxDeg: number;
  biasDyDeg: number;
  sigmaXDeg: number;
  sigmaYDeg: number;
  /** σ used by the DP aligner = mean(σx, σy) after floor. */
  alignSigmaDeg: number;
  gatePass: boolean;
};

function robustSigma(values: readonly number[], center: number): number {
  if (!values.length) return SWIPE_LAB_V2_SIGMA_FLOOR_DEG;
  const m = median(values.map((v) => Math.abs(v - center)));
  if (m == null) return SWIPE_LAB_V2_SIGMA_FLOOR_DEG;
  return Math.max(SWIPE_LAB_V2_SIGMA_FLOOR_DEG, MAD_TO_SIGMA * m);
}

/** Aggregate 12-letter glance-check samples into σ / bias / gate. */
export function computeGlanceCheckStats(
  samples: readonly GlanceCheckSample[],
  gateThresholdDeg = SWIPE_LAB_V2_GATE_MEDIAN_DEG,
): GlanceCheckStats {
  if (!samples.length) {
    return {
      n: 0,
      medianErrDeg: null,
      biasDxDeg: 0,
      biasDyDeg: 0,
      sigmaXDeg: SWIPE_LAB_V2_SIGMA_FLOOR_DEG,
      sigmaYDeg: SWIPE_LAB_V2_SIGMA_FLOOR_DEG,
      alignSigmaDeg: SWIPE_LAB_V2_SIGMA_FLOOR_DEG,
      gatePass: false,
    };
  }
  const dxs = samples.map((s) => s.dxDeg);
  const dys = samples.map((s) => s.dyDeg);
  const biasDxDeg = median(dxs) ?? 0;
  const biasDyDeg = median(dys) ?? 0;
  const errs = samples.map((s) => Math.hypot(s.dxDeg, s.dyDeg));
  const medianErrDeg = median(errs);
  const sigmaXDeg = robustSigma(dxs, biasDxDeg);
  const sigmaYDeg = robustSigma(dys, biasDyDeg);
  const alignSigmaDeg = Math.max(
    SWIPE_LAB_V2_SIGMA_FLOOR_DEG,
    (sigmaXDeg + sigmaYDeg) / 2,
  );
  return {
    n: samples.length,
    medianErrDeg,
    biasDxDeg,
    biasDyDeg,
    sigmaXDeg,
    sigmaYDeg,
    alignSigmaDeg,
    gatePass:
      medianErrDeg != null && medianErrDeg <= gateThresholdDeg,
  };
}

/**
 * Soft per-key likelihood under anisotropic Gaussian noise after bias removal.
 * Returns unnormalized weights (caller normalizes).
 */
export function keyLikelihoods(options: {
  xDeg: number;
  yDeg: number;
  keys: Record<string, { x_deg: number; y_deg: number }>;
  sigmaXDeg: number;
  sigmaYDeg: number;
  biasDxDeg?: number;
  biasDyDeg?: number;
}): { id: string; likelihood: number }[] {
  const bx = options.biasDxDeg ?? 0;
  const by = options.biasDyDeg ?? 0;
  const sx = Math.max(SWIPE_LAB_V2_SIGMA_FLOOR_DEG, options.sigmaXDeg);
  const sy = Math.max(SWIPE_LAB_V2_SIGMA_FLOOR_DEG, options.sigmaYDeg);
  const fx = options.xDeg - bx;
  const fy = options.yDeg - by;
  const out: { id: string; likelihood: number }[] = [];
  for (const [id, k] of Object.entries(options.keys)) {
    const dx = (fx - k.x_deg) / sx;
    const dy = (fy - k.y_deg) / sy;
    out.push({ id, likelihood: Math.exp(-0.5 * (dx * dx + dy * dy)) });
  }
  return out;
}

/** Normalize likelihoods to a posterior; optional top-K keep. */
export function keyPosteriors(
  likelihoods: readonly { id: string; likelihood: number }[],
  topK?: number,
): { id: string; p: number }[] {
  const sum = likelihoods.reduce((s, L) => s + L.likelihood, 0);
  if (!(sum > 0)) return [];
  const ranked = [...likelihoods]
    .map((L) => ({ id: L.id, p: L.likelihood / sum }))
    .sort((a, b) => b.p - a.p);
  return topK != null ? ranked.slice(0, topK) : ranked;
}

/** Build V2 align params with measured σ (shape term stays in shark params). */
export function measuredAlignParams(alignSigmaDeg: number): {
  sigma_deg: number;
  skip_key_penalty: number;
  extra_fix_penalty: number;
  short_fix_ms: number;
  short_extra_scale: number;
} {
  return {
    sigma_deg: Math.max(SWIPE_LAB_V2_SIGMA_FLOOR_DEG, alignSigmaDeg),
    skip_key_penalty: 3.5,
    extra_fix_penalty: 3.0,
    short_fix_ms: 80.0,
    short_extra_scale: 0.4,
  };
}

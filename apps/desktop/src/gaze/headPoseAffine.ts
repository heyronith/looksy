import { isFitEligibleTargetId } from "./fitCalibration";
import { FEATURE_NORM_EPS, type FeatureNormStats } from "./featureNorm";
import { median, percentile, ridgeRegression } from "./linalg";
import type { MinimalIrisFeatures } from "./minimalIrisAffine";
import type { CollectedSample, PlaneBounds, Point2 } from "./types";

/** Tiny ridge for numerical stability — not a λ sweep. */
const HEAD_RIDGE = 1e-4;

export type HeadPoseFeatures = MinimalIrisFeatures & {
  yaw: number;
  pitch: number;
};

export type HeadCompensatedAffineModel = {
  kind: "head_compensated_affine";
  /** Train-only standardization of [u, v, yaw, pitch] (bias untouched). */
  featNorm: FeatureNormStats;
  /** φ = [1, u_z, v_z, yaw_z, pitch_z] → (x, y). */
  betaX: number[];
  betaY: number[];
  trainSampleCount: number;
  note: string;
};

export type HeadAffineEval = {
  heldOutMedianPx: number | null;
  heldOutP90Px: number | null;
  heldOutMedianAbsDxPx: number | null;
  heldOutMedianAbsDyPx: number | null;
  signedBiasDxPx: number | null;
  signedBiasDyPx: number | null;
  trainRmseNorm: number | null;
  note: string;
};

function fitFeatNorm(
  samples: CollectedSample[],
  feats: Array<HeadPoseFeatures | null>,
): FeatureNormStats {
  const rows: number[][] = [];
  for (let i = 0; i < samples.length; i += 1) {
    const s = samples[i]!;
    const f = feats[i];
    if (!f || !isFitEligibleTargetId(s.targetId)) continue;
    rows.push([1, f.u, f.v, f.yaw, f.pitch]);
  }
  if (rows.length < 6) {
    throw new Error(
      `Need ≥6 fit samples for head-pose feature norm (got ${rows.length})`,
    );
  }
  const dim = 5;
  const mean = new Array(dim).fill(0);
  const std = new Array(dim).fill(0);
  mean[0] = 0;
  std[0] = 1;
  for (const row of rows) {
    for (let j = 1; j < dim; j += 1) mean[j]! += row[j]!;
  }
  for (let j = 1; j < dim; j += 1) mean[j]! /= rows.length;
  if (rows.length === 1) {
    for (let j = 1; j < dim; j += 1) std[j] = FEATURE_NORM_EPS;
    return { mean, std, eps: FEATURE_NORM_EPS };
  }
  for (const row of rows) {
    for (let j = 1; j < dim; j += 1) {
      const d = row[j]! - mean[j]!;
      std[j]! += d * d;
    }
  }
  for (let j = 1; j < dim; j += 1) {
    const s = Math.sqrt(std[j]! / (rows.length - 1));
    std[j] = s < FEATURE_NORM_EPS ? FEATURE_NORM_EPS : s;
  }
  return { mean, std, eps: FEATURE_NORM_EPS };
}

function zPhi(f: HeadPoseFeatures, norm: FeatureNormStats): number[] {
  const raw = [1, f.u, f.v, f.yaw, f.pitch];
  const out = [1, 0, 0, 0, 0];
  for (let i = 1; i < 5; i += 1) {
    out[i] = (raw[i]! - norm.mean[i]!) / Math.max(norm.std[i]!, norm.eps);
  }
  return out;
}

/**
 * Simple affine with eye-width UV + head yaw/pitch.
 * Train-only standardization; test/val/revisit/late never enter fit or norm.
 */
export function fitHeadCompensatedAffine(options: {
  samples: CollectedSample[];
  feats: Array<HeadPoseFeatures | null>;
}): HeadCompensatedAffineModel {
  if (options.samples.length !== options.feats.length) {
    throw new Error("samples/feats length mismatch");
  }
  const featNorm = fitFeatNorm(options.samples, options.feats);
  const phi: number[][] = [];
  const yx: number[] = [];
  const yy: number[] = [];
  let note = "";
  for (let i = 0; i < options.samples.length; i += 1) {
    const s = options.samples[i]!;
    const f = options.feats[i];
    if (!f || !isFitEligibleTargetId(s.targetId)) continue;
    phi.push(zPhi(f, featNorm));
    yx.push(s.target.x);
    yy.push(s.target.y);
    note = f.note;
  }
  if (phi.length < 6) {
    throw new Error(
      `Need ≥6 fit samples for head-compensated affine (got ${phi.length})`,
    );
  }
  return {
    kind: "head_compensated_affine",
    featNorm,
    betaX: ridgeRegression(phi, yx, HEAD_RIDGE),
    betaY: ridgeRegression(phi, yy, HEAD_RIDGE),
    trainSampleCount: phi.length,
    note:
      note ||
      "Eye-width UV + yaw/pitch; train-only z-score; affine [1,u,v,yaw,pitch].",
  };
}

export function predictHeadCompensatedAffine(
  model: HeadCompensatedAffineModel,
  f: HeadPoseFeatures,
): Point2 {
  const phi = zPhi(f, model.featNorm);
  let x = 0;
  let y = 0;
  for (let i = 0; i < 5; i += 1) {
    x += model.betaX[i]! * phi[i]!;
    y += model.betaY[i]! * phi[i]!;
  }
  return { x, y };
}

export function evaluateHeadCompensatedAffine(options: {
  model: HeadCompensatedAffineModel;
  samples: CollectedSample[];
  feats: Array<HeadPoseFeatures | null>;
  evalTargetFilter: (targetId: string) => boolean;
  calibrationPlane: PlaneBounds;
}): HeadAffineEval {
  const abs: number[] = [];
  const absDx: number[] = [];
  const absDy: number[] = [];
  const signedDx: number[] = [];
  const signedDy: number[] = [];
  const trainRes: number[] = [];

  for (let i = 0; i < options.samples.length; i += 1) {
    const s = options.samples[i]!;
    const f = options.feats[i];
    if (!f) continue;
    const pred = predictHeadCompensatedAffine(options.model, f);
    const dx = (pred.x - s.target.x) * options.calibrationPlane.width;
    const dy = (pred.y - s.target.y) * options.calibrationPlane.height;
    if (isFitEligibleTargetId(s.targetId)) {
      trainRes.push(Math.hypot(pred.x - s.target.x, pred.y - s.target.y));
    }
    if (!options.evalTargetFilter(s.targetId)) continue;
    abs.push(Math.hypot(dx, dy));
    absDx.push(Math.abs(dx));
    absDy.push(Math.abs(dy));
    signedDx.push(dx);
    signedDy.push(dy);
  }

  const mean = (xs: number[]) =>
    xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;

  return {
    heldOutMedianPx: median(abs),
    heldOutP90Px: percentile(abs, 90),
    heldOutMedianAbsDxPx: median(absDx),
    heldOutMedianAbsDyPx: median(absDy),
    signedBiasDxPx: mean(signedDx),
    signedBiasDyPx: mean(signedDy),
    trainRmseNorm: trainRes.length
      ? Math.sqrt(trainRes.reduce((s, e) => s + e * e, 0) / trainRes.length)
      : null,
    note: options.model.note,
  };
}

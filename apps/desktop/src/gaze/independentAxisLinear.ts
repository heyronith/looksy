import { isFitEligibleTargetId } from "./fitCalibration";
import { FEATURE_NORM_EPS, type FeatureNormStats } from "./featureNorm";
import { median, percentile, ridgeRegression } from "./linalg";
import type { MinimalIrisFeatures } from "./minimalIrisAffine";
import type { CollectedSample, PlaneBounds, Point2 } from "./types";

/** Tiny ridge for numerical stability — not a λ sweep. */
const STABLE_RIDGE = 1e-4;

export type IndependentAxisModel = {
  kind: "independent_axis";
  /** Train-only standardization of raw (u,v). */
  uvNorm: FeatureNormStats;
  /** x = ax0 + ax1 * u_z (v unused). */
  ax: number[];
  /** y = ay0 + ay1 * v_z (u unused). */
  ay: number[];
  trainSampleCount: number;
  note: string;
};

export type StandardizedAffineModel = {
  kind: "standardized_affine";
  uvNorm: FeatureNormStats;
  /** φ = [1, u_z, v_z] → (x, y). */
  betaX: number[];
  betaY: number[];
  trainSampleCount: number;
  note: string;
};

export type StableUvEval = {
  heldOutMedianPx: number | null;
  heldOutP90Px: number | null;
  heldOutMedianAbsDxPx: number | null;
  heldOutMedianAbsDyPx: number | null;
  signedBiasDxPx: number | null;
  signedBiasDyPx: number | null;
  trainRmseNorm: number | null;
  note: string;
};

function fitUvNorm(
  samples: CollectedSample[],
  uv: Array<MinimalIrisFeatures | null>,
): FeatureNormStats {
  const us: number[] = [];
  const vs: number[] = [];
  for (let i = 0; i < samples.length; i += 1) {
    const s = samples[i]!;
    const f = uv[i];
    if (!f || !isFitEligibleTargetId(s.targetId)) continue;
    us.push(f.u);
    vs.push(f.v);
  }
  if (us.length < 6) {
    throw new Error(`Need ≥6 fit UV samples for train-only norm (got ${us.length})`);
  }
  const meanU = us.reduce((a, b) => a + b, 0) / us.length;
  const meanV = vs.reduce((a, b) => a + b, 0) / vs.length;
  let varU = 0;
  let varV = 0;
  for (let i = 0; i < us.length; i += 1) {
    varU += (us[i]! - meanU) ** 2;
    varV += (vs[i]! - meanV) ** 2;
  }
  const denom = Math.max(1, us.length - 1);
  const stdU = Math.sqrt(varU / denom);
  const stdV = Math.sqrt(varV / denom);
  return {
    // Layout [bias unused, u, v] so applyFeatureNorm can standardize u/v.
    mean: [0, meanU, meanV],
    std: [1, Math.max(stdU, FEATURE_NORM_EPS), Math.max(stdV, FEATURE_NORM_EPS)],
    eps: FEATURE_NORM_EPS,
  };
}

function zPair(
  f: MinimalIrisFeatures,
  norm: FeatureNormStats,
): { u: number; v: number } {
  const u = (f.u - norm.mean[1]!) / Math.max(norm.std[1]!, norm.eps);
  const v = (f.v - norm.mean[2]!) / Math.max(norm.std[2]!, norm.eps);
  return { u, v };
}

/**
 * Independent-axis linear maps on eye-width UV with train-only standardization:
 * x ≈ f(u_z), y ≈ f(v_z). No cross terms, no polynomial expansion.
 */
export function fitIndependentAxisLinear(options: {
  samples: CollectedSample[];
  uv: Array<MinimalIrisFeatures | null>;
}): IndependentAxisModel {
  if (options.samples.length !== options.uv.length) {
    throw new Error("samples/uv length mismatch");
  }
  const uvNorm = fitUvNorm(options.samples, options.uv);
  const phiX: number[][] = [];
  const phiY: number[][] = [];
  const yx: number[] = [];
  const yy: number[] = [];
  let note = "";
  for (let i = 0; i < options.samples.length; i += 1) {
    const s = options.samples[i]!;
    const f = options.uv[i];
    if (!f || !isFitEligibleTargetId(s.targetId)) continue;
    const z = zPair(f, uvNorm);
    phiX.push([1, z.u]);
    phiY.push([1, z.v]);
    yx.push(s.target.x);
    yy.push(s.target.y);
    note = f.note;
  }
  if (phiX.length < 6) {
    throw new Error(`Need ≥6 fit samples for independent-axis (got ${phiX.length})`);
  }
  return {
    kind: "independent_axis",
    uvNorm,
    ax: ridgeRegression(phiX, yx, STABLE_RIDGE),
    ay: ridgeRegression(phiY, yy, STABLE_RIDGE),
    trainSampleCount: phiX.length,
    note:
      note ||
      "Eye-width binocular iris; train-only UV z-score; independent-axis linear.",
  };
}

/**
 * Minimal affine [1,u_z,v_z]→(x,y) with the same train-only UV standardization.
 */
export function fitStandardizedMinimalAffine(options: {
  samples: CollectedSample[];
  uv: Array<MinimalIrisFeatures | null>;
}): StandardizedAffineModel {
  if (options.samples.length !== options.uv.length) {
    throw new Error("samples/uv length mismatch");
  }
  const uvNorm = fitUvNorm(options.samples, options.uv);
  const phi: number[][] = [];
  const yx: number[] = [];
  const yy: number[] = [];
  let note = "";
  for (let i = 0; i < options.samples.length; i += 1) {
    const s = options.samples[i]!;
    const f = options.uv[i];
    if (!f || !isFitEligibleTargetId(s.targetId)) continue;
    const z = zPair(f, uvNorm);
    phi.push([1, z.u, z.v]);
    yx.push(s.target.x);
    yy.push(s.target.y);
    note = f.note;
  }
  if (phi.length < 6) {
    throw new Error(`Need ≥6 fit samples for standardized affine (got ${phi.length})`);
  }
  return {
    kind: "standardized_affine",
    uvNorm,
    betaX: ridgeRegression(phi, yx, STABLE_RIDGE),
    betaY: ridgeRegression(phi, yy, STABLE_RIDGE),
    trainSampleCount: phi.length,
    note:
      note ||
      "Eye-width binocular iris; train-only UV z-score; minimal affine [1,u,v].",
  };
}

export function predictIndependentAxis(
  model: IndependentAxisModel,
  f: MinimalIrisFeatures,
): Point2 {
  const z = zPair(f, model.uvNorm);
  return {
    x: model.ax[0]! + model.ax[1]! * z.u,
    y: model.ay[0]! + model.ay[1]! * z.v,
  };
}

export function predictStandardizedAffine(
  model: StandardizedAffineModel,
  f: MinimalIrisFeatures,
): Point2 {
  const z = zPair(f, model.uvNorm);
  const phi = [1, z.u, z.v];
  let x = 0;
  let y = 0;
  for (let i = 0; i < 3; i += 1) {
    x += model.betaX[i]! * phi[i]!;
    y += model.betaY[i]! * phi[i]!;
  }
  return { x, y };
}

function evaluatePredictions(options: {
  samples: CollectedSample[];
  uv: Array<MinimalIrisFeatures | null>;
  predict: (f: MinimalIrisFeatures) => Point2;
  evalTargetFilter: (targetId: string) => boolean;
  calibrationPlane: PlaneBounds;
  note: string;
}): StableUvEval {
  const abs: number[] = [];
  const absDx: number[] = [];
  const absDy: number[] = [];
  const signedDx: number[] = [];
  const signedDy: number[] = [];
  const trainRes: number[] = [];

  for (let i = 0; i < options.samples.length; i += 1) {
    const s = options.samples[i]!;
    const f = options.uv[i];
    if (!f) continue;
    const pred = options.predict(f);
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
    note: options.note,
  };
}

export function evaluateIndependentAxisLinear(options: {
  model: IndependentAxisModel;
  samples: CollectedSample[];
  uv: Array<MinimalIrisFeatures | null>;
  evalTargetFilter: (targetId: string) => boolean;
  calibrationPlane: PlaneBounds;
}): StableUvEval {
  return evaluatePredictions({
    samples: options.samples,
    uv: options.uv,
    predict: (f) => predictIndependentAxis(options.model, f),
    evalTargetFilter: options.evalTargetFilter,
    calibrationPlane: options.calibrationPlane,
    note: options.model.note,
  });
}

export function evaluateStandardizedMinimalAffine(options: {
  model: StandardizedAffineModel;
  samples: CollectedSample[];
  uv: Array<MinimalIrisFeatures | null>;
  evalTargetFilter: (targetId: string) => boolean;
  calibrationPlane: PlaneBounds;
}): StableUvEval {
  return evaluatePredictions({
    samples: options.samples,
    uv: options.uv,
    predict: (f) => predictStandardizedAffine(options.model, f),
    evalTargetFilter: options.evalTargetFilter,
    calibrationPlane: options.calibrationPlane,
    note: options.model.note,
  });
}

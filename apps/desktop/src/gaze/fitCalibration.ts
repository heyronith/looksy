import { expandBasis, predictFromBasis } from "./basis";
import { maskFeatureVector, type FeatureSubset } from "./featureMasks";
import { applyFeatureNorm, fitFeatureNorm } from "./featureNorm";
import { ridgeRegression, rmse } from "./linalg";
import {
  FEATURE_NAMES,
  FEATURE_SCHEMA_VERSION,
  QUALITY_THRESHOLDS,
  type BasisKind,
  type CalibrationModelV1,
  type CalibrationQuality,
  type CollectedSample,
  type FeatureNormV1,
  type Point2,
} from "./types";

export type FitOptions = {
  ridgeLambda?: number;
  basisKind?: BasisKind;
  nowMs?: number;
  /** Zero out channels outside this subset before expansion. */
  featureSubset?: FeatureSubset;
  /**
   * Explicit rejected-observation count from the session (pre-accept rejects).
   * When omitted, falls back to invalid rows inside `samples`.
   */
  rejectedSampleCount?: number;
  /**
   * When true, skip train-only featureNorm (legacy Task 03 regression path).
   * Used by signal audit to isolate normalization effects from feature changes.
   */
  skipFeatureNorm?: boolean;
};

function usable(samples: CollectedSample[]): CollectedSample[] {
  return samples.filter((s) => s.features.validity === "valid" && s.features.vector);
}

/** Fit/norm must never see held-out validation, revisit, late, or test probes. */
export function isFitEligibleTargetId(targetId: string): boolean {
  return (
    !targetId.startsWith("val-") &&
    !targetId.startsWith("revisit-") &&
    !targetId.startsWith("late-") &&
    !targetId.startsWith("test-")
  );
}

export function qualityFromMedianNorm(medianNorm: number | null): CalibrationQuality {
  if (medianNorm == null || !Number.isFinite(medianNorm)) return "untested";
  if (medianNorm <= QUALITY_THRESHOLDS.usableMedian) return "usable_research";
  if (medianNorm <= QUALITY_THRESHOLDS.marginalMedian) return "marginal";
  return "insufficient";
}

function prepareBasisRow(
  vector: number[],
  basisKind: BasisKind,
  subset: FeatureSubset,
): { values: number[]; names: string[] } {
  const masked = maskFeatureVector(vector, subset);
  return expandBasis(masked, basisKind);
}

/**
 * Fit a regularized mapping from gaze features → calibration-plane coordinates.
 * CPU ridge regression — not neural-network training.
 *
 * Expanded basis columns are standardized using **training rows only**;
 * stats are persisted on the model for apply-time.
 */
export function fitCalibrationModel(
  samples: CollectedSample[],
  options: FitOptions = {},
): CalibrationModelV1 {
  const ridgeLambda = options.ridgeLambda ?? 0.08;
  const basisKind: BasisKind = options.basisKind ?? "polynomial";
  const subset: FeatureSubset = options.featureSubset ?? "combined";
  const skipNorm = options.skipFeatureNorm === true;
  const trainFiltered = usable(
    samples.filter((s) => isFitEligibleTargetId(s.targetId)),
  );
  const rows = trainFiltered;
  const rejectedFromArrays = samples.length - usable(samples).length;
  const rejected =
    options.rejectedSampleCount != null
      ? options.rejectedSampleCount
      : rejectedFromArrays;

  if (rows.length < 6) {
    throw new Error(
      `Need at least 6 valid calibration samples to fit (got ${rows.length})`,
    );
  }

  const rawPhi: number[][] = [];
  const yx: number[] = [];
  const yy: number[] = [];
  let basisNames: string[] = [];

  for (const row of rows) {
    const expanded = prepareBasisRow(
      row.features.vector!,
      basisKind,
      subset,
    );
    basisNames = expanded.names;
    rawPhi.push(expanded.values);
    yx.push(row.target.x);
    yy.push(row.target.y);
  }

  const featureNorm = skipNorm
    ? {
        mean: rawPhi[0]!.map(() => 0),
        std: rawPhi[0]!.map(() => 1),
        eps: 1e-6,
      }
    : fitFeatureNorm(rawPhi);
  const phi = skipNorm
    ? rawPhi
    : rawPhi.map((row) => applyFeatureNorm(row, featureNorm));

  const betaX = ridgeRegression(phi, yx, ridgeLambda);
  const betaY = ridgeRegression(phi, yy, ridgeLambda);

  const residuals: number[] = [];
  for (let i = 0; i < phi.length; i += 1) {
    const px = predictFromBasis(phi[i]!, betaX);
    const py = predictFromBasis(phi[i]!, betaY);
    residuals.push(Math.hypot(px - yx[i]!, py - yy[i]!));
  }

  const uniqueTargets = new Set(rows.map((r) => r.targetId));

  return {
    schema_version: 1,
    created_at_ms: options.nowMs ?? Date.now(),
    featureSchemaVersion: FEATURE_SCHEMA_VERSION,
    ridgeLambda,
    basisKind,
    featureSubset: subset,
    basisNames,
    betaX,
    betaY,
    featureNames: FEATURE_NAMES,
    featureNorm: skipNorm
      ? { mean: [], std: [], eps: 1e-6 }
      : {
          mean: featureNorm.mean,
          std: featureNorm.std,
          eps: featureNorm.eps,
        },
    trainPointCount: uniqueTargets.size,
    trainSampleCount: rows.length,
    rejectedSampleCount: rejected,
    trainRmse: rmse(residuals),
    quality: "untested",
  };
}

export function applyModel(
  model: CalibrationModelV1,
  vector: number[],
  subset?: FeatureSubset,
): Point2 {
  const kind = model.basisKind ?? "polynomial";
  const activeSubset = subset ?? model.featureSubset ?? "combined";
  const { values } = prepareBasisRow(vector, kind, activeSubset);
  const norm: FeatureNormV1 | undefined = model.featureNorm;
  const hasNorm =
    norm &&
    Array.isArray(norm.mean) &&
    norm.mean.length > 0 &&
    Array.isArray(norm.std) &&
    norm.std.length > 0;
  const basis = hasNorm
    ? applyFeatureNorm(values, {
        mean: norm!.mean,
        std: norm!.std,
        eps: norm!.eps,
      })
    : values;
  return {
    x: predictFromBasis(basis, model.betaX),
    y: predictFromBasis(basis, model.betaY),
  };
}

export function withValidationQuality(
  model: CalibrationModelV1,
  validationMedianNorm: number | null,
): CalibrationModelV1 {
  return {
    ...model,
    quality: qualityFromMedianNorm(validationMedianNorm),
  };
}

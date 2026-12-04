import { expandBasis, predictFromBasis } from "./basis";
import { ridgeRegression, rmse } from "./linalg";
import {
  FEATURE_NAMES,
  QUALITY_THRESHOLDS,
  type CalibrationModelV1,
  type CalibrationQuality,
  type CollectedSample,
  type Point2,
} from "./types";

export type FitOptions = {
  ridgeLambda?: number;
  nowMs?: number;
};

function usable(samples: CollectedSample[]): CollectedSample[] {
  return samples.filter((s) => s.features.validity === "valid" && s.features.vector);
}

export function qualityFromMedianNorm(medianNorm: number | null): CalibrationQuality {
  if (medianNorm == null || !Number.isFinite(medianNorm)) return "untested";
  if (medianNorm <= QUALITY_THRESHOLDS.usableMedian) return "usable_research";
  if (medianNorm <= QUALITY_THRESHOLDS.marginalMedian) return "marginal";
  return "insufficient";
}

/**
 * Fit a regularized polynomial mapping from gaze features → calibration-plane
 * normalized coordinates. This is per-user personalization via ridge regression,
 * not neural-network training.
 */
export function fitCalibrationModel(
  samples: CollectedSample[],
  options: FitOptions = {},
): CalibrationModelV1 {
  const ridgeLambda = options.ridgeLambda ?? 0.08;
  const train = usable(samples.filter((s) => !s.targetId.startsWith("val-")));
  // Also accept explicit validationOnly flag
  const trainFiltered = usable(
    samples.filter((s) => {
      // Prefer id prefix; callers should mark validation targets accordingly.
      return !s.targetId.startsWith("val-");
    }),
  );
  const rows = trainFiltered.length ? trainFiltered : train;
  const rejected = samples.length - usable(samples).length;

  if (rows.length < 6) {
    throw new Error(
      `Need at least 6 valid calibration samples to fit (got ${rows.length})`,
    );
  }

  const phi: number[][] = [];
  const yx: number[] = [];
  const yy: number[] = [];
  let basisNames: string[] = [];

  for (const row of rows) {
    const expanded = expandBasis(row.features.vector!);
    basisNames = expanded.names;
    phi.push(expanded.values);
    yx.push(row.target.x);
    yy.push(row.target.y);
  }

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
    ridgeLambda,
    basisNames,
    betaX,
    betaY,
    featureNames: FEATURE_NAMES,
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
): Point2 {
  const { values } = expandBasis(vector);
  return {
    x: predictFromBasis(values, model.betaX),
    y: predictFromBasis(values, model.betaY),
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

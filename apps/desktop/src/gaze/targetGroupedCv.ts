import {
  applyModel,
  fitCalibrationModel,
  isFitEligibleTargetId,
} from "./fitCalibration";
import type { FeatureSubset } from "./featureMasks";
import { median, percentile } from "./linalg";
import type {
  BasisKind,
  CollectedSample,
  PlaneBounds,
  TargetGroupedCvSummary,
} from "./types";

function usable(samples: CollectedSample[]): CollectedSample[] {
  return samples.filter((s) => s.features.validity === "valid" && s.features.vector);
}

/**
 * Leave-one-target-out CV over **fit** targets only.
 * Final held-out `val-*` / `revisit-*` observations must not enter these folds.
 * Normalization is fit inside each fold via `fitCalibrationModel`.
 */
export function targetGroupedCrossValidate(options: {
  trainSamples: CollectedSample[];
  calibrationPlane: PlaneBounds;
  basisKind?: BasisKind;
  ridgeLambda?: number;
  featureSubset?: FeatureSubset;
}): TargetGroupedCvSummary {
  const train = usable(
    options.trainSamples.filter((s) => isFitEligibleTargetId(s.targetId)),
  );
  const byTarget = new Map<string, CollectedSample[]>();
  for (const s of train) {
    const list = byTarget.get(s.targetId) ?? [];
    list.push(s);
    byTarget.set(s.targetId, list);
  }
  const targetIds = [...byTarget.keys()].sort();
  const note =
    "Leave-one-target-out on fit targets only; final validation observations are excluded from selection.";

  if (targetIds.length < 2) {
    return {
      foldsAttempted: 0,
      foldsSucceeded: 0,
      foldCoverage: 0,
      medianPx: null,
      p90Px: null,
      note: `${note} Need ≥2 fit targets for CV.`,
    };
  }

  const errs: number[] = [];
  const plane = options.calibrationPlane;
  let foldsAttempted = 0;
  let foldsSucceeded = 0;

  for (const held of targetIds) {
    foldsAttempted += 1;
    const foldTrain = train.filter((s) => s.targetId !== held);
    const foldTest = byTarget.get(held)!;
    if (foldTrain.length < 6) continue;
    try {
      const model = fitCalibrationModel(foldTrain, {
        basisKind: options.basisKind,
        ridgeLambda: options.ridgeLambda,
        featureSubset: options.featureSubset,
      });
      for (const s of foldTest) {
        const pred = applyModel(model, s.features.vector!);
        const dx = (pred.x - s.target.x) * plane.width;
        const dy = (pred.y - s.target.y) * plane.height;
        errs.push(Math.hypot(dx, dy));
      }
      foldsSucceeded += 1;
    } catch {
      // Fold failed (singular / underdetermined) — not counted as success.
    }
  }

  return {
    foldsAttempted,
    foldsSucceeded,
    foldCoverage:
      foldsAttempted > 0 ? foldsSucceeded / foldsAttempted : 0,
    medianPx: foldsSucceeded > 0 ? median(errs) : null,
    p90Px: foldsSucceeded > 0 ? percentile(errs, 90) : null,
    note,
  };
}

/** Candidate is selection-eligible only when every attempted fold succeeded. */
export function isCvEligible(summary: TargetGroupedCvSummary): boolean {
  return (
    summary.foldsAttempted >= 2 &&
    summary.foldsSucceeded === summary.foldsAttempted &&
    summary.medianPx != null &&
    Number.isFinite(summary.medianPx)
  );
}

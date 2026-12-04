import { applyModel, fitCalibrationModel } from "./fitCalibration";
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
 * Final held-out `val-*` observations must not enter these folds.
 */
export function targetGroupedCrossValidate(options: {
  trainSamples: CollectedSample[];
  calibrationPlane: PlaneBounds;
  basisKind?: BasisKind;
  ridgeLambda?: number;
  featureSubset?: FeatureSubset;
}): TargetGroupedCvSummary {
  const train = usable(
    options.trainSamples.filter((s) => !s.targetId.startsWith("val-")),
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
      foldCount: 0,
      medianPx: null,
      p90Px: null,
      note: `${note} Need ≥2 fit targets for CV.`,
    };
  }

  const errs: number[] = [];
  const plane = options.calibrationPlane;

  for (const held of targetIds) {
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
        const pred = applyModel(model, s.features.vector!, options.featureSubset);
        const dx = (pred.x - s.target.x) * plane.width;
        const dy = (pred.y - s.target.y) * plane.height;
        errs.push(Math.hypot(dx, dy));
      }
    } catch {
      // Skip underdetermined folds.
    }
  }

  return {
    foldCount: targetIds.length,
    medianPx: median(errs),
    p90Px: percentile(errs, 90),
    note,
  };
}

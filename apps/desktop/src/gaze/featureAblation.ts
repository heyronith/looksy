import { buildAccuracyReport } from "./evaluateCalibration";
import { fitCalibrationModel } from "./fitCalibration";
import type { FeatureSubset } from "./featureMasks";
import { targetGroupedCrossValidate } from "./targetGroupedCv";
import type {
  BasisKind,
  CollectedSample,
  FeatureAblationRow,
  PlaneBounds,
} from "./types";

const SUBSETS: Array<{ id: FeatureSubset; label: string; note: string }> = [
  {
    id: "iris",
    label: "Iris-only",
    note: "Iris u/v + IOD + openness/coverage; head pose zeroed.",
  },
  {
    id: "head",
    label: "Head-pose-only",
    note: "Face center + yaw/pitch/roll; iris channels zeroed.",
  },
  {
    id: "combined",
    label: "Combined",
    note: "Full feature vector (iris + head).",
  },
];

/**
 * Compare iris / head / combined using target-grouped CV for selection scores
 * and a separate held-out validation median (not used for selection).
 */
export function compareFeatureSubsets(options: {
  trainSamples: CollectedSample[];
  validationSamples: CollectedSample[];
  calibrationPlane: PlaneBounds;
  basisKind?: BasisKind;
  ridgeLambda?: number;
  meanKeyWidthPx?: number | null;
}): FeatureAblationRow[] {
  const basisKind = options.basisKind ?? "polynomial";
  const ridgeLambda = options.ridgeLambda ?? 0.08;
  const rows: FeatureAblationRow[] = [];

  for (const cfg of SUBSETS) {
    try {
      const cv = targetGroupedCrossValidate({
        trainSamples: options.trainSamples,
        calibrationPlane: options.calibrationPlane,
        basisKind,
        ridgeLambda,
        featureSubset: cfg.id,
      });
      const model = fitCalibrationModel(options.trainSamples, {
        basisKind,
        ridgeLambda,
        featureSubset: cfg.id,
      });
      const report = buildAccuracyReport({
        model,
        trainSamples: options.trainSamples,
        validationSamples: options.validationSamples,
        calibrationPlane: options.calibrationPlane,
        meanKeyWidthPx: options.meanKeyWidthPx ?? null,
      });
      rows.push({
        id: cfg.id,
        label: cfg.label,
        cvMedianPx: cv.medianPx,
        heldOutMedianPx: report.validation.medianPx,
        note: `${cfg.note} CV folds=${cv.foldCount}.`,
      });
    } catch (err) {
      rows.push({
        id: cfg.id,
        label: cfg.label,
        cvMedianPx: null,
        heldOutMedianPx: null,
        note: err instanceof Error ? err.message : String(err),
      });
    }
  }
  return rows;
}

export function formatFeatureAblation(rows: FeatureAblationRow[]): string {
  const lines = ["subset      cv_med_px  heldout_med_px"];
  for (const r of rows) {
    lines.push(
      `${r.id.padEnd(10)} ${(r.cvMedianPx ?? NaN).toFixed(1).padStart(9)}  ${(r.heldOutMedianPx ?? NaN).toFixed(1).padStart(14)}`,
    );
  }
  return lines.join("\n");
}

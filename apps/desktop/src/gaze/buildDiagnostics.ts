import { compareFeatureSubsets } from "./featureAblation";
import { formatFitConfig, type CalibrationFitConfig } from "./fitConfig";
import { buildPerTargetSummaries } from "./perTargetDiagnostics";
import { runGeometryHypotheses } from "./geometrySanity";
import {
  compareCalibrationModels,
  selectBestCandidate,
} from "./modelCompare";
import { targetGroupedCrossValidate } from "./targetGroupedCv";
import { probeTemporalSmoothing } from "./temporalSmooth";
import {
  FEATURE_SCHEMA_VERSION,
  type CalibrationModelV1,
  type CollectedSample,
  type DiagnosticBundle,
  type PlaneBounds,
} from "./types";

export function buildDiagnosticBundle(options: {
  model: CalibrationModelV1;
  trainSamples: CollectedSample[];
  validationSamples: CollectedSample[];
  calibrationPlane: PlaneBounds;
  meanKeyWidthPx?: number | null;
  dataSource: DiagnosticBundle["dataSource"];
  fitConfig?: CalibrationFitConfig;
  nowMs?: number;
}): DiagnosticBundle {
  const fitConfig: CalibrationFitConfig = options.fitConfig ?? {
    basisKind: options.model.basisKind ?? "polynomial",
    ridgeLambda: options.model.ridgeLambda,
    featureSubset: options.model.featureSubset ?? "combined",
  };
  const perTarget = buildPerTargetSummaries(
    options.model,
    options.validationSamples,
    options.calibrationPlane,
  );
  const geometryHypotheses = runGeometryHypotheses(
    options.model,
    options.validationSamples,
    options.calibrationPlane,
  );
  const modelCompare = compareCalibrationModels({
    trainSamples: options.trainSamples,
    validationSamples: options.validationSamples,
    calibrationPlane: options.calibrationPlane,
    meanKeyWidthPx: options.meanKeyWidthPx,
  });
  const selectedCandidate = selectBestCandidate(modelCompare);
  const featureAblation = compareFeatureSubsets({
    trainSamples: options.trainSamples,
    validationSamples: options.validationSamples,
    calibrationPlane: options.calibrationPlane,
    basisKind: fitConfig.basisKind,
    ridgeLambda: fitConfig.ridgeLambda,
    meanKeyWidthPx: options.meanKeyWidthPx,
  });
  const targetGroupedCv = targetGroupedCrossValidate({
    trainSamples: options.trainSamples,
    calibrationPlane: options.calibrationPlane,
    basisKind: fitConfig.basisKind,
    ridgeLambda: fitConfig.ridgeLambda,
    featureSubset: fitConfig.featureSubset,
  });
  const smoothing = probeTemporalSmoothing({
    model: options.model,
    validationSamples: options.validationSamples,
    calibrationPlane: options.calibrationPlane,
  });

  const identity = geometryHypotheses.find((h) => h.id === "identity");
  const notes = [
    `Primary fit config: ${formatFitConfig(fitConfig)} · featureSchema v${FEATURE_SCHEMA_VERSION}.`,
    "Iris u/v are image-relative gaze-centric ratios (+u right, +v down); pixel-space isotropic when camera frame size is known.",
    "Basis features are standardized from training rows only; near-zero variance uses eps floor.",
    "Candidate selection uses leave-one-fit-target-out CV only; held-out val-* is never used for selection.",
    "Incomplete CV candidates (failed/skipped folds) are ineligible.",
    "Diagnostics use held-out validation samples only for final error claims.",
    "Synthetic fixture improvements are not real-webcam accuracy.",
    "Refreshing CSS bounds after moving the calibration plane does not preserve physical gaze calibration.",
  ];
  if (selectedCandidate) {
    notes.push(
      `Best eligible CV candidate: ${selectedCandidate.id} (cv ${selectedCandidate.cvMedianPx.toFixed(1)} px, folds ${selectedCandidate.foldsSucceeded}/${selectedCandidate.foldsAttempted}). Apply via fit selector for a fresh Run B trial.`,
    );
  } else {
    notes.push("No eligible CV candidate (incomplete folds or insufficient targets).");
  }
  const bestHyp = geometryHypotheses
    .filter((h) => h.id !== "identity" && h.deltaMedianPx != null)
    .sort((a, b) => (a.deltaMedianPx ?? 0) - (b.deltaMedianPx ?? 0))[0];
  if (bestHyp && (bestHyp.deltaMedianPx ?? 0) < -5) {
    notes.push(
      `Hypothesis "${bestHyp.label}" reduced median px by ${(-bestHyp.deltaMedianPx!).toFixed(1)} on this set — investigate coordinate/feature signs.`,
    );
  } else {
    notes.push(
      "No simple axis-flip / eye-swap hypothesis beat identity by >5 px on this set.",
    );
  }
  const bestAblation = [...featureAblation]
    .filter((r) => r.eligible && r.cvMedianPx != null)
    .sort((a, b) => (a.cvMedianPx ?? 0) - (b.cvMedianPx ?? 0))[0];
  if (bestAblation) {
    notes.push(
      `Lowest eligible ablation CV: ${bestAblation.label} (cv ${bestAblation.cvMedianPx!.toFixed(1)} px) — held-out remains ${bestAblation.heldOutMedianPx?.toFixed(1) ?? "—"} px.`,
    );
  }

  return {
    schema_version: 1,
    created_at_ms: options.nowMs ?? Date.now(),
    dataSource: options.dataSource,
    featureSchemaVersion: FEATURE_SCHEMA_VERSION,
    fitConfig,
    selectedCandidate,
    perTarget,
    geometryHypotheses,
    modelCompare,
    featureAblation,
    targetGroupedCv,
    smoothing,
    primaryMedianPx: identity?.medianErrorPx ?? null,
    notes,
  };
}

import { compareFeatureSubsets } from "./featureAblation";
import { formatFitConfig, type CalibrationFitConfig } from "./fitConfig";
import { buildPerTargetSummaries } from "./perTargetDiagnostics";
import { runGeometryHypotheses } from "./geometrySanity";
import { compareCalibrationModels } from "./modelCompare";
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
    featureSubset: "combined",
  });
  const smoothing = probeTemporalSmoothing({
    model: options.model,
    validationSamples: options.validationSamples,
    calibrationPlane: options.calibrationPlane,
  });

  const identity = geometryHypotheses.find((h) => h.id === "identity");
  const notes = [
    `Primary fit config: ${formatFitConfig(fitConfig)} · featureSchema v${FEATURE_SCHEMA_VERSION}.`,
    "Iris u/v are gaze-centric (+u right, +v down) with eyelid aspect scaling when available.",
    "Basis features are standardized from training rows only; near-zero variance uses eps floor.",
    "Feature ablation CV uses leave-one-target-out on fit targets; held-out val-* stays separate.",
    "Diagnostics use held-out validation samples only for final error claims.",
    "Model-compare / ablation CV scores are exploratory — evaluate a candidate on a fresh Run B trial.",
    "Synthetic fixture improvements are not real-webcam accuracy.",
    "Refreshing CSS bounds after moving the calibration plane does not preserve physical gaze calibration.",
  ];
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
    .filter((r) => r.cvMedianPx != null)
    .sort((a, b) => (a.cvMedianPx ?? 0) - (b.cvMedianPx ?? 0))[0];
  if (bestAblation) {
    notes.push(
      `Lowest target-grouped CV among subsets: ${bestAblation.label} (cv ${bestAblation.cvMedianPx!.toFixed(1)} px) — held-out remains ${bestAblation.heldOutMedianPx?.toFixed(1) ?? "—"} px.`,
    );
  }

  return {
    schema_version: 1,
    created_at_ms: options.nowMs ?? Date.now(),
    dataSource: options.dataSource,
    featureSchemaVersion: FEATURE_SCHEMA_VERSION,
    fitConfig,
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

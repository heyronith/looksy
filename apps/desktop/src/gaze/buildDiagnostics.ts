import { buildPerTargetSummaries } from "./perTargetDiagnostics";
import { runGeometryHypotheses } from "./geometrySanity";
import { compareCalibrationModels } from "./modelCompare";
import { probeTemporalSmoothing } from "./temporalSmooth";
import type {
  CalibrationModelV1,
  CollectedSample,
  DiagnosticBundle,
  PlaneBounds,
} from "./types";

export function buildDiagnosticBundle(options: {
  model: CalibrationModelV1;
  trainSamples: CollectedSample[];
  validationSamples: CollectedSample[];
  calibrationPlane: PlaneBounds;
  meanKeyWidthPx?: number | null;
  dataSource: DiagnosticBundle["dataSource"];
  nowMs?: number;
}): DiagnosticBundle {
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
  const smoothing = probeTemporalSmoothing({
    model: options.model,
    validationSamples: options.validationSamples,
    calibrationPlane: options.calibrationPlane,
  });

  const identity = geometryHypotheses.find((h) => h.id === "identity");
  const notes = [
    "Diagnostics use held-out validation samples only for error claims.",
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

  return {
    schema_version: 1,
    created_at_ms: options.nowMs ?? Date.now(),
    dataSource: options.dataSource,
    perTarget,
    geometryHypotheses,
    modelCompare,
    smoothing,
    primaryMedianPx: identity?.medianErrorPx ?? null,
    notes,
  };
}

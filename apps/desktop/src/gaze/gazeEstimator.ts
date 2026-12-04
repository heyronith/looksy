import { extractGazeFeatures } from "./extractFeatures";
import { applyModel } from "./fitCalibration";
import {
  calibrationToKeyboard,
  calibrationToScreenCss,
} from "./screenMapping";
import type {
  CalibrationModelV1,
  FaceFeaturesV1,
  GazeEstimate,
  GazeSampleV1,
  PlaneBounds,
} from "./types";
import { validateGazeSampleV1 } from "./validateGaze";

/**
 * Heuristic quality in [0,1] from model residual scale + feature validity.
 * This is NOT a statistically calibrated confidence / probability.
 */
export function heuristicQuality(
  model: CalibrationModelV1,
  estimateValid: boolean,
): number {
  if (!estimateValid) return 0;
  const base =
    model.quality === "usable_research"
      ? 0.75
      : model.quality === "marginal"
        ? 0.45
        : model.quality === "insufficient"
          ? 0.2
          : 0.35;
  // Shrink when train RMSE is large (normalized plane units).
  const rmsePenalty = Math.min(0.35, model.trainRmse * 2);
  return Math.max(0, Math.min(1, base - rmsePenalty));
}

export function estimateGaze(options: {
  features: FaceFeaturesV1 | null;
  model: CalibrationModelV1 | null;
  calibrationPlane: PlaneBounds | null;
  keyboardPlane: PlaneBounds | null;
}): GazeEstimate {
  const sourceFeatures = extractGazeFeatures(options.features);
  if (!options.model) {
    return {
      calibration: { x: Number.NaN, y: Number.NaN },
      keyboard: null,
      screenCss: null,
      valid: false,
      heuristicQuality: 0,
      uncertainty: null,
      reason: "No calibration model loaded",
      sourceFeatures,
    };
  }
  if (sourceFeatures.validity !== "valid" || !sourceFeatures.vector) {
    return {
      calibration: { x: Number.NaN, y: Number.NaN },
      keyboard: null,
      screenCss: null,
      valid: false,
      heuristicQuality: 0,
      uncertainty: null,
      reason: `Invalid features: ${sourceFeatures.validity}`,
      sourceFeatures,
    };
  }

  const calibration = applyModel(options.model, sourceFeatures.vector);
  if (![calibration.x, calibration.y].every(Number.isFinite)) {
    return {
      calibration,
      keyboard: null,
      screenCss: null,
      valid: false,
      heuristicQuality: 0,
      uncertainty: null,
      reason: "Non-finite gaze prediction",
      sourceFeatures,
    };
  }

  const screenCss = options.calibrationPlane
    ? calibrationToScreenCss(calibration, options.calibrationPlane)
    : null;
  const keyboard =
    options.calibrationPlane && options.keyboardPlane
      ? calibrationToKeyboard(
          calibration,
          options.calibrationPlane,
          options.keyboardPlane,
        )
      : null;

  const sigma = Math.max(0.02, options.model.trainRmse);
  const hq = heuristicQuality(options.model, true);

  return {
    calibration,
    keyboard,
    screenCss,
    valid: true,
    heuristicQuality: hq,
    uncertainty: { sigma_x: sigma, sigma_y: sigma },
    reason: null,
    sourceFeatures,
  };
}

/** Project a keyboard-plane estimate into the GazeSampleV1 contract (no clamping). */
export function toGazeSampleV1(
  estimate: GazeEstimate,
  timestampMs: number,
): GazeSampleV1 | null {
  if (!estimate.valid || !estimate.keyboard) return null;
  const sample: GazeSampleV1 = {
    schema_version: 1,
    timestamp_ms: Math.max(0, Math.round(timestampMs)),
    x: estimate.keyboard.x,
    y: estimate.keyboard.y,
    confidence: estimate.heuristicQuality,
    uncertainty: estimate.uncertainty,
    fixation: null,
  };
  return validateGazeSampleV1(sample);
}

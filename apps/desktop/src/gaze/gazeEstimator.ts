import { extractGazeFeatures } from "./extractFeatures";
import { applyModel } from "./fitCalibration";
import type { FrameSize } from "./frameGeometry";
import {
  calibrationToSameWindowKeyboard,
  calibrationToSettingsCss,
  mappingSupportFor,
} from "./screenMapping";
import type {
  CalibrationModelV1,
  FaceFeaturesV1,
  GazeEstimate,
  GazeSampleV1,
  PlaneBounds,
  Point2,
} from "./types";
import { validateGazeSampleV1 } from "./validateGaze";

/**
 * Heuristic quality in [0,1] from model quality label + train RMSE penalty.
 * This is NOT a statistically calibrated confidence / probability and is kept
 * separate from GazeSample uncertainty (which stays null for now).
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
  const rmsePenalty = Math.min(0.35, model.trainRmse * 2);
  return Math.max(0, Math.min(1, base - rmsePenalty));
}

export function estimateGaze(options: {
  features: FaceFeaturesV1 | null;
  model: CalibrationModelV1 | null;
  calibrationPlane: PlaneBounds | null;
  /**
   * Same-window Settings `.keyboard-plane` bounds only.
   * Do not pass floating-keyboard or desktop-global rectangles.
   */
  keyboardPlane: PlaneBounds | null;
  /** When true, refuse keyboard mapping (cross-window). */
  crossWindow?: boolean;
  /**
   * Actual camera frame size in pixels. Must match the size used during
   * calibration collection for consistent eye geometry.
   */
  cameraFrame?: FrameSize | null;
}): GazeEstimate {
  const sourceFeatures = extractGazeFeatures(options.features, {
    frame: options.cameraFrame,
  });
  const baseInvalid = (
    reason: string,
  ): GazeEstimate => ({
    calibration: { x: Number.NaN, y: Number.NaN },
    keyboard: null,
    screenCss: null,
    valid: false,
    heuristicQuality: 0,
    uncertainty: null,
    reason,
    mappingFrame: "none",
    sourceFeatures,
  });

  if (!options.model) {
    return baseInvalid("No calibration model loaded");
  }
  if (sourceFeatures.validity !== "valid" || !sourceFeatures.vector) {
    return baseInvalid(`Invalid features: ${sourceFeatures.validity}`);
  }

  const calibration = applyModel(options.model, sourceFeatures.vector);
  if (![calibration.x, calibration.y].every(Number.isFinite)) {
    return {
      ...baseInvalid("Non-finite gaze prediction"),
      calibration,
    };
  }

  const screenCss = options.calibrationPlane
    ? calibrationToSettingsCss(calibration, options.calibrationPlane)
    : null;

  let keyboard: Point2 | null = null;
  let mappingFrame: GazeEstimate["mappingFrame"] = "none";
  let reason: string | null = null;

  if (options.crossWindow) {
    const support = mappingSupportFor("floating_keyboard");
    reason = support.supported ? null : support.reason;
  } else if (options.calibrationPlane) {
    keyboard = calibrationToSameWindowKeyboard(
      calibration,
      options.calibrationPlane,
      options.keyboardPlane,
    );
    if (keyboard) mappingFrame = "settings_window_local";
  }

  return {
    calibration,
    keyboard,
    screenCss,
    valid: true,
    heuristicQuality: heuristicQuality(options.model, true),
    // Training RMSE is not held-out axis-wise uncertainty in the output frame.
    uncertainty: null,
    reason,
    mappingFrame,
    sourceFeatures,
  };
}

/** Project a keyboard-plane estimate into GazeSampleV1 (no clamping; uncertainty null). */
export function toGazeSampleV1(
  estimate: GazeEstimate,
  timestampMs: number,
): GazeSampleV1 | null {
  if (!estimate.valid || !estimate.keyboard) return null;
  if (estimate.mappingFrame !== "settings_window_local") return null;
  const sample: GazeSampleV1 = {
    schema_version: 1,
    timestamp_ms: Math.max(0, Math.round(timestampMs)),
    x: estimate.keyboard.x,
    y: estimate.keyboard.y,
    // Heuristic score only — not a calibrated probability.
    confidence: estimate.heuristicQuality,
    uncertainty: null,
    fixation: null,
  };
  return validateGazeSampleV1(sample);
}

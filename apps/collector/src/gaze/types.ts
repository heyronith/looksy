/**
 * Gaze calibration / estimation types (Task 03).
 *
 * Screen gaze is distinct from raw FaceFeaturesV1 landmarks.
 * Keyboard-plane GazeSampleV1 may leave [0, 1] (overshoot) — never clamp into a key.
 */

import type { FaceFeaturesV1 } from "../tracking/types";

/** MediaPipe mesh indices used when the full 478+ landmark set is present. */
export const MESH = {
  LEFT_EYE_OUTER: 33,
  LEFT_EYE_INNER: 133,
  LEFT_EYE_UPPER: 159,
  LEFT_EYE_LOWER: 145,
  RIGHT_EYE_INNER: 362,
  RIGHT_EYE_OUTER: 263,
  RIGHT_EYE_UPPER: 386,
  RIGHT_EYE_LOWER: 374,
  LEFT_IRIS_CENTER: 468,
  RIGHT_IRIS_CENTER: 473,
} as const;

/**
 * Bump when feature semantics or FEATURE_NAMES change incompatibly.
 * Task 03.6: gaze-centric iris u/v (+u right, +v down) + basis standardization.
 * Task 03.10: corrected head-pose Euler labelling (yaw/pitch/roll) from facial matrix.
 */
export const FEATURE_SCHEMA_VERSION = 3 as const;

export type Point2 = { x: number; y: number };

export type GazeFeatureValidity =
  | "valid"
  | "no_face"
  | "blink"
  | "missing_iris"
  | "low_openness"
  | "degenerate_eye";

/**
 * Per-frame feature vector for calibration / estimation.
 *
 * Observed: iris centers, eye corners, facial scale (IOD), openness, face center.
 * Inferred / heuristic: head-pose terms (from MediaPipe matrix), normalized iris
 * position inside the eye box (ratio geometry — not a true optical axis).
 */
export type GazeFeatureSample = {
  timestamp_ms: number;
  validity: GazeFeatureValidity;
  /** Fixed-length design vector (see FEATURE_NAMES). Null when invalid. */
  vector: number[] | null;
  /** Observed iris centers in image-normalized coords, when available. */
  leftIris: Point2 | null;
  rightIris: Point2 | null;
  /** Notes for diagnostics / docs. */
  notes: string[];
};

export const FEATURE_NAMES = [
  "left_iris_u",
  "left_iris_v",
  "right_iris_u",
  "right_iris_v",
  "mean_iris_u",
  "mean_iris_v",
  "iod",
  "face_cx",
  "face_cy",
  "yaw_norm",
  "pitch_norm",
  "roll_norm",
  "eye_open",
  "iris_coverage",
] as const;

export type FeatureName = (typeof FEATURE_NAMES)[number];

export type CalibrationTarget = {
  id: string;
  /** Normalized position in the calibration plane [0,1]² (top-left origin). */
  x: number;
  y: number;
  /**
   * WebEyeTrack spike: when true, accepted frames are passed to adapt().
   * When false, the dot is shown/recorded only (landmark baseline still uses it).
   */
  usedForAdapt?: boolean;
  /** When true, samples are held out of the fit and used only for evaluation. */
  validationOnly?: boolean;
  /**
   * When set, this presentation revisits the named fit target (same x,y).
   * Revisit observations must never enter fitting or featureNorm.
   */
  revisitOf?: string;
  /**
   * Optional time-separated fixation block id (Task 03.8 / 03.9).
   * Late-block / revisit / test observations must never enter fitting or featureNorm.
   */
  blockId?: string;
  /**
   * Operator cue for controlled head orientation during presentation (Task 03.9).
   * Descriptive only — never used as a fit label or adaptive correction target.
   */
  headCue?: string;
};

export type CollectedSample = {
  targetId: string;
  features: GazeFeatureSample;
  /** Target location in calibration-plane normalized coords. */
  target: Point2;
};

export type BasisKind = "affine" | "polynomial";

export type FeatureSubsetId = "iris" | "head" | "combined";

/** Train-only mean/std for expanded basis columns (persisted with the model). */
export type FeatureNormV1 = {
  mean: number[];
  std: number[];
  eps: number;
};

export type CalibrationModelV1 = {
  schema_version: 1;
  created_at_ms: number;
  /**
   * Feature representation version. Must match FEATURE_SCHEMA_VERSION to load.
   * Missing / mismatched → storage invalidates the save.
   */
  featureSchemaVersion: number;
  /** Ridge regularization strength used at fit time. */
  ridgeLambda: number;
  /** Which feature expansion was used to fit beta. */
  basisKind: BasisKind;
  /** Feature channel subset used at fit / apply time. */
  featureSubset: FeatureSubsetId;
  /** Expanded feature names (bias + basis). */
  basisNames: string[];
  /** Coefficients for screen/calibration-plane x and y. */
  betaX: number[];
  betaY: number[];
  featureNames: readonly string[];
  /** Standardization of expanded basis from training rows only. */
  featureNorm: FeatureNormV1;
  trainPointCount: number;
  trainSampleCount: number;
  rejectedSampleCount: number;
  /** Residual RMSE on training targets (normalized plane units) — descriptive, not CV. */
  trainRmse: number;
  /** Heuristic quality label derived from validation error when available. */
  quality: CalibrationQuality;
};

export type CalibrationQuality =
  | "untested"
  | "insufficient"
  | "marginal"
  | "usable_research";

/**
 * Heuristic quality — NOT a statistically calibrated confidence.
 * Thresholds are in normalized calibration-plane units (~fraction of plane width).
 */
export const QUALITY_THRESHOLDS = {
  /** median error below this → usable_research */
  usableMedian: 0.08,
  /** median error below this → marginal */
  marginalMedian: 0.14,
} as const;

export type GazeEstimate = {
  /** Predicted point in calibration-plane normalized coords (may leave [0,1]). */
  calibration: Point2;
  /** Same point mapped to keyboard-plane coords when mapping is available. */
  keyboard: Point2 | null;
  /** Screen CSS pixels (viewport-relative) when plane bounds are known. */
  screenCss: Point2 | null;
  valid: boolean;
  /** Heuristic quality score in [0,1] — not a calibrated probability. */
  heuristicQuality: number;
  /**
   * Positional uncertainty in the output frame.
   * Always null in Task 03 until held-out axis-wise estimates exist —
   * training RMSE must not be copied here.
   */
  uncertainty: { sigma_x: number; sigma_y: number } | null;
  reason: string | null;
  /** Same-window Settings mapping only; never floating-keyboard/global. */
  mappingFrame: "settings_window_local" | "none";
  sourceFeatures: GazeFeatureSample;
};

export type GazeSampleV1 = {
  schema_version: 1;
  timestamp_ms: number;
  x: number;
  y: number;
  confidence: number;
  uncertainty?: { sigma_x: number; sigma_y: number } | null;
  fixation?: { is_fixation: boolean; duration_ms?: number | null } | null;
};

export type AccuracyReport = {
  /** Samples used for fitting (not for accuracy claims). */
  train: ErrorStats;
  /** Held-out / validation points — primary accuracy numbers. */
  validation: ErrorStats;
  baselineCenter: ErrorStats;
  keyWidthUnits: {
    /**
     * Mean key width in Settings-local CSS pixels (normalized key width ×
     * measured `.keyboard-plane` width). Null → report unavailable.
     */
    meanKeyWidthPx: number | null;
    available: boolean;
    validationMedianKeys: number | null;
    validationP90Keys: number | null;
    note: string;
  };
  headMovementNote: string;
  inference: {
    fps: number | null;
    latencyMs: number | null;
  };
};

/** Per held-out target residual summary (Task 03.5 diagnostics). */
export type PerTargetErrorSummary = {
  targetId: string;
  target: Point2;
  n: number;
  /** Mean predicted point for this target. */
  meanPred: Point2;
  medianErrorNorm: number | null;
  medianErrorPx: number | null;
  /** Signed mean residual (pred − target); +x right, +y down. */
  biasNorm: Point2;
  biasPx: Point2;
  /** Sample dispersion of predictions (std of x/y). */
  dispersionNorm: Point2;
  /** Individual prediction points for scatter plots (no video). */
  predictions: Point2[];
};

export type GeometryHypothesisId =
  | "identity"
  | "swap_xy"
  | "mirror_x"
  | "mirror_y"
  | "mirror_xy"
  | "negate_iris_u"
  | "negate_iris_v"
  | "swap_eyes";

export type GeometryHypothesisResult = {
  id: GeometryHypothesisId;
  label: string;
  medianErrorNorm: number | null;
  medianErrorPx: number | null;
  /** Relative to identity hypothesis (negative = better). */
  deltaMedianPx: number | null;
  note: string;
};

export type ModelCompareRow = {
  id: string;
  basisKind: BasisKind;
  ridgeLambda: number;
  featureSubset: FeatureSubsetId;
  /** Fit-target leave-one-out CV median — used for selection. */
  cvMedianPx: number | null;
  cvP90Px: number | null;
  foldsAttempted: number;
  foldsSucceeded: number;
  /** True only when all attempted folds succeeded. */
  eligible: boolean;
  /**
   * Exploratory held-out median — NOT used for selection.
   * Labeled for diagnostics only.
   */
  heldOutMedianPx: number | null;
  heldOutP90Px: number | null;
  trainRmse: number;
  note: string;
};

export type FeatureAblationRow = {
  id: FeatureSubsetId;
  label: string;
  /** Target-grouped CV median error on fit targets (not final validation). */
  cvMedianPx: number | null;
  foldsAttempted: number;
  foldsSucceeded: number;
  eligible: boolean;
  /** Held-out final validation median (separate from CV selection). */
  heldOutMedianPx: number | null;
  note: string;
};

export type TargetGroupedCvSummary = {
  foldsAttempted: number;
  foldsSucceeded: number;
  /** foldsSucceeded / foldsAttempted (0 when none attempted). */
  foldCoverage: number;
  medianPx: number | null;
  p90Px: number | null;
  note: string;
};

/** Executable configuration chosen from fit-target CV. */
export type SelectedCandidate = {
  id: string;
  basisKind: BasisKind;
  ridgeLambda: number;
  featureSubset: FeatureSubsetId;
  cvMedianPx: number;
  foldsSucceeded: number;
  foldsAttempted: number;
  note: string;
};

export type SmoothingProbe = {
  windowMs: number;
  /**
   * Theoretical effective lag of a uniform causal moving-average filter
   * (≈ windowMs / 2). Not a measured processing delay.
   */
  theoreticalLagMs: number;
  rawMedianPx: number | null;
  smoothedMedianPx: number | null;
  note: string;
};

export type DiagnosticBundle = {
  schema_version: 1;
  created_at_ms: number;
  /** Explicitly marks that numbers may be synthetic or real — set by caller. */
  dataSource: "synthetic_fixture" | "session_held_out";
  featureSchemaVersion: number;
  /** Configuration used for the primary fitted model in this session. */
  fitConfig: {
    basisKind: BasisKind;
    ridgeLambda: number;
    featureSubset: FeatureSubsetId;
  };
  /** Best eligible CV candidate (may differ from the session's applied fitConfig). */
  selectedCandidate: SelectedCandidate | null;
  perTarget: PerTargetErrorSummary[];
  geometryHypotheses: GeometryHypothesisResult[];
  modelCompare: ModelCompareRow[];
  featureAblation: FeatureAblationRow[];
  targetGroupedCv: TargetGroupedCvSummary | null;
  smoothing: SmoothingProbe | null;
  primaryMedianPx: number | null;
  notes: string[];
};

export type ErrorStats = {
  n: number;
  rejected: number;
  medianPx: number | null;
  p90Px: number | null;
  medianNorm: number | null;
  p90Norm: number | null;
  /** Plane pixel size used to convert norm → px (calibration plane). */
  planeWidthPx: number;
  planeHeightPx: number;
};

export type DisplayPolicy = {
  supported: boolean;
  reason: string | null;
  /** True when the environment looks like a single usable display. */
  singleDisplay: boolean;
};

export type PlaneBounds = {
  /** getBoundingClientRect-style CSS pixels relative to the viewport. */
  left: number;
  top: number;
  width: number;
  height: number;
};

export type StoredCalibration = {
  model: CalibrationModelV1;
  /** Optional human note; never includes video frames. */
  label?: string;
};

export type { FaceFeaturesV1 };

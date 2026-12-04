import type { AxisErrorSummary } from "./signalStats";
import type {
  ProtocolAuditSummary,
  RejectionCoverageCompare,
} from "./signalAuditTypes";
import type {
  FixationPoseAchievement,
  TrainPoseCoverage,
} from "./headPoseTypes";
import type {
  AngularGeometryContext,
  AngularGeometryQuality,
  FrozenDisplayGeometry,
  PhysicalDisplayConfig,
} from "./physicalDisplayGeometry";

export type {
  AngularGeometryContext,
  AngularGeometryQuality,
  FrozenDisplayGeometry,
  PhysicalDisplayConfig,
};

export const FULLSCREEN_FEASIBILITY_KIND =
  "full_screen_gaze_feasibility" as const;

export type FullscreenEstimatorId =
  | "std_affine_pose_train"
  | "head_yaw_pitch_affine";

export type ErrorUnitsRow = {
  medianPx: number | null;
  p90Px: number | null;
  medianDeg: number | null;
  p90Deg: number | null;
  medianKeys: number | null;
  p90Keys: number | null;
  n: number;
  /** How degrees were derived for this row. */
  angularQuality: AngularGeometryQuality;
};

export type FullscreenEstimatorRow = {
  id: FullscreenEstimatorId;
  label: string;
  available: boolean;
  trainSet: "pose_diverse";
  heldOut: AxisErrorSummary;
  headTestHeldOut: AxisErrorSummary;
  baselineCenter: AxisErrorSummary;
  heldOutUnits: ErrorUnitsRow;
  headTestUnits: ErrorUnitsRow;
  trainSampleCount: number | null;
  sharedObservationCount: number;
  note: string;
};

export type JitterDriftRow = {
  targetId: string;
  locationKey: string;
  durationMs: number;
  /** True when first→last feature span covers ≥10s. */
  spanCovers10s: boolean;
  sampleCount: number;
  /** Per-eye iris center RMS in camera pixels (left / right). */
  leftIrisRmsPx: number | null;
  rightIrisRmsPx: number | null;
  /** Width-normalized UV RMS (u and v separately). */
  irisURms: number | null;
  irisVRms: number | null;
  irisUvRms: number | null;
  irisUvPeakToPeak: number | null;
  /** Robust early(first 20%)→late(last 20%) median drift magnitude (UV). */
  irisUvEarlyLateDrift: number | null;
  irisUvDrift: number | null;
  meanYaw: number | null;
  meanPitch: number | null;
  meanOpenness: number | null;
  /** Predicted gaze RMS / early-late drift for each estimator on matched obs. */
  predRmsPxByEstimator: Partial<Record<FullscreenEstimatorId, number | null>>;
  predDriftPxByEstimator: Partial<
    Record<FullscreenEstimatorId, number | null>
  >;
  predRmsDegByEstimator: Partial<Record<FullscreenEstimatorId, number | null>>;
};

export type FixationErrorRow = {
  estimatorId: FullscreenEstimatorId;
  targetId: string;
  blockId: string;
  meanAbsErrorPx: number | null;
  /** Mean of per-frame ray angles (not atan of mean px). */
  meanAbsErrorDeg: number | null;
  meanAbsErrorKeys: number | null;
  sampleCount: number;
};

export type SignalGainRow = {
  axis: "horizontal" | "vertical";
  /** Known visual angle between paired neutral targets (degrees). */
  targetAngleDeg: number | null;
  /** Median |Δu| or |Δv| across matched neutral observations. */
  medianSignalDelta: number | null;
  /** signal / angle (UV units per degree); null when angle unavailable. */
  gainPerDeg: number | null;
  /** Equivalent angular RMS of jitter using gain (degrees); with uncertainty note. */
  pairCount: number;
  note: string;
};

/** Per-location early→late repeatability with ray-angle degrees. */
export type FullscreenRepeatabilityRow = {
  estimatorId: FullscreenEstimatorId;
  available: boolean;
  locationKey: string;
  trainTargetId: string;
  repeatTargetId: string;
  gapMs: number | null;
  predDeltaPx: { x: number; y: number } | null;
  predDeltaMagPx: number | null;
  /** Ray angle between early-mean and late-mean predictions (not px proxy). */
  predDeltaDeg: number | null;
  predDeltaKeys: number | null;
  withinVisitDispersionTrainPx: number | null;
  withinVisitDispersionRepeatPx: number | null;
  lateAbsErrorPx: number | null;
  lateAbsErrorDeg: number | null;
  lateAbsErrorKeys: number | null;
};

export type FullscreenRepeatabilitySummary = {
  estimatorId: FullscreenEstimatorId;
  available: boolean;
  validLocationCount: number;
  medianPredDeltaMagPx: number | null;
  p90PredDeltaMagPx: number | null;
  medianPredDeltaDeg: number | null;
  p90PredDeltaDeg: number | null;
  medianPredDeltaKeys: number | null;
  p90PredDeltaKeys: number | null;
  medianLateAbsErrorPx: number | null;
  medianLateAbsErrorDeg: number | null;
};

export type FullscreenMatchedPoseShiftRow = {
  estimatorId: FullscreenEstimatorId;
  available: boolean;
  locationKey: string;
  poseBlockId: string;
  neutralTargetId: string;
  poseTargetId: string;
  predDeltaPx: { x: number; y: number } | null;
  predDeltaMagPx: number | null;
  predDeltaDeg: number | null;
  predDeltaKeys: number | null;
  withinVisitDispersionNeutralPx: number | null;
  withinVisitDispersionPosePx: number | null;
  shiftExceedsWithinVisit: boolean | null;
};

export type FullscreenMatchedPoseShiftSummary = {
  estimatorId: FullscreenEstimatorId;
  available: boolean;
  pairCount: number;
  medianPredDeltaMagPx: number | null;
  p90PredDeltaMagPx: number | null;
  medianPredDeltaDeg: number | null;
  p90PredDeltaDeg: number | null;
  medianPredDeltaKeys: number | null;
  p90PredDeltaKeys: number | null;
  fractionShiftExceedsWithinVisit: number | null;
};

export type FullScreenFeasibilityBundle = {
  schema_version: 1;
  kind: typeof FULLSCREEN_FEASIBILITY_KIND;
  created_at_ms: number;
  dataSource: "synthetic_fixture" | "session_held_out";
  experimentSeed: number;
  /** Explicit pose-convention versioning for exports. */
  poseConventionVersion: string;
  collectionGate: "extractor_independent";
  visitOrder: Record<string, number>;
  frozenDisplay: FrozenDisplayGeometry;
  physicalDisplay: PhysicalDisplayConfig;
  angularGeometry: AngularGeometryContext;
  meanKeyWidthPx: number | null;
  settleMs: number;
  protocol: ProtocolAuditSummary;
  /** Accepted jitter observations reconciled against full protocol. */
  jitterProtocol: {
    targetCount: number;
    acceptedObservationCount: number;
    rejectCount: number;
    note: string;
  };
  rejectionCoverage: RejectionCoverageCompare[];
  trainPoseCoverage: TrainPoseCoverage;
  fixationPoseAchievements: FixationPoseAchievement[];
  poseVerifyRejectCount: number;
  poseVerifyAcceptedCount: number;
  estimators: FullscreenEstimatorRow[];
  jitterDrift: JitterDriftRow[];
  signalGain: SignalGainRow[];
  fixationErrors: FixationErrorRow[];
  matchedPoseShifts: FullscreenMatchedPoseShiftRow[];
  matchedPoseShiftSummaries: FullscreenMatchedPoseShiftSummary[];
  repeatability: FullscreenRepeatabilityRow[];
  repeatabilitySummaries: FullscreenRepeatabilitySummary[];
  defectHypothesisNotes: string[];
  notes: string[];
};

import type { AxisErrorSummary } from "./signalStats";
import type { FrameSize } from "./frameGeometry";
import type {
  ProtocolAuditSummary,
  RejectionCoverageCompare,
} from "./signalAuditTypes";
import type { PlaneBounds } from "./types";

export type HeadPoseEstimatorId =
  | "std_affine_pose_train"
  | "head_yaw_pitch_affine"
  | "std_affine_neutral_only";

export type HeadPoseEstimatorRow = {
  id: HeadPoseEstimatorId;
  label: string;
  available: boolean;
  /** Training set description. */
  trainSet: "pose_diverse" | "neutral_only";
  heldOut: AxisErrorSummary;
  heldOutSignedBiasDyPx: number | null;
  /** Held-out on independent head test blocks (not val-*). */
  headTestHeldOut: AxisErrorSummary;
  baselineCenter: AxisErrorSummary;
  heldOutMedianKeys: number | null;
  heldOutP90Keys: number | null;
  sharedObservationCount: number;
  trainSampleCount: number | null;
  note: string;
};

export type PoseBlockStats = {
  blockId: string;
  role: "train" | "test" | "repeat" | "validation" | "other";
  observationCount: number;
  sharedUvPoseCount: number;
  fixationCount: number;
  meanYaw: number | null;
  meanPitch: number | null;
  stdYaw: number | null;
  stdPitch: number | null;
  /** Mean yaw − neutral_train mean yaw (experimental proxy delta). */
  deltaYawVsNeutralTrain: number | null;
  deltaPitchVsNeutralTrain: number | null;
};

/** Per-fixation achieved head orientation (aggregate means only). */
export type FixationPoseAchievement = {
  targetId: string;
  blockId: string;
  role: PoseBlockStats["role"];
  headCue: string | null;
  observationCount: number;
  meanYaw: number | null;
  meanPitch: number | null;
  /** Matched neutral_train target id at the same screen location, when known. */
  matchedNeutralTargetId: string | null;
  deltaYawVsMatchedNeutral: number | null;
  deltaPitchVsMatchedNeutral: number | null;
};

/** Unregularized standardized design condition on eligible shared train rows. */
export type TrainDesignConditioning = {
  featureNames: readonly ["u", "v", "yaw", "pitch"];
  sampleCount: number;
  /** Singular values of column-standardized [u,v,yaw,pitch], descending. */
  singularValues: number[];
  /** σ_min / σ_max of the standardized design (null if undefined). */
  minSingularRatio: number | null;
  minSingularRatioThreshold: number;
  numericalRank: number;
  expectedRank: 4;
  wellConditioned: boolean;
  note: string;
};

export type TrainPoseCoverage = {
  /** Experimental proxy: measured head yaw/pitch, not optical gaze. */
  poseIsExperimentalProxy: true;
  /** Same explicit membership as primary fit (cal-/train- ids in train blocks). */
  trainSampleCount: number;
  trainFixationCount: number;
  yawMin: number | null;
  yawMax: number | null;
  pitchMin: number | null;
  pitchMax: number | null;
  yawSpan: number | null;
  pitchSpan: number | null;
  minSpanDegrees: number;
  design: TrainDesignConditioning;
  /** Independent head-test fixation yaw/pitch span (achieved, not cues). */
  testFixationCount: number;
  testYawSpan: number | null;
  testPitchSpan: number | null;
  testPoseSufficient: boolean;
  sufficient: boolean;
  unavailableReason: string | null;
  notes: string[];
};

export type HeadBlockAccuracyRow = {
  estimatorId: HeadPoseEstimatorId;
  available: boolean;
  blockId: string;
  observationCount: number;
  medianPx: number | null;
  p90Px: number | null;
  medianAbsDyPx: number | null;
  signedBiasDyPx: number | null;
  signedBiasDxPx: number | null;
};

/** Matched-location neutral→pose prediction shift on independent test blocks. */
export type MatchedPoseShiftRow = {
  estimatorId: HeadPoseEstimatorId;
  available: boolean;
  locationKey: string;
  poseBlockId: string;
  neutralTargetId: string;
  poseTargetId: string;
  predDeltaPx: { x: number; y: number } | null;
  predDeltaMagPx: number | null;
  withinVisitDispersionNeutralPx: number | null;
  withinVisitDispersionPosePx: number | null;
  /** True when |shift| exceeds max(within-visit) + margin. */
  shiftExceedsWithinVisit: boolean | null;
};

export type MatchedPoseShiftSummary = {
  estimatorId: HeadPoseEstimatorId;
  available: boolean;
  pairCount: number;
  medianPredDeltaMagPx: number | null;
  p90PredDeltaMagPx: number | null;
  fractionShiftExceedsWithinVisit: number | null;
};

export type HeadRepeatabilityRow = {
  estimatorId: HeadPoseEstimatorId;
  available: boolean;
  locationKey: string;
  trainTargetId: string;
  repeatTargetId: string;
  gapMs: number | null;
  predDeltaPx: { x: number; y: number } | null;
  predDeltaMagPx: number | null;
  withinVisitDispersionTrainPx: number | null;
  withinVisitDispersionRepeatPx: number | null;
  lateAbsErrorPx: number | null;
};

export type HeadRepeatabilitySummary = {
  estimatorId: HeadPoseEstimatorId;
  available: boolean;
  validLocationCount: number;
  medianPredDeltaMagPx: number | null;
  p90PredDeltaMagPx: number | null;
  medianLateAbsErrorPx: number | null;
};

export type HeadPoseSensitivity = {
  estimatorId: HeadPoseEstimatorId;
  available: boolean;
  /** Both head-test and late-neutral errors use fixation-level means. */
  errorAggregation: "fixation_mean";
  /** Fixation-level exploratory: mean signed dy vs mean pitch on head TEST fixations. */
  signedDyVsPitchCorr: number | null;
  signedDyVsPitchFixationCount: number;
  signedDxVsYawCorr: number | null;
  signedDxVsYawFixationCount: number;
  headTestMedianPx: number | null;
  lateNeutralMedianPx: number | null;
  headMinusLateNeutralMedianPx: number | null;
  notes: string[];
};

export type HeadPoseBundle = {
  schema_version: 1;
  created_at_ms: number;
  dataSource: "synthetic_fixture" | "session_held_out";
  experimentSeed: number;
  collectionGate: "extractor_independent";
  visitOrder: Record<string, number>;
  frozenPlane: PlaneBounds;
  frozenCameraFrame: FrameSize | null;
  cameraFreezeEnforced: boolean;
  meanKeyWidthPx: number | null;
  settleMs: number;
  protocol: ProtocolAuditSummary;
  rejectionCoverage: RejectionCoverageCompare[];
  poseBlockStats: PoseBlockStats[];
  trainPoseCoverage: TrainPoseCoverage;
  fixationPoseAchievements: FixationPoseAchievement[];
  estimators: HeadPoseEstimatorRow[];
  blockAccuracy: HeadBlockAccuracyRow[];
  matchedPoseShifts: MatchedPoseShiftRow[];
  matchedPoseShiftSummaries: MatchedPoseShiftSummary[];
  repeatability: HeadRepeatabilityRow[];
  repeatabilitySummaries: HeadRepeatabilitySummary[];
  headPoseSensitivity: HeadPoseSensitivity[];
  defectHypothesisNotes: string[];
  notes: string[];
};

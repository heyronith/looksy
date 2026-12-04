import type { AxisErrorSummary } from "./signalStats";
import type { FrameSize } from "./frameGeometry";
import type {
  ProtocolAuditSummary,
  RejectionCoverageCompare,
} from "./signalAuditTypes";
import type { PlaneBounds } from "./types";

export type HeadPoseEstimatorId =
  | "std_affine_control"
  | "head_yaw_pitch_affine";

export type HeadPoseEstimatorRow = {
  id: HeadPoseEstimatorId;
  label: string;
  available: boolean;
  heldOut: AxisErrorSummary;
  /** Vertical signed bias on held-out val-* (px). */
  heldOutSignedBiasDyPx: number | null;
  baselineCenter: AxisErrorSummary;
  heldOutMedianKeys: number | null;
  heldOutP90Keys: number | null;
  sharedObservationCount: number;
  trainSampleCount: number | null;
  note: string;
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

export type HeadRepeatabilityRow = {
  estimatorId: HeadPoseEstimatorId;
  available: boolean;
  locationKey: string;
  trainTargetId: string;
  repeatTargetId: string;
  gapMs: number | null;
  predDeltaPx: { x: number; y: number } | null;
  predDeltaMagPx: number | null;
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
  /** Exploratory: signed dy vs mean pitch on head test frames (shared). */
  signedDyVsPitchCorr: number | null;
  signedDyVsPitchPairCount: number;
  /** Exploratory: signed dx vs mean yaw on head test frames. */
  signedDxVsYawCorr: number | null;
  signedDxVsYawPairCount: number;
  /** Median error on all head-* test blocks. */
  headTestMedianPx: number | null;
  /** Median error on neutral_repeat (same locations, neutral pose). */
  neutralRepeatMedianPx: number | null;
  /** headTestMedian − neutralRepeatMedian (null if either missing). */
  headMinusNeutralMedianPx: number | null;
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
  estimators: HeadPoseEstimatorRow[];
  blockAccuracy: HeadBlockAccuracyRow[];
  repeatability: HeadRepeatabilityRow[];
  repeatabilitySummaries: HeadRepeatabilitySummary[];
  headPoseSensitivity: HeadPoseSensitivity[];
  defectHypothesisNotes: string[];
  notes: string[];
};

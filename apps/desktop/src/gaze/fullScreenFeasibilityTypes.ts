import type { AxisErrorSummary } from "./signalStats";
import type { FrameSize } from "./frameGeometry";
import type {
  ProtocolAuditSummary,
  RejectionCoverageCompare,
} from "./signalAuditTypes";
import type { PlaneBounds } from "./types";
import type { WindowGeometrySnapshot } from "../lib/windowGeometry";
import type { TrainPoseCoverage } from "./headPoseTypes";

export const FULLSCREEN_FEASIBILITY_KIND =
  "full_screen_gaze_feasibility" as const;

export type PhysicalDisplayConfig = {
  /** Active display width in millimetres (operator-entered). */
  widthMm: number;
  /** Active display height in millimetres (operator-entered). */
  heightMm: number;
  /** Approximate eye-to-screen distance in millimetres. */
  viewingDistanceMm: number;
};

export type FrozenDisplayGeometry = {
  window: WindowGeometrySnapshot;
  plane: PlaneBounds;
  camera: FrameSize;
  devicePixelRatio: number;
};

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
};

export type FullscreenEstimatorRow = {
  id: FullscreenEstimatorId;
  label: string;
  available: boolean;
  trainSet: "pose_diverse";
  heldOut: AxisErrorSummary;
  headTestHeldOut: AxisErrorSummary;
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
  sampleCount: number;
  /** Iris UV RMS jitter (dimensionless eye-width units). */
  irisUvRms: number | null;
  /** Peak-to-peak iris UV magnitude. */
  irisUvPeakToPeak: number | null;
  /** Linear drift magnitude of iris UV over the fixation (end−start). */
  irisUvDrift: number | null;
  /** Predicted gaze RMS jitter in CSS px (UV-only pose-train model when fit). */
  predRmsPx: number | null;
  predDriftPx: number | null;
};

export type FixationErrorRow = {
  estimatorId: FullscreenEstimatorId;
  targetId: string;
  blockId: string;
  meanAbsErrorPx: number | null;
  meanAbsErrorDeg: number | null;
  meanAbsErrorKeys: number | null;
  sampleCount: number;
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
  meanKeyWidthPx: number | null;
  settleMs: number;
  protocol: ProtocolAuditSummary;
  rejectionCoverage: RejectionCoverageCompare[];
  trainPoseCoverage: TrainPoseCoverage;
  poseVerifyRejectCount: number;
  estimators: FullscreenEstimatorRow[];
  jitterDrift: JitterDriftRow[];
  fixationErrors: FixationErrorRow[];
  repeatabilityMedianPx: number | null;
  repeatabilityMedianDeg: number | null;
  defectHypothesisNotes: string[];
  notes: string[];
};

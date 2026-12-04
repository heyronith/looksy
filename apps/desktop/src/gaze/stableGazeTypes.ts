import type { AxisErrorSummary } from "./signalStats";
import type { FrameSize } from "./frameGeometry";
import type {
  ProtocolAuditSummary,
  RejectionCoverageCompare,
} from "./signalAuditTypes";
import type { PlaneBounds } from "./types";

export type StableGazeEstimatorId =
  | "legacy_v1_control"
  | "eye_width_indep_axis"
  | "eye_width_std_affine";

export type StableGazeEstimatorRow = {
  id: StableGazeEstimatorId;
  label: string;
  regression:
    | "legacy_no_norm_poly"
    | "indep_axis_linear"
    | "std_minimal_affine";
  /** False when fit failed — repeatability rows for this id are unavailable. */
  available: boolean;
  heldOut: AxisErrorSummary;
  baselineCenter: AxisErrorSummary;
  heldOutMedianKeys: number | null;
  heldOutP90Keys: number | null;
  sharedObservationCount: number;
  trainSampleCount: number | null;
  note: string;
};

/** Per-estimator early→late location row on shared observations only. */
export type EstimatorRepeatabilityLocation = {
  estimatorId: StableGazeEstimatorId;
  available: boolean;
  locationKey: string;
  earlyTargetId: string;
  lateTargetId: string;
  gapMs: number | null;
  earlySharedCount: number;
  lateSharedCount: number;
  /** Signed late−early prediction shift in plane px. */
  predDeltaPx: { x: number; y: number } | null;
  predDeltaMagPx: number | null;
  withinVisitDispersionEarlyPx: number | null;
  withinVisitDispersionLatePx: number | null;
  /** Mean absolute error of late-block predictions vs intended (px). */
  lateAbsErrorPx: number | null;
  note: string;
};

export type EstimatorRepeatabilitySummary = {
  estimatorId: StableGazeEstimatorId;
  available: boolean;
  locationCount: number;
  validLocationCount: number;
  medianPredDeltaMagPx: number | null;
  p90PredDeltaMagPx: number | null;
  medianLateAbsErrorPx: number | null;
  note: string;
};

/** Location-level feature / pose covariates (estimator-independent). */
export type BlockPairCovariates = {
  locationKey: string;
  earlyTargetId: string;
  lateTargetId: string;
  gapMs: number | null;
  featureDeltaUv: { u: number; v: number } | null;
  headDelta: { yaw: number; pitch: number; roll: number } | null;
  headValidFrameCountEarly: number;
  headValidFrameCountLate: number;
  eyelidOpenDelta: number | null;
  /** How openness was aggregated when available. */
  eyelidAggregation: "both_eyes" | "left_only" | "right_only" | "missing";
  eyelidValidFrameCountEarly: number;
  eyelidValidFrameCountLate: number;
};

export type DriftCovariateSummary = {
  /** Exploratory |predΔ| vs |headΔ| using independent-axis when available. */
  predDeltaVsHeadDeltaCorr: number | null;
  predDeltaVsHeadPairCount: number;
  predDeltaVsEyelidDeltaCorr: number | null;
  predDeltaVsEyelidPairCount: number;
  /** Per-axis exploratory correlations (vertical failure probe). */
  predDeltaXVsHeadYawCorr: number | null;
  predDeltaXVsHeadYawPairCount: number;
  predDeltaYVsHeadPitchCorr: number | null;
  predDeltaYVsHeadPitchPairCount: number;
  predDeltaYVsEyelidDeltaCorr: number | null;
  predDeltaYVsEyelidPairCount: number;
  featureDeltaVsHeadDeltaCorr: number | null;
  featureDeltaVsHeadPairCount: number;
  featureDeltaVsEyelidDeltaCorr: number | null;
  featureDeltaVsEyelidPairCount: number;
  /** Total early→late location pairs in the plan (not all usable). */
  locationPairCount: number;
  /** Estimator id used for predΔ correlations, or null if none available. */
  predDeltaEstimatorId: StableGazeEstimatorId | null;
  notes: string[];
};

export type SplitCoverageRow = {
  split: "early" | "mid" | "late" | "validation" | "all";
  observationCount: number;
  sharedValidCount: number;
  v1Accepted: number;
  eyeWidthUvAccepted: number;
};

export type StableGazeBundle = {
  schema_version: 1;
  created_at_ms: number;
  dataSource: "synthetic_fixture" | "session_held_out";
  experimentSeed: number;
  collectionGate: "extractor_independent";
  visitOrder: Record<string, number>;
  frozenPlane: PlaneBounds;
  frozenCameraFrame: FrameSize | null;
  cameraFreezeEnforced: boolean;
  /** Measured mean key width used for key-normalized errors (null if unavailable). */
  meanKeyWidthPx: number | null;
  settleMs: number;
  /** Task 03.7-style protocol evidence (render/timing/rejects). */
  protocol: ProtocolAuditSummary;
  rejectionCoverage: RejectionCoverageCompare[];
  splitCoverage: SplitCoverageRow[];
  estimators: StableGazeEstimatorRow[];
  /** Per-estimator × location early→late repeatability on shared obs. */
  blockRepeatability: EstimatorRepeatabilityLocation[];
  repeatabilitySummaries: EstimatorRepeatabilitySummary[];
  /** Mid-block revisits are not part of the primary early→late comparison. */
  midRevisitNote: string;
  blockPairCovariates: BlockPairCovariates[];
  driftCovariates: DriftCovariateSummary;
  weakAxisNotes: string[];
  defectHypothesisNotes: string[];
  notes: string[];
};

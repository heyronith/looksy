import type { AxisErrorSummary } from "./signalStats";
import type { FrameSize } from "./frameGeometry";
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
  heldOut: AxisErrorSummary;
  baselineCenter: AxisErrorSummary;
  heldOutMedianKeys: number | null;
  heldOutP90Keys: number | null;
  sharedObservationCount: number;
  trainSampleCount: number | null;
  note: string;
};

export type BlockRepeatabilityRow = {
  locationKey: string;
  earlyTargetId: string;
  lateTargetId: string;
  earlyBlockId: string;
  lateBlockId: string;
  gapMs: number | null;
  predDeltaPx: { x: number; y: number } | null;
  predDeltaNorm: number | null;
  featureDeltaUv: { u: number; v: number } | null;
  headDelta: { yaw: number; pitch: number; roll: number } | null;
  eyelidOpenDelta: number | null;
  note: string;
};

export type DriftCovariateSummary = {
  /** |predΔ| vs |headΔ| (yaw/pitch/roll hypot) across early→late pairs. */
  predDeltaVsHeadDeltaCorr: number | null;
  /** |predΔ| vs |Δeye_open|. */
  predDeltaVsEyelidDeltaCorr: number | null;
  /** |featureΔuv| vs |headΔ|. */
  featureDeltaVsHeadDeltaCorr: number | null;
  /** |featureΔuv| vs |Δeye_open|. */
  featureDeltaVsEyelidDeltaCorr: number | null;
  pairCount: number;
  notes: string[];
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
  estimators: StableGazeEstimatorRow[];
  blockRepeatability: BlockRepeatabilityRow[];
  driftCovariates: DriftCovariateSummary;
  weakAxisNotes: string[];
  defectHypothesisNotes: string[];
  notes: string[];
};

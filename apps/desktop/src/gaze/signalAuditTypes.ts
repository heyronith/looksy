import type { AxisErrorSummary } from "./signalStats";
import type { FrameSize } from "./frameGeometry";
import type { MinimalIrisVariant } from "./minimalIrisAffine";
import type { PlaneBounds } from "./types";

/** DOM-measured target pose at rAF acknowledgement (not physical photon time). */
export type TargetRenderMeasurement = {
  measuredCenterNorm: { x: number; y: number };
  measuredRectCss: { left: number; top: number; width: number; height: number };
  /** Plane used for normalization — must be the session frozen rect. */
  frozenPlaneUsed: PlaneBounds;
  /** Live plane CSS rect at ack, for drift vs freeze reporting. */
  livePlaneRectCss: {
    left: number;
    top: number;
    width: number;
    height: number;
  } | null;
  /** Hypotenuse of live−frozen plane rect deltas (px). */
  planeRectDeltaPx: number | null;
  measurementStatus: "measured";
  acknowledgementKind: "raf_ack";
};

export type ProtocolPointAudit = {
  targetId: string;
  visitOrder: number;
  intended: { x: number; y: number };
  measuredCenterNorm: { x: number; y: number } | null;
  measurementStatus: "measured" | "missing";
  positionMismatchNorm: number | null;
  positionMismatchPx: number | null;
  planeRectDeltaPx: number | null;
  revisitOf: string | null;
  displayedAtMs: number | null;
  settleEndsAtMs: number | null;
  firstFeatureTimestampMs: number | null;
  firstAcceptedAtMs: number | null;
  /** firstFeatureTimestamp − settleEndsAt (negative ⇒ pre-settle leak). */
  featureAfterSettleMs: number | null;
  /** firstAcceptedAt − firstFeatureTimestamp. */
  featureToAcceptDelayMs: number | null;
  settleToFirstAcceptMs: number | null;
  medianSampleSpacingMs: number | null;
  acceptedCount: number;
  /** Rejects across all attempts for this target id. */
  rejectCount: number;
  topRejectReason: string | null;
  acknowledgementKind: "raf_ack" | null;
};

export type ProtocolAuditSummary = {
  clockDomain: "monotonic";
  frozenPlane: PlaneBounds;
  frozenKeyboardPlane: PlaneBounds | null;
  frozenCameraFrame: FrameSize | null;
  cameraFreezeEnforced: boolean;
  points: ProtocolPointAudit[];
  totalAccepted: number;
  totalRejected: number;
  rejectReasonCounts: Record<string, number>;
  medianPositionMismatchPx: number | null;
  maxPositionMismatchPx: number | null;
  notes: string[];
};

export type CorrelationBlock = {
  channel: string;
  /** Intended axis for weak-signal flagging: u→x, v→y. */
  intendedAxis: "x" | "y";
  frameVsTargetX: number | null;
  frameVsTargetY: number | null;
  fixationVsTargetX: number | null;
  fixationVsTargetY: number | null;
  /** Pearson on the intended axis (fixation-level); null = unavailable. */
  intendedFixationCorr: number | null;
  intendedCorrAvailable: boolean;
};

export type EstimatorCompareRow = {
  id: string;
  label: string;
  extractor: "v1" | "v2" | "minimal_iris";
  regression:
    | "legacy_no_norm_poly"
    | "v2_norm_poly"
    | "minimal_affine";
  minimalVariant?: MinimalIrisVariant;
  heldOut: AxisErrorSummary;
  baselineCenter: AxisErrorSummary;
  heldOutMedianKeys: number | null;
  heldOutP90Keys: number | null;
  /** Shared-observation set size used for this row (identical across comparable rows). */
  sharedObservationCount: number;
  note: string;
};

export type DriftRow = {
  locationKey: string;
  firstTargetId: string;
  revisitTargetId: string;
  firstVisitOrder: number;
  revisitVisitOrder: number;
  gapMs: number | null;
  predDeltaPx: { x: number; y: number } | null;
  featureDelta: { meanIrisU: number; meanIrisV: number } | null;
  withinVisitDispersionFirstPx: number | null;
  withinVisitDispersionRevisitPx: number | null;
  note: string;
};

export type RejectionCoverageCompare = {
  extractor: "v1" | "v2" | "minimal_iris_eyelid_v" | "minimal_iris_eye_width_v";
  acceptedCount: number;
  rejectedCount: number;
  acceptRate: number;
};

export type SignalAuditBundle = {
  schema_version: 1;
  created_at_ms: number;
  dataSource: "synthetic_fixture" | "session_held_out";
  auditSeed: number;
  /**
   * Collection retained frames via extractor-independent gate; v1/v2/minimal
   * validity tallied separately afterward.
   */
  collectionGate: "extractor_independent";
  visitOrder: Record<string, number>;
  protocol: ProtocolAuditSummary;
  correlations: CorrelationBlock[];
  estimators: EstimatorCompareRow[];
  rejectionCoverage: RejectionCoverageCompare[];
  drift: DriftRow[];
  weakAxisNotes: string[];
  defectHypothesisNotes: string[];
  notes: string[];
};

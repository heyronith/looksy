import type { AxisErrorSummary } from "./signalStats";
import type { FrameSize } from "./frameGeometry";
import type { MinimalIrisVariant } from "./minimalIrisAffine";
import type { PlaneBounds } from "./types";

export type ProtocolPointAudit = {
  targetId: string;
  x: number;
  y: number;
  revisitOf: string | null;
  displayedAtMs: number | null;
  firstAcceptedAtMs: number | null;
  settleToFirstAcceptMs: number | null;
  acceptedCount: number;
  rejectCount: number;
  /** Dominant reject reason for this point (aggregate). */
  topRejectReason: string | null;
};

export type ProtocolAuditSummary = {
  clockDomain: "monotonic";
  frozenPlane: PlaneBounds;
  frozenCameraFrame: FrameSize | null;
  cameraFreezeEnforced: boolean;
  points: ProtocolPointAudit[];
  totalAccepted: number;
  totalRejected: number;
  rejectReasonCounts: Record<string, number>;
  notes: string[];
};

export type CorrelationBlock = {
  channel: string;
  /** Frame-level Pearson vs target x / y. */
  frameVsTargetX: number | null;
  frameVsTargetY: number | null;
  /** Per-fixation mean Pearson vs target x / y. */
  fixationVsTargetX: number | null;
  fixationVsTargetY: number | null;
};

export type EstimatorCompareRow = {
  id: string;
  label: string;
  /** Feature extractor identity. */
  extractor: "v1" | "v2" | "minimal_iris";
  /** Regression configuration identity. */
  regression:
    | "legacy_no_norm_poly"
    | "v2_norm_poly"
    | "minimal_affine";
  minimalVariant?: MinimalIrisVariant;
  heldOut: AxisErrorSummary;
  /** Constant-center baseline on the same held-out observations. */
  baselineCenter: AxisErrorSummary;
  heldOutMedianKeys: number | null;
  heldOutP90Keys: number | null;
  /** Frames accepted by this extractor among shared raw observations. */
  acceptedCount: number;
  rejectedCount: number;
  note: string;
};

export type DriftRow = {
  locationKey: string;
  firstTargetId: string;
  revisitTargetId: string;
  gapMs: number | null;
  /** Mean prediction delta (revisit − first) in plane px. */
  predDeltaPx: { x: number; y: number } | null;
  /** Mean feature channel delta (revisit − first) for mean_iris_u/v. */
  featureDelta: { meanIrisU: number; meanIrisV: number } | null;
  withinVisitDispersionPx: number | null;
  note: string;
};

export type RejectionCoverageCompare = {
  extractor: "v1" | "v2";
  acceptedCount: number;
  rejectedCount: number;
  /** Fraction of raw frames accepted. */
  acceptRate: number;
};

export type SignalAuditBundle = {
  schema_version: 1;
  created_at_ms: number;
  dataSource: "synthetic_fixture" | "session_held_out";
  auditSeed: number;
  protocol: ProtocolAuditSummary;
  correlations: CorrelationBlock[];
  estimators: EstimatorCompareRow[];
  rejectionCoverage: RejectionCoverageCompare[];
  drift: DriftRow[];
  weakAxisNotes: string[];
  defectHypothesisNotes: string[];
  notes: string[];
};

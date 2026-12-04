import type {
  CorrelationBlock,
  DriftRow,
  EstimatorCompareRow,
  ProtocolAuditSummary,
  RejectionCoverageCompare,
  SignalAuditBundle,
} from "./signalAuditTypes";

/**
 * Privacy-preserving Task 03.7 export with an **explicit aggregate allowlist**.
 * Does not claim anonymization of gaze-derived aggregates.
 */
export type SignalAuditExportV1 = {
  schema_version: 1;
  kind: "signal_audit";
  exported_at_ms: number;
  privacy: {
    includes_video: false;
    includes_raw_landmarks: false;
    includes_feature_vectors: false;
    includes_sample_predictions: false;
    includes_face_features: false;
    note: string;
  };
  audit: {
    schema_version: 1;
    created_at_ms: number;
    dataSource: SignalAuditBundle["dataSource"];
    auditSeed: number;
    collectionGate: SignalAuditBundle["collectionGate"];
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
};

/** Allowlisted top-level audit keys for export. */
export const SIGNAL_AUDIT_EXPORT_KEYS = [
  "schema_version",
  "created_at_ms",
  "dataSource",
  "auditSeed",
  "collectionGate",
  "visitOrder",
  "protocol",
  "correlations",
  "estimators",
  "rejectionCoverage",
  "drift",
  "weakAxisNotes",
  "defectHypothesisNotes",
  "notes",
] as const;

/** Deep-clone allowlisted nested aggregates (no shared references to live audit). */
function cloneAggregate<T>(value: T): T {
  return structuredClone(value);
}

export function allowlistSignalAudit(
  audit: SignalAuditBundle,
): SignalAuditExportV1["audit"] {
  return {
    schema_version: audit.schema_version,
    created_at_ms: audit.created_at_ms,
    dataSource: audit.dataSource,
    auditSeed: audit.auditSeed,
    collectionGate: cloneAggregate(audit.collectionGate),
    visitOrder: { ...audit.visitOrder },
    protocol: cloneAggregate(audit.protocol),
    correlations: cloneAggregate(audit.correlations),
    estimators: cloneAggregate(audit.estimators),
    rejectionCoverage: cloneAggregate(audit.rejectionCoverage),
    drift: cloneAggregate(audit.drift),
    weakAxisNotes: [...audit.weakAxisNotes],
    defectHypothesisNotes: [...audit.defectHypothesisNotes],
    notes: [...audit.notes],
  };
}

export function buildSignalAuditExport(options: {
  audit: SignalAuditBundle;
  nowMs?: number;
}): SignalAuditExportV1 {
  return {
    schema_version: 1,
    kind: "signal_audit",
    exported_at_ms: options.nowMs ?? Date.now(),
    privacy: {
      includes_video: false,
      includes_raw_landmarks: false,
      includes_feature_vectors: false,
      includes_sample_predictions: false,
      includes_face_features: false,
      note:
        "Aggregate protocol, estimator, correlation, drift, and held-out error summaries only. Raw FaceFeatures, landmarks, and sample-level predictions are never exported. Aggregates remain research diagnostics derived from gaze signals.",
    },
    audit: allowlistSignalAudit(options.audit),
  };
}

export function signalAuditExportJson(payload: SignalAuditExportV1): string {
  return `${JSON.stringify(payload, null, 2)}\n`;
}

export function defaultSignalAuditFilename(exportedAtMs: number): string {
  return `looksy-signal-audit-${exportedAtMs}.json`;
}

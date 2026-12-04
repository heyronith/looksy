import type { SignalAuditBundle } from "./signalAuditTypes";

/**
 * Privacy-preserving Task 03.7 export.
 * Aggregate comparisons / drift / held-out errors only — no biometrics.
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
  audit: SignalAuditBundle;
};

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
        "Aggregate protocol, estimator, correlation, drift, and held-out error summaries only. Raw FaceFeatures and biometric samples are never exported.",
    },
    audit: options.audit,
  };
}

export function signalAuditExportJson(payload: SignalAuditExportV1): string {
  return `${JSON.stringify(payload, null, 2)}\n`;
}

export function defaultSignalAuditFilename(exportedAtMs: number): string {
  return `looksy-signal-audit-${exportedAtMs}.json`;
}

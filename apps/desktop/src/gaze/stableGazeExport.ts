import type { StableGazeBundle } from "./stableGazeTypes";

/**
 * Privacy-preserving Task 03.8 export with an explicit aggregate allowlist.
 * Does not claim anonymization of gaze-derived aggregates.
 */
export type StableGazeExportV1 = {
  schema_version: 1;
  kind: "stable_gaze";
  exported_at_ms: number;
  privacy: {
    includes_video: false;
    includes_raw_landmarks: false;
    includes_feature_vectors: false;
    includes_sample_predictions: false;
    includes_face_features: false;
    note: string;
  };
  experiment: {
    schema_version: 1;
    created_at_ms: number;
    dataSource: StableGazeBundle["dataSource"];
    experimentSeed: number;
    collectionGate: StableGazeBundle["collectionGate"];
    visitOrder: Record<string, number>;
    frozenPlane: StableGazeBundle["frozenPlane"];
    frozenCameraFrame: StableGazeBundle["frozenCameraFrame"];
    cameraFreezeEnforced: boolean;
    meanKeyWidthPx: number | null;
    settleMs: number;
    protocol: StableGazeBundle["protocol"];
    rejectionCoverage: StableGazeBundle["rejectionCoverage"];
    splitCoverage: StableGazeBundle["splitCoverage"];
    estimators: StableGazeBundle["estimators"];
    blockRepeatability: StableGazeBundle["blockRepeatability"];
    repeatabilitySummaries: StableGazeBundle["repeatabilitySummaries"];
    midRevisitNote: string;
    blockPairCovariates: StableGazeBundle["blockPairCovariates"];
    driftCovariates: StableGazeBundle["driftCovariates"];
    weakAxisNotes: string[];
    defectHypothesisNotes: string[];
    notes: string[];
  };
};

export const STABLE_GAZE_EXPORT_KEYS = [
  "schema_version",
  "created_at_ms",
  "dataSource",
  "experimentSeed",
  "collectionGate",
  "visitOrder",
  "frozenPlane",
  "frozenCameraFrame",
  "cameraFreezeEnforced",
  "meanKeyWidthPx",
  "settleMs",
  "protocol",
  "rejectionCoverage",
  "splitCoverage",
  "estimators",
  "blockRepeatability",
  "repeatabilitySummaries",
  "midRevisitNote",
  "blockPairCovariates",
  "driftCovariates",
  "weakAxisNotes",
  "defectHypothesisNotes",
  "notes",
] as const;

function cloneAggregate<T>(value: T): T {
  return structuredClone(value);
}

export function allowlistStableGaze(
  bundle: StableGazeBundle,
): StableGazeExportV1["experiment"] {
  return {
    schema_version: bundle.schema_version,
    created_at_ms: bundle.created_at_ms,
    dataSource: bundle.dataSource,
    experimentSeed: bundle.experimentSeed,
    collectionGate: bundle.collectionGate,
    visitOrder: { ...bundle.visitOrder },
    frozenPlane: cloneAggregate(bundle.frozenPlane),
    frozenCameraFrame: bundle.frozenCameraFrame
      ? cloneAggregate(bundle.frozenCameraFrame)
      : null,
    cameraFreezeEnforced: bundle.cameraFreezeEnforced,
    meanKeyWidthPx: bundle.meanKeyWidthPx,
    settleMs: bundle.settleMs,
    protocol: cloneAggregate(bundle.protocol),
    rejectionCoverage: cloneAggregate(bundle.rejectionCoverage),
    splitCoverage: cloneAggregate(bundle.splitCoverage),
    estimators: cloneAggregate(bundle.estimators),
    blockRepeatability: cloneAggregate(bundle.blockRepeatability),
    repeatabilitySummaries: cloneAggregate(bundle.repeatabilitySummaries),
    midRevisitNote: bundle.midRevisitNote,
    blockPairCovariates: cloneAggregate(bundle.blockPairCovariates),
    driftCovariates: cloneAggregate(bundle.driftCovariates),
    weakAxisNotes: [...bundle.weakAxisNotes],
    defectHypothesisNotes: [...bundle.defectHypothesisNotes],
    notes: [...bundle.notes],
  };
}

export function buildStableGazeExport(options: {
  bundle: StableGazeBundle;
  nowMs?: number;
}): StableGazeExportV1 {
  return {
    schema_version: 1,
    kind: "stable_gaze",
    exported_at_ms: options.nowMs ?? Date.now(),
    privacy: {
      includes_video: false,
      includes_raw_landmarks: false,
      includes_feature_vectors: false,
      includes_sample_predictions: false,
      includes_face_features: false,
      note:
        "Aggregate protocol, estimator, block-repeatability, and drift-covariate summaries only. Raw FaceFeatures, landmarks, UV norms, and model coefficients are never exported.",
    },
    experiment: allowlistStableGaze(options.bundle),
  };
}

export function stableGazeExportJson(payload: StableGazeExportV1): string {
  return `${JSON.stringify(payload, null, 2)}\n`;
}

export function defaultStableGazeFilename(exportedAtMs: number): string {
  return `looksy-stable-gaze-${exportedAtMs}.json`;
}

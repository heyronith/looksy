import type { HeadPoseBundle } from "./headPoseTypes";

export type HeadPoseExportV1 = {
  schema_version: 1;
  kind: "head_pose_compensation";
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
    dataSource: HeadPoseBundle["dataSource"];
    experimentSeed: number;
    collectionGate: HeadPoseBundle["collectionGate"];
    visitOrder: Record<string, number>;
    frozenPlane: HeadPoseBundle["frozenPlane"];
    frozenCameraFrame: HeadPoseBundle["frozenCameraFrame"];
    cameraFreezeEnforced: boolean;
    meanKeyWidthPx: number | null;
    settleMs: number;
    protocol: HeadPoseBundle["protocol"];
    rejectionCoverage: HeadPoseBundle["rejectionCoverage"];
    poseBlockStats: HeadPoseBundle["poseBlockStats"];
    trainPoseCoverage: HeadPoseBundle["trainPoseCoverage"];
    fixationPoseAchievements: HeadPoseBundle["fixationPoseAchievements"];
    estimators: HeadPoseBundle["estimators"];
    blockAccuracy: HeadPoseBundle["blockAccuracy"];
    matchedPoseShifts: HeadPoseBundle["matchedPoseShifts"];
    matchedPoseShiftSummaries: HeadPoseBundle["matchedPoseShiftSummaries"];
    repeatability: HeadPoseBundle["repeatability"];
    repeatabilitySummaries: HeadPoseBundle["repeatabilitySummaries"];
    headPoseSensitivity: HeadPoseBundle["headPoseSensitivity"];
    defectHypothesisNotes: string[];
    notes: string[];
  };
};

function cloneAggregate<T>(value: T): T {
  return structuredClone(value);
}

export function allowlistHeadPose(
  bundle: HeadPoseBundle,
): HeadPoseExportV1["experiment"] {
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
    poseBlockStats: cloneAggregate(bundle.poseBlockStats),
    trainPoseCoverage: cloneAggregate(bundle.trainPoseCoverage),
    fixationPoseAchievements: cloneAggregate(
      bundle.fixationPoseAchievements,
    ),
    estimators: cloneAggregate(bundle.estimators),
    blockAccuracy: cloneAggregate(bundle.blockAccuracy),
    matchedPoseShifts: cloneAggregate(bundle.matchedPoseShifts),
    matchedPoseShiftSummaries: cloneAggregate(
      bundle.matchedPoseShiftSummaries,
    ),
    repeatability: cloneAggregate(bundle.repeatability),
    repeatabilitySummaries: cloneAggregate(bundle.repeatabilitySummaries),
    headPoseSensitivity: cloneAggregate(bundle.headPoseSensitivity),
    defectHypothesisNotes: [...bundle.defectHypothesisNotes],
    notes: [...bundle.notes],
  };
}

export function buildHeadPoseExport(options: {
  bundle: HeadPoseBundle;
  nowMs?: number;
}): HeadPoseExportV1 {
  return {
    schema_version: 1,
    kind: "head_pose_compensation",
    exported_at_ms: options.nowMs ?? Date.now(),
    privacy: {
      includes_video: false,
      includes_raw_landmarks: false,
      includes_feature_vectors: false,
      includes_sample_predictions: false,
      includes_face_features: false,
      note:
        "Aggregate protocol, pose-coverage, per-fixation pose achievement, estimator, matched-shift, repeatability, and sensitivity summaries only. Raw FaceFeatures, landmarks, norms, and coefficients are never exported.",
    },
    experiment: allowlistHeadPose(options.bundle),
  };
}

export function headPoseExportJson(payload: HeadPoseExportV1): string {
  return `${JSON.stringify(payload, null, 2)}\n`;
}

export function defaultHeadPoseFilename(exportedAtMs: number): string {
  return `looksy-head-pose-${exportedAtMs}.json`;
}

import type { FullScreenFeasibilityBundle } from "./fullScreenFeasibilityTypes";
import { FULLSCREEN_FEASIBILITY_KIND } from "./fullScreenFeasibilityTypes";

export type FullScreenFeasibilityExportV1 = {
  schema_version: 1;
  kind: typeof FULLSCREEN_FEASIBILITY_KIND;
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
    kind: typeof FULLSCREEN_FEASIBILITY_KIND;
    created_at_ms: number;
    dataSource: FullScreenFeasibilityBundle["dataSource"];
    experimentSeed: number;
    poseConventionVersion: string;
    collectionGate: FullScreenFeasibilityBundle["collectionGate"];
    visitOrder: Record<string, number>;
    frozenDisplay: FullScreenFeasibilityBundle["frozenDisplay"];
    physicalDisplay: FullScreenFeasibilityBundle["physicalDisplay"];
    angularGeometry: FullScreenFeasibilityBundle["angularGeometry"];
    meanKeyWidthPx: number | null;
    settleMs: number;
    protocol: FullScreenFeasibilityBundle["protocol"];
    jitterProtocol: FullScreenFeasibilityBundle["jitterProtocol"];
    rejectionCoverage: FullScreenFeasibilityBundle["rejectionCoverage"];
    trainPoseCoverage: FullScreenFeasibilityBundle["trainPoseCoverage"];
    fixationPoseAchievements: FullScreenFeasibilityBundle["fixationPoseAchievements"];
    poseVerifyRejectCount: number;
    poseVerifyAcceptedCount: number;
    estimators: FullScreenFeasibilityBundle["estimators"];
    jitterDrift: FullScreenFeasibilityBundle["jitterDrift"];
    signalGain: FullScreenFeasibilityBundle["signalGain"];
    fixationErrors: FullScreenFeasibilityBundle["fixationErrors"];
    matchedPoseShifts: FullScreenFeasibilityBundle["matchedPoseShifts"];
    matchedPoseShiftSummaries: FullScreenFeasibilityBundle["matchedPoseShiftSummaries"];
    repeatability: FullScreenFeasibilityBundle["repeatability"];
    repeatabilitySummaries: FullScreenFeasibilityBundle["repeatabilitySummaries"];
    repeatabilityMedianPx: number | null;
    repeatabilityMedianDeg: number | null;
    defectHypothesisNotes: string[];
    notes: string[];
  };
};

function cloneAggregate<T>(value: T): T {
  return structuredClone(value);
}

export function allowlistFullScreenFeasibility(
  bundle: FullScreenFeasibilityBundle,
): FullScreenFeasibilityExportV1["experiment"] {
  return {
    schema_version: bundle.schema_version,
    kind: bundle.kind,
    created_at_ms: bundle.created_at_ms,
    dataSource: bundle.dataSource,
    experimentSeed: bundle.experimentSeed,
    poseConventionVersion: bundle.poseConventionVersion,
    collectionGate: bundle.collectionGate,
    visitOrder: { ...bundle.visitOrder },
    frozenDisplay: cloneAggregate(bundle.frozenDisplay),
    physicalDisplay: { ...bundle.physicalDisplay },
    angularGeometry: cloneAggregate(bundle.angularGeometry),
    meanKeyWidthPx: bundle.meanKeyWidthPx,
    settleMs: bundle.settleMs,
    protocol: cloneAggregate(bundle.protocol),
    jitterProtocol: { ...bundle.jitterProtocol },
    rejectionCoverage: cloneAggregate(bundle.rejectionCoverage),
    trainPoseCoverage: cloneAggregate(bundle.trainPoseCoverage),
    fixationPoseAchievements: cloneAggregate(bundle.fixationPoseAchievements),
    poseVerifyRejectCount: bundle.poseVerifyRejectCount,
    poseVerifyAcceptedCount: bundle.poseVerifyAcceptedCount,
    estimators: cloneAggregate(bundle.estimators),
    jitterDrift: cloneAggregate(bundle.jitterDrift),
    signalGain: cloneAggregate(bundle.signalGain),
    fixationErrors: cloneAggregate(bundle.fixationErrors),
    matchedPoseShifts: cloneAggregate(bundle.matchedPoseShifts),
    matchedPoseShiftSummaries: cloneAggregate(bundle.matchedPoseShiftSummaries),
    repeatability: cloneAggregate(bundle.repeatability),
    repeatabilitySummaries: cloneAggregate(bundle.repeatabilitySummaries),
    repeatabilityMedianPx: bundle.repeatabilityMedianPx,
    repeatabilityMedianDeg: bundle.repeatabilityMedianDeg,
    defectHypothesisNotes: [...bundle.defectHypothesisNotes],
    notes: [...bundle.notes],
  };
}

export function buildFullScreenFeasibilityExport(options: {
  bundle: FullScreenFeasibilityBundle;
  nowMs?: number;
}): FullScreenFeasibilityExportV1 {
  return {
    schema_version: 1,
    kind: FULLSCREEN_FEASIBILITY_KIND,
    exported_at_ms: options.nowMs ?? Date.now(),
    privacy: {
      includes_video: false,
      includes_raw_landmarks: false,
      includes_feature_vectors: false,
      includes_sample_predictions: false,
      includes_face_features: false,
      note:
        "Aggregate protocol, frozen geometry, angular-geometry quality, pose-convention version, estimator, jitter/drift, gain, matched-shift, and repeatability summaries only. Raw FaceFeatures, landmarks, norms, and coefficients are never exported.",
    },
    experiment: allowlistFullScreenFeasibility(options.bundle),
  };
}

export function fullScreenFeasibilityExportJson(
  payload: FullScreenFeasibilityExportV1,
): string {
  return `${JSON.stringify(payload, null, 2)}\n`;
}

export function defaultFullScreenFeasibilityFilename(
  exportedAtMs: number,
): string {
  return `looksy-fullscreen-feasibility-${exportedAtMs}.json`;
}

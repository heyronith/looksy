import { isValidationTargetId, visitOrderMap } from "./auditTargets";
import {
  evaluateStandardizedMinimalAffine,
  fitStandardizedMinimalAffine,
  predictStandardizedAffine,
  type StandardizedAffineModel,
} from "./independentAxisLinear";
import {
  evaluateHeadCompensatedAffine,
  fitHeadCompensatedAffine,
  predictHeadCompensatedAffine,
  type HeadCompensatedAffineModel,
  type HeadPoseFeatures,
} from "./headPoseAffine";
import { isFitEligibleTargetId } from "./fitCalibration";
import type { FrameSize } from "./frameGeometry";
import {
  isHeadPoseTestBlockId,
  isHeadPoseTrainBlockId,
  isHeadTrainTargetId,
} from "./headPoseTargets";
import {
  median,
  percentile,
  standardizedDesignSingularValues,
} from "./linalg";
import { extractMinimalIris } from "./minimalIrisAffine";
import {
  buildProtocolAudit,
  type PointRejectTally,
  type RawAuditObservation,
} from "./signalAudit";
import type { TargetRenderMeasurement as RenderMeas } from "./signalAuditTypes";
import { axisErrorsFromPredictions, pearson } from "./signalStats";
import type {
  FixationPoseAchievement,
  HeadBlockAccuracyRow,
  HeadPoseBundle,
  HeadPoseEstimatorId,
  HeadPoseEstimatorRow,
  HeadPoseSensitivity,
  HeadRepeatabilityRow,
  HeadRepeatabilitySummary,
  MatchedPoseShiftRow,
  MatchedPoseShiftSummary,
  PoseBlockStats,
  TrainDesignConditioning,
  TrainPoseCoverage,
} from "./headPoseTypes";
import type {
  CalibrationTarget,
  CollectedSample,
  FaceFeaturesV1,
  PlaneBounds,
  Point2,
} from "./types";

/** Minimum train/test yaw/pitch span (degrees) for interpretable pose compensation. */
export const MIN_TRAIN_POSE_SPAN_DEG = 8;

/**
 * Minimum σ_min/σ_max of column-standardized [u,v,yaw,pitch] on eligible train rows.
 * Below this, pose compensation is treated as nonidentifiable / uninterpretable.
 */
export const MIN_DESIGN_SINGULAR_RATIO = 1e-3;

export type RawHeadPoseObservation = {
  targetId: string;
  target: { x: number; y: number };
  revisitOf: string | null;
  blockId: string | null;
  headCue: string | null;
  displayedAtMs: number;
  settleEndsAtMs: number;
  acceptedAtMs: number;
  featureTimestampMs: number;
  render: RenderMeas | null;
  face: FaceFeaturesV1;
};

function toAuditRaw(o: RawHeadPoseObservation): RawAuditObservation {
  return {
    targetId: o.targetId,
    target: { ...o.target },
    revisitOf: o.revisitOf,
    displayedAtMs: o.displayedAtMs,
    settleEndsAtMs: o.settleEndsAtMs,
    acceptedAtMs: o.acceptedAtMs,
    featureTimestampMs: o.featureTimestampMs,
    render: o.render,
    face: o.face,
  };
}

export function extractHeadFeats(
  face: FaceFeaturesV1,
  frame: FrameSize | null,
): HeadPoseFeatures | null {
  const uv = extractMinimalIris(face, "eye_width_v", frame);
  if (!uv || !face.head_pose) return null;
  const { yaw, pitch } = face.head_pose;
  if (![yaw, pitch].every(Number.isFinite)) return null;
  return { u: uv.u, v: uv.v, yaw, pitch, note: uv.note };
}

function avg(xs: number[]): number | null {
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
}

function stdev(xs: number[]): number | null {
  if (xs.length < 2) return xs.length === 1 ? 0 : null;
  const m = avg(xs)!;
  return Math.sqrt(
    xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1),
  );
}

function keysFrom(
  medianPx: number | null,
  p90Px: number | null,
  meanKeyWidthPx: number | null,
): { med: number | null; p90: number | null } {
  if (meanKeyWidthPx == null || !(meanKeyWidthPx > 0)) {
    return { med: null, p90: null };
  }
  return {
    med: medianPx != null ? medianPx / meanKeyWidthPx : null,
    p90: p90Px != null ? p90Px / meanKeyWidthPx : null,
  };
}

function baselineAxis(
  samples: CollectedSample[],
  plane: PlaneBounds,
  filter: (id: string) => boolean,
) {
  const rows: Array<{ dxPx: number; dyPx: number }> = [];
  for (const s of samples) {
    if (!filter(s.targetId)) continue;
    rows.push({
      dxPx: (0.5 - s.target.x) * plane.width,
      dyPx: (0.5 - s.target.y) * plane.height,
    });
  }
  return axisErrorsFromPredictions(rows);
}

function toCollected(obs: RawHeadPoseObservation): CollectedSample {
  return {
    targetId: obs.targetId,
    target: { ...obs.target },
    features: {
      timestamp_ms: obs.featureTimestampMs,
      validity: "valid",
      vector: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      leftIris: null,
      rightIris: null,
      notes: [],
    },
  };
}

function dispersionPx(preds: Point2[], plane: PlaneBounds): number | null {
  if (!preds.length) return null;
  const mx = avg(preds.map((p) => p.x))!;
  const my = avg(preds.map((p) => p.y))!;
  return avg(
    preds.map((p) =>
      Math.hypot((p.x - mx) * plane.width, (p.y - my) * plane.height),
    ),
  );
}

function evalErrors(
  indices: number[],
  raw: RawHeadPoseObservation[],
  plane: PlaneBounds,
  predict: (i: number) => Point2 | null,
) {
  const rows: Array<{ dxPx: number; dyPx: number }> = [];
  for (const i of indices) {
    const pred = predict(i);
    if (!pred) continue;
    const t = raw[i]!.target;
    rows.push({
      dxPx: (pred.x - t.x) * plane.width,
      dyPx: (pred.y - t.y) * plane.height,
    });
  }
  return axisErrorsFromPredictions(rows);
}

function blockRole(blockId: string | null): PoseBlockStats["role"] {
  if (!blockId) return "other";
  if (isHeadPoseTrainBlockId(blockId)) return "train";
  if (blockId === "test_neutral_late") return "repeat";
  if (isHeadPoseTestBlockId(blockId)) return "test";
  if (blockId === "validation") return "validation";
  return "other";
}

function isPrimaryTrainId(id: string): boolean {
  return isHeadTrainTargetId(id) && isFitEligibleTargetId(id);
}

function isHeadTestEvalId(id: string): boolean {
  return (
    id.startsWith("test-") &&
    !id.startsWith("test-neutral") &&
    !isValidationTargetId(id)
  );
}

function buildPoseBlockStats(
  raw: RawHeadPoseObservation[],
  sharedIdx: number[],
  featsAll: Array<HeadPoseFeatures | null>,
): PoseBlockStats[] {
  const sharedSet = new Set(sharedIdx);
  const byBlock = new Map<string, number[]>();
  for (let i = 0; i < raw.length; i += 1) {
    const b = raw[i]!.blockId ?? "unknown";
    const list = byBlock.get(b) ?? [];
    list.push(i);
    byBlock.set(b, list);
  }

  const neutralIdx = byBlock.get("neutral_train") ?? [];
  const neutralYaws = neutralIdx
    .filter((i) => sharedSet.has(i) && featsAll[i])
    .map((i) => featsAll[i]!.yaw);
  const neutralPitches = neutralIdx
    .filter((i) => sharedSet.has(i) && featsAll[i])
    .map((i) => featsAll[i]!.pitch);
  const nYaw = avg(neutralYaws);
  const nPitch = avg(neutralPitches);

  const out: PoseBlockStats[] = [];
  for (const [blockId, idxs] of byBlock) {
    const shared = idxs.filter((i) => sharedSet.has(i));
    const yaws = shared.map((i) => featsAll[i]!.yaw);
    const pitches = shared.map((i) => featsAll[i]!.pitch);
    // Fixation count = unique target ids in shared
    const fix = new Set(shared.map((i) => raw[i]!.targetId));
    const meanYaw = avg(yaws);
    const meanPitch = avg(pitches);
    out.push({
      blockId,
      role: blockRole(blockId),
      observationCount: idxs.length,
      sharedUvPoseCount: shared.length,
      fixationCount: fix.size,
      meanYaw,
      meanPitch,
      stdYaw: stdev(yaws),
      stdPitch: stdev(pitches),
      deltaYawVsNeutralTrain:
        meanYaw != null && nYaw != null ? meanYaw - nYaw : null,
      deltaPitchVsNeutralTrain:
        meanPitch != null && nPitch != null ? meanPitch - nPitch : null,
    });
  }
  return out;
}

function spanOf(values: number[]): {
  min: number | null;
  max: number | null;
  span: number | null;
} {
  if (!values.length) return { min: null, max: null, span: null };
  const min = Math.min(...values);
  const max = Math.max(...values);
  return { min, max, span: max - min };
}

function fixationYawPitchMeans(
  raw: RawHeadPoseObservation[],
  sharedIdx: number[],
  featsAll: Array<HeadPoseFeatures | null>,
  include: (o: RawHeadPoseObservation) => boolean,
): { count: number; yaws: number[]; pitches: number[] } {
  const byTarget = new Map<string, { yaws: number[]; pitches: number[] }>();
  for (const i of sharedIdx) {
    const o = raw[i]!;
    if (!include(o)) continue;
    const f = featsAll[i];
    if (!f) continue;
    const g = byTarget.get(o.targetId) ?? { yaws: [], pitches: [] };
    g.yaws.push(f.yaw);
    g.pitches.push(f.pitch);
    byTarget.set(o.targetId, g);
  }
  const yaws: number[] = [];
  const pitches: number[] = [];
  for (const g of byTarget.values()) {
    const y = avg(g.yaws);
    const p = avg(g.pitches);
    if (y != null) yaws.push(y);
    if (p != null) pitches.push(p);
  }
  return { count: byTarget.size, yaws, pitches };
}

/** Standardized unregularized design condition on the same rows used for fit. */
export function assessTrainDesignConditioning(
  feats: HeadPoseFeatures[],
): TrainDesignConditioning {
  const featureNames = ["u", "v", "yaw", "pitch"] as const;
  const sampleCount = feats.length;
  const empty: TrainDesignConditioning = {
    featureNames,
    sampleCount,
    singularValues: [],
    minSingularRatio: null,
    minSingularRatioThreshold: MIN_DESIGN_SINGULAR_RATIO,
    numericalRank: 0,
    expectedRank: 4,
    wellConditioned: false,
    note: "Need ≥6 eligible shared train rows for design conditioning.",
  };
  if (sampleCount < 6) return empty;
  const singularValues = standardizedDesignSingularValues(
    feats.map((f) => [f.u, f.v, f.yaw, f.pitch]),
  );
  const sigmaMax = singularValues[0] ?? 0;
  const sigmaMin = singularValues[singularValues.length - 1] ?? 0;
  const minSingularRatio =
    sigmaMax > 0 ? Math.max(0, sigmaMin) / sigmaMax : null;
  const numericalRank = singularValues.filter(
    (s) => s > MIN_DESIGN_SINGULAR_RATIO * Math.max(sigmaMax, 1e-12),
  ).length;
  const wellConditioned =
    minSingularRatio != null &&
    minSingularRatio >= MIN_DESIGN_SINGULAR_RATIO &&
    numericalRank >= 4;
  return {
    featureNames,
    sampleCount,
    singularValues,
    minSingularRatio,
    minSingularRatioThreshold: MIN_DESIGN_SINGULAR_RATIO,
    numericalRank,
    expectedRank: 4,
    wellConditioned,
    note: wellConditioned
      ? `Standardized design σ_min/σ_max=${minSingularRatio!.toExponential(2)} ≥ ${MIN_DESIGN_SINGULAR_RATIO}.`
      : `Ill-conditioned or rank-deficient standardized design (σ_min/σ_max=${minSingularRatio?.toExponential(2) ?? "—"}, rank=${numericalRank}/4).`,
  };
}

/**
 * Coverage + design conditioning on the identical eligible shared train rows
 * used by both primary estimators.
 */
function buildTrainPoseCoverage(options: {
  raw: RawHeadPoseObservation[];
  sharedIdx: number[];
  featsAll: Array<HeadPoseFeatures | null>;
  /** Same feats array passed to primary fit (pose-diverse membership). */
  trainFeats: HeadPoseFeatures[];
}): TrainPoseCoverage {
  const trainFix = fixationYawPitchMeans(
    options.raw,
    options.sharedIdx,
    options.featsAll,
    (o) =>
      isPrimaryTrainId(o.targetId) && isHeadPoseTrainBlockId(o.blockId),
  );
  const trainYaw = spanOf(trainFix.yaws);
  const trainPitch = spanOf(trainFix.pitches);
  const design = assessTrainDesignConditioning(options.trainFeats);

  const testFix = fixationYawPitchMeans(
    options.raw,
    options.sharedIdx,
    options.featsAll,
    (o) => isHeadTestEvalId(o.targetId),
  );
  const testYaw = spanOf(testFix.yaws);
  const testPitch = spanOf(testFix.pitches);
  const testPoseSufficient =
    testFix.count >= 4 &&
    testYaw.span != null &&
    testPitch.span != null &&
    testYaw.span >= MIN_TRAIN_POSE_SPAN_DEG &&
    testPitch.span >= MIN_TRAIN_POSE_SPAN_DEG;

  const notes = [
    "Head yaw/pitch are experimental proxies (MediaPipe), not optical gaze angles.",
    `Minimum interpretable pose span: ${MIN_TRAIN_POSE_SPAN_DEG}° on both yaw and pitch (train and independent test).`,
    `Design conditioning: column-standardized [u,v,yaw,pitch] requires σ_min/σ_max ≥ ${MIN_DESIGN_SINGULAR_RATIO}.`,
    "Train membership matches primary fit (explicit train block ids ∩ cal-*/train-*).",
  ];
  let sufficient = false;
  let unavailableReason: string | null = null;
  if (trainFix.count < 6 || options.trainFeats.length < 6) {
    unavailableReason = "Too few eligible shared train rows with valid UV+pose.";
  } else if (
    trainYaw.span == null ||
    trainPitch.span == null ||
    trainYaw.span < MIN_TRAIN_POSE_SPAN_DEG ||
    trainPitch.span < MIN_TRAIN_POSE_SPAN_DEG
  ) {
    unavailableReason = `Insufficient train pose variation (yawSpan=${trainYaw.span?.toFixed(1) ?? "—"}°, pitchSpan=${trainPitch.span?.toFixed(1) ?? "—"}°).`;
  } else if (!design.wellConditioned) {
    unavailableReason = `Train design nonidentifiable: ${design.note}`;
  } else {
    sufficient = true;
    notes.push("Train pose span and design conditioning meet interpretation gates.");
  }
  if (!testPoseSufficient) {
    notes.push(
      "Independent test pose span insufficient — negative compensation conclusions are unsupported.",
    );
  }
  if (!sufficient) {
    notes.push(
      "Compensation marked uninterpretable — do not treat a negative result as feasibility failure.",
    );
  }

  return {
    poseIsExperimentalProxy: true,
    trainSampleCount: options.trainFeats.length,
    trainFixationCount: trainFix.count,
    yawMin: trainYaw.min,
    yawMax: trainYaw.max,
    pitchMin: trainPitch.min,
    pitchMax: trainPitch.max,
    yawSpan: trainYaw.span,
    pitchSpan: trainPitch.span,
    minSpanDegrees: MIN_TRAIN_POSE_SPAN_DEG,
    design,
    testFixationCount: testFix.count,
    testYawSpan: testYaw.span,
    testPitchSpan: testPitch.span,
    testPoseSufficient,
    sufficient,
    unavailableReason,
    notes,
  };
}

function buildFixationPoseAchievements(
  raw: RawHeadPoseObservation[],
  sharedIdx: number[],
  featsAll: Array<HeadPoseFeatures | null>,
): FixationPoseAchievement[] {
  const byTarget = new Map<
    string,
    {
      blockId: string;
      headCue: string | null;
      revisitOf: string | null;
      yaws: number[];
      pitches: number[];
    }
  >();
  for (const i of sharedIdx) {
    const o = raw[i]!;
    const f = featsAll[i];
    if (!f) continue;
    const g = byTarget.get(o.targetId) ?? {
      blockId: o.blockId ?? "unknown",
      headCue: o.headCue,
      revisitOf: o.revisitOf,
      yaws: [],
      pitches: [],
    };
    g.yaws.push(f.yaw);
    g.pitches.push(f.pitch);
    byTarget.set(o.targetId, g);
  }

  const neutralMeans = new Map<string, { yaw: number; pitch: number }>();
  for (const [id, g] of byTarget) {
    if (g.blockId !== "neutral_train") continue;
    const yaw = avg(g.yaws);
    const pitch = avg(g.pitches);
    if (yaw != null && pitch != null) {
      neutralMeans.set(id, { yaw, pitch });
    }
  }

  const out: FixationPoseAchievement[] = [];
  for (const [targetId, g] of byTarget) {
    const meanYaw = avg(g.yaws);
    const meanPitch = avg(g.pitches);
    const matchedNeutralTargetId =
      g.blockId === "neutral_train"
        ? targetId
        : (g.revisitOf ?? null);
    const neut =
      matchedNeutralTargetId != null
        ? neutralMeans.get(matchedNeutralTargetId) ?? null
        : null;
    out.push({
      targetId,
      blockId: g.blockId,
      role: blockRole(g.blockId),
      headCue: g.headCue,
      observationCount: g.yaws.length,
      meanYaw,
      meanPitch,
      matchedNeutralTargetId,
      deltaYawVsMatchedNeutral:
        meanYaw != null && neut ? meanYaw - neut.yaw : null,
      deltaPitchVsMatchedNeutral:
        meanPitch != null && neut ? meanPitch - neut.pitch : null,
    });
  }
  return out.sort((a, b) => a.targetId.localeCompare(b.targetId));
}

/** Pose-diverse train rows used by both primary estimators (explicit membership). */
export function collectPoseDiverseTrainRows(options: {
  raw: RawHeadPoseObservation[];
  frozenCameraFrame: FrameSize | null;
}): {
  samples: CollectedSample[];
  uv: NonNullable<ReturnType<typeof extractMinimalIris>>[];
  feats: HeadPoseFeatures[];
  trainPoseCoverage: TrainPoseCoverage;
} {
  const frame = options.frozenCameraFrame;
  const featsAll = options.raw.map((o) => extractHeadFeats(o.face, frame));
  const uvAll = options.raw.map((o) =>
    extractMinimalIris(o.face, "eye_width_v", frame),
  );
  const sharedIdx: number[] = [];
  for (let i = 0; i < options.raw.length; i += 1) {
    if (uvAll[i] && featsAll[i]) sharedIdx.push(i);
  }
  const samples: CollectedSample[] = [];
  const uv: NonNullable<ReturnType<typeof extractMinimalIris>>[] = [];
  const feats: HeadPoseFeatures[] = [];
  for (const i of sharedIdx) {
    const o = options.raw[i]!;
    if (!isPrimaryTrainId(o.targetId) || !isHeadPoseTrainBlockId(o.blockId)) {
      continue;
    }
    samples.push(toCollected(o));
    uv.push(uvAll[i]!);
    feats.push(featsAll[i]!);
  }
  return {
    samples,
    uv,
    feats,
    trainPoseCoverage: buildTrainPoseCoverage({
      raw: options.raw,
      sharedIdx,
      featsAll,
      trainFeats: feats,
    }),
  };
}

/**
 * Fit the two primary estimators on identical pose-diverse train rows.
 * Exposed for leakage/recovery tests — coefficients never enter export.
 */
export function fitPrimaryHeadPoseModels(options: {
  raw: RawHeadPoseObservation[];
  frozenCameraFrame: FrameSize | null;
}): {
  uvModel: StandardizedAffineModel;
  headModel: HeadCompensatedAffineModel;
  trainPoseCoverage: TrainPoseCoverage;
  trainSampleCount: number;
} {
  const rows = collectPoseDiverseTrainRows(options);
  return {
    uvModel: fitStandardizedMinimalAffine({
      samples: rows.samples,
      uv: rows.uv,
    }),
    headModel: fitHeadCompensatedAffine({
      samples: rows.samples,
      feats: rows.feats,
    }),
    trainPoseCoverage: rows.trainPoseCoverage,
    trainSampleCount: rows.samples.length,
  };
}

/**
 * Task 03.9 analysis: pose-diverse train for both primary estimators;
 * independent test blocks; optional neutral-only diagnostic control.
 */
export function analyzeHeadPoseCompensation(options: {
  raw: RawHeadPoseObservation[];
  targets: CalibrationTarget[];
  frozenPlane: PlaneBounds;
  frozenCameraFrame: FrameSize | null;
  rejectTallies?: PointRejectTally[];
  experimentSeed: number;
  meanKeyWidthPx?: number | null;
  settleMs?: number;
  dataSource: HeadPoseBundle["dataSource"];
  nowMs?: number;
}): HeadPoseBundle {
  const frame = options.frozenCameraFrame;
  const plane = options.frozenPlane;
  const settleMs = options.settleMs ?? 600;
  const meanKeyWidthPx =
    options.meanKeyWidthPx != null &&
    Number.isFinite(options.meanKeyWidthPx) &&
    options.meanKeyWidthPx > 0
      ? options.meanKeyWidthPx
      : null;
  const valFilter = (id: string) => isValidationTargetId(id);
  const headTestFilter = (id: string) => isHeadTestEvalId(id);

  const featsAll = options.raw.map((o) => extractHeadFeats(o.face, frame));
  const uvAll = options.raw.map((o) =>
    extractMinimalIris(o.face, "eye_width_v", frame),
  );

  const sharedIdx: number[] = [];
  for (let i = 0; i < options.raw.length; i += 1) {
    if (uvAll[i] && featsAll[i]) sharedIdx.push(i);
  }
  const sharedN = sharedIdx.length;
  const rawShared = sharedIdx.map((i) => options.raw[i]!);
  const uvShared = sharedIdx.map((i) => uvAll[i]!);
  const featsShared = sharedIdx.map((i) => featsAll[i]!);
  const samplesShared = rawShared.map(toCollected);

  // Pose-diverse train subset (explicit membership).
  const poseTrainMask = rawShared.map(
    (o) =>
      isPrimaryTrainId(o.targetId) && isHeadPoseTrainBlockId(o.blockId),
  );
  const samplesPoseTrain = samplesShared.filter((_, i) => poseTrainMask[i]);
  const uvPoseTrain = uvShared.filter((_, i) => poseTrainMask[i]);
  const featsPoseTrain = featsShared.filter((_, i) => poseTrainMask[i]);

  // Neutral-only diagnostic subset.
  const neutralMask = rawShared.map((o) => o.blockId === "neutral_train");
  const samplesNeutral = samplesShared.filter((_, i) => neutralMask[i]);
  const uvNeutral = uvShared.filter((_, i) => neutralMask[i]);

  // Remap for fit APIs that zip samples/uv by index — build parallel arrays
  // from pose-diverse train only for primary estimators.
  const fitSamples = samplesPoseTrain;
  const fitUv = uvPoseTrain;
  const fitFeats = featsPoseTrain;

  const protocol = buildProtocolAudit({
    raw: options.raw.map(toAuditRaw),
    targets: options.targets,
    frozenPlane: plane,
    frozenKeyboardPlane: null,
    frozenCameraFrame: frame,
    rejectTallies: options.rejectTallies ?? [],
    settleMs,
  });

  const rejectionCoverage = [
    {
      extractor: "minimal_iris_eye_width_v" as const,
      acceptedCount: uvAll.filter(Boolean).length,
      rejectedCount: options.raw.length - uvAll.filter(Boolean).length,
      acceptRate: options.raw.length
        ? uvAll.filter(Boolean).length / options.raw.length
        : 0,
    },
  ];

  const poseBlockStats = buildPoseBlockStats(
    options.raw,
    sharedIdx,
    featsAll,
  );
  const trainPoseCoverage = buildTrainPoseCoverage({
    raw: options.raw,
    sharedIdx,
    featsAll,
    trainFeats: featsPoseTrain,
  });
  const fixationPoseAchievements = buildFixationPoseAchievements(
    options.raw,
    sharedIdx,
    featsAll,
  );

  const estimators: HeadPoseEstimatorRow[] = [];
  const empty = axisErrorsFromPredictions([]);
  let poseUvModel: StandardizedAffineModel | null = null;
  let headModel: HeadCompensatedAffineModel | null = null;
  let neutralOnlyModel: StandardizedAffineModel | null = null;

  const valN = samplesShared.filter((s) => valFilter(s.targetId)).length;
  const headTestN = samplesShared.filter((s) =>
    headTestFilter(s.targetId),
  ).length;

  const pushEstimator = (
    row: Omit<HeadPoseEstimatorRow, "heldOutMedianKeys" | "heldOutP90Keys"> & {
      heldOut: ReturnType<typeof axisErrorsFromPredictions>;
      headTestHeldOut: ReturnType<typeof axisErrorsFromPredictions>;
    },
  ) => {
    const keys = keysFrom(
      row.heldOut.medianPx,
      row.heldOut.p90Px,
      meanKeyWidthPx,
    );
    estimators.push({
      ...row,
      heldOutMedianKeys: keys.med,
      heldOutP90Keys: keys.p90,
    });
  };

  // Primary UV control on pose-diverse train.
  try {
    // fit APIs filter by isFitEligibleTargetId — ensure parallel arrays align
    // by reconstructing full shared length with nulls for non-train? Easier:
    // pass only train rows with eligible ids (train-* / cal-* already eligible).
    poseUvModel = fitStandardizedMinimalAffine({
      samples: fitSamples,
      uv: fitUv,
    });
    const held = evaluateStandardizedMinimalAffine({
      model: poseUvModel,
      samples: samplesShared,
      uv: uvShared,
      evalTargetFilter: valFilter,
      calibrationPlane: plane,
    });
    const headHeld = evaluateStandardizedMinimalAffine({
      model: poseUvModel,
      samples: samplesShared,
      uv: uvShared,
      evalTargetFilter: headTestFilter,
      calibrationPlane: plane,
    });
    pushEstimator({
      id: "std_affine_pose_train",
      label:
        "UV-only affine trained on pose-diverse train blocks (primary control)",
      available: trainPoseCoverage.sufficient,
      trainSet: "pose_diverse",
      heldOut: {
        medianAbsDxPx: held.heldOutMedianAbsDxPx,
        medianAbsDyPx: held.heldOutMedianAbsDyPx,
        signedBiasDxPx: held.signedBiasDxPx,
        signedBiasDyPx: held.signedBiasDyPx,
        medianPx: held.heldOutMedianPx,
        p90Px: held.heldOutP90Px,
        n: valN,
      },
      heldOutSignedBiasDyPx: held.signedBiasDyPx,
      headTestHeldOut: {
        medianAbsDxPx: headHeld.heldOutMedianAbsDxPx,
        medianAbsDyPx: headHeld.heldOutMedianAbsDyPx,
        signedBiasDxPx: headHeld.signedBiasDxPx,
        signedBiasDyPx: headHeld.signedBiasDyPx,
        medianPx: headHeld.heldOutMedianPx,
        p90Px: headHeld.heldOutP90Px,
        n: headTestN,
      },
      baselineCenter: baselineAxis(samplesShared, plane, valFilter),
      sharedObservationCount: sharedN,
      trainSampleCount: poseUvModel.trainSampleCount,
      note: trainPoseCoverage.sufficient
        ? held.note
        : `${held.note} Coverage: ${trainPoseCoverage.unavailableReason}`,
    });
    if (!trainPoseCoverage.sufficient) {
      // Keep model for diagnostics but mark unavailable for claims.
      estimators[estimators.length - 1]!.available = false;
    }
  } catch (err) {
    pushEstimator({
      id: "std_affine_pose_train",
      label:
        "UV-only affine trained on pose-diverse train blocks (primary control)",
      available: false,
      trainSet: "pose_diverse",
      heldOut: empty,
      heldOutSignedBiasDyPx: null,
      headTestHeldOut: empty,
      baselineCenter: empty,
      sharedObservationCount: sharedN,
      trainSampleCount: null,
      note: err instanceof Error ? err.message : String(err),
    });
    poseUvModel = null;
  }

  // Primary candidate: UV + yaw/pitch on same pose-diverse train.
  try {
    headModel = fitHeadCompensatedAffine({
      samples: fitSamples,
      feats: fitFeats,
    });
    const held = evaluateHeadCompensatedAffine({
      model: headModel,
      samples: samplesShared,
      feats: featsShared,
      evalTargetFilter: valFilter,
      calibrationPlane: plane,
    });
    const headHeld = evaluateHeadCompensatedAffine({
      model: headModel,
      samples: samplesShared,
      feats: featsShared,
      evalTargetFilter: headTestFilter,
      calibrationPlane: plane,
    });
    pushEstimator({
      id: "head_yaw_pitch_affine",
      label: "UV+yaw/pitch affine on same pose-diverse train (candidate)",
      available: trainPoseCoverage.sufficient,
      trainSet: "pose_diverse",
      heldOut: {
        medianAbsDxPx: held.heldOutMedianAbsDxPx,
        medianAbsDyPx: held.heldOutMedianAbsDyPx,
        signedBiasDxPx: held.signedBiasDxPx,
        signedBiasDyPx: held.signedBiasDyPx,
        medianPx: held.heldOutMedianPx,
        p90Px: held.heldOutP90Px,
        n: valN,
      },
      heldOutSignedBiasDyPx: held.signedBiasDyPx,
      headTestHeldOut: {
        medianAbsDxPx: headHeld.heldOutMedianAbsDxPx,
        medianAbsDyPx: headHeld.heldOutMedianAbsDyPx,
        signedBiasDxPx: headHeld.signedBiasDxPx,
        signedBiasDyPx: headHeld.signedBiasDyPx,
        medianPx: headHeld.heldOutMedianPx,
        p90Px: headHeld.heldOutP90Px,
        n: headTestN,
      },
      baselineCenter: baselineAxis(samplesShared, plane, valFilter),
      sharedObservationCount: sharedN,
      trainSampleCount: headModel.trainSampleCount,
      note: trainPoseCoverage.sufficient
        ? held.note
        : `${held.note} Coverage: ${trainPoseCoverage.unavailableReason}`,
    });
    if (!trainPoseCoverage.sufficient) {
      estimators[estimators.length - 1]!.available = false;
    }
  } catch (err) {
    pushEstimator({
      id: "head_yaw_pitch_affine",
      label: "UV+yaw/pitch affine on same pose-diverse train (candidate)",
      available: false,
      trainSet: "pose_diverse",
      heldOut: empty,
      heldOutSignedBiasDyPx: null,
      headTestHeldOut: empty,
      baselineCenter: empty,
      sharedObservationCount: sharedN,
      trainSampleCount: null,
      note: err instanceof Error ? err.message : String(err),
    });
    headModel = null;
  }

  // Optional diagnostic: UV affine on neutral_train only.
  try {
    neutralOnlyModel = fitStandardizedMinimalAffine({
      samples: samplesNeutral,
      uv: uvNeutral,
    });
    const held = evaluateStandardizedMinimalAffine({
      model: neutralOnlyModel,
      samples: samplesShared,
      uv: uvShared,
      evalTargetFilter: valFilter,
      calibrationPlane: plane,
    });
    const headHeld = evaluateStandardizedMinimalAffine({
      model: neutralOnlyModel,
      samples: samplesShared,
      uv: uvShared,
      evalTargetFilter: headTestFilter,
      calibrationPlane: plane,
    });
    pushEstimator({
      id: "std_affine_neutral_only",
      label:
        "Diagnostic: UV-only affine trained on neutral_train only (not primary)",
      available: true,
      trainSet: "neutral_only",
      heldOut: {
        medianAbsDxPx: held.heldOutMedianAbsDxPx,
        medianAbsDyPx: held.heldOutMedianAbsDyPx,
        signedBiasDxPx: held.signedBiasDxPx,
        signedBiasDyPx: held.signedBiasDyPx,
        medianPx: held.heldOutMedianPx,
        p90Px: held.heldOutP90Px,
        n: valN,
      },
      heldOutSignedBiasDyPx: held.signedBiasDyPx,
      headTestHeldOut: {
        medianAbsDxPx: headHeld.heldOutMedianAbsDxPx,
        medianAbsDyPx: headHeld.heldOutMedianAbsDyPx,
        signedBiasDxPx: headHeld.signedBiasDxPx,
        signedBiasDyPx: headHeld.signedBiasDyPx,
        medianPx: headHeld.heldOutMedianPx,
        p90Px: headHeld.heldOutP90Px,
        n: headTestN,
      },
      baselineCenter: baselineAxis(samplesShared, plane, valFilter),
      sharedObservationCount: sharedN,
      trainSampleCount: neutralOnlyModel.trainSampleCount,
      note: `${held.note} Separately labeled diagnostic — not the primary control.`,
    });
  } catch (err) {
    pushEstimator({
      id: "std_affine_neutral_only",
      label:
        "Diagnostic: UV-only affine trained on neutral_train only (not primary)",
      available: false,
      trainSet: "neutral_only",
      heldOut: empty,
      heldOutSignedBiasDyPx: null,
      headTestHeldOut: empty,
      baselineCenter: empty,
      sharedObservationCount: sharedN,
      trainSampleCount: null,
      note: err instanceof Error ? err.message : String(err),
    });
    neutralOnlyModel = null;
  }

  const sharedSet = new Set(sharedIdx);
  const predictors: Array<{
    id: HeadPoseEstimatorId;
    available: boolean;
    predict: ((i: number) => Point2 | null) | null;
  }> = [
    {
      id: "std_affine_pose_train",
      available: poseUvModel != null && trainPoseCoverage.sufficient,
      predict: poseUvModel
        ? (i) => {
            if (!sharedSet.has(i)) return null;
            const f = uvAll[i];
            return f ? predictStandardizedAffine(poseUvModel!, f) : null;
          }
        : null,
    },
    {
      id: "head_yaw_pitch_affine",
      available: headModel != null && trainPoseCoverage.sufficient,
      predict: headModel
        ? (i) => {
            if (!sharedSet.has(i)) return null;
            const f = featsAll[i];
            return f ? predictHeadCompensatedAffine(headModel!, f) : null;
          }
        : null,
    },
    {
      id: "std_affine_neutral_only",
      available: neutralOnlyModel != null,
      predict: neutralOnlyModel
        ? (i) => {
            if (!sharedSet.has(i)) return null;
            const f = uvAll[i];
            return f ? predictStandardizedAffine(neutralOnlyModel!, f) : null;
          }
        : null,
    },
  ];

  // Block accuracy
  const byBlock = new Map<string, number[]>();
  for (const i of sharedIdx) {
    const b = options.raw[i]!.blockId ?? "unknown";
    const list = byBlock.get(b) ?? [];
    list.push(i);
    byBlock.set(b, list);
  }
  const blockAccuracy: HeadBlockAccuracyRow[] = [];
  for (const pred of predictors) {
    for (const [blockId, idxs] of byBlock) {
      if (!pred.available || !pred.predict) {
        blockAccuracy.push({
          estimatorId: pred.id,
          available: false,
          blockId,
          observationCount: idxs.length,
          medianPx: null,
          p90Px: null,
          medianAbsDyPx: null,
          signedBiasDyPx: null,
          signedBiasDxPx: null,
        });
        continue;
      }
      const err = evalErrors(idxs, options.raw, plane, pred.predict);
      blockAccuracy.push({
        estimatorId: pred.id,
        available: true,
        blockId,
        observationCount: idxs.length,
        medianPx: err.medianPx,
        p90Px: err.p90Px,
        medianAbsDyPx: err.medianAbsDyPx,
        signedBiasDyPx: err.signedBiasDyPx,
        signedBiasDxPx: err.signedBiasDxPx,
      });
    }
  }

  // Matched-location neutral_train → independent head TEST shifts.
  const byTarget = new Map<string, number[]>();
  for (const i of sharedIdx) {
    const id = options.raw[i]!.targetId;
    const list = byTarget.get(id) ?? [];
    list.push(i);
    byTarget.set(id, list);
  }
  const matchedPoseShifts: MatchedPoseShiftRow[] = [];
  const testTargets = options.targets.filter(
    (t) => isHeadTestEvalId(t.id) && t.revisitOf,
  );
  for (const poseT of testTargets) {
    const neutralId = poseT.revisitOf!;
    const neutIdx = byTarget.get(neutralId) ?? [];
    const poseIdx = byTarget.get(poseT.id) ?? [];
    for (const pred of predictors) {
      if (!pred.available || !pred.predict) {
        matchedPoseShifts.push({
          estimatorId: pred.id,
          available: false,
          locationKey: `${poseT.x.toFixed(2)},${poseT.y.toFixed(2)}`,
          poseBlockId: poseT.blockId ?? "unknown",
          neutralTargetId: neutralId,
          poseTargetId: poseT.id,
          predDeltaPx: null,
          predDeltaMagPx: null,
          withinVisitDispersionNeutralPx: null,
          withinVisitDispersionPosePx: null,
          shiftExceedsWithinVisit: null,
        });
        continue;
      }
      const neutPreds = neutIdx
        .map((i) => pred.predict!(i))
        .filter((p): p is Point2 => p != null);
      const posePreds = poseIdx
        .map((i) => pred.predict!(i))
        .filter((p): p is Point2 => p != null);
      const m0 =
        neutPreds.length > 0
          ? {
              x: avg(neutPreds.map((p) => p.x))!,
              y: avg(neutPreds.map((p) => p.y))!,
            }
          : null;
      const m1 =
        posePreds.length > 0
          ? {
              x: avg(posePreds.map((p) => p.x))!,
              y: avg(posePreds.map((p) => p.y))!,
            }
          : null;
      const dispN = dispersionPx(neutPreds, plane);
      const dispP = dispersionPx(posePreds, plane);
      let predDeltaPx: { x: number; y: number } | null = null;
      let predDeltaMagPx: number | null = null;
      if (m0 && m1) {
        predDeltaPx = {
          x: (m1.x - m0.x) * plane.width,
          y: (m1.y - m0.y) * plane.height,
        };
        predDeltaMagPx = Math.hypot(predDeltaPx.x, predDeltaPx.y);
      }
      const withinMax =
        dispN != null && dispP != null
          ? Math.max(dispN, dispP)
          : (dispN ?? dispP);
      const shiftExceedsWithinVisit =
        predDeltaMagPx != null && withinMax != null
          ? predDeltaMagPx > withinMax + 5
          : null;
      matchedPoseShifts.push({
        estimatorId: pred.id,
        available: true,
        locationKey: `${poseT.x.toFixed(2)},${poseT.y.toFixed(2)}`,
        poseBlockId: poseT.blockId ?? "unknown",
        neutralTargetId: neutralId,
        poseTargetId: poseT.id,
        predDeltaPx,
        predDeltaMagPx,
        withinVisitDispersionNeutralPx: dispN,
        withinVisitDispersionPosePx: dispP,
        shiftExceedsWithinVisit,
      });
    }
  }

  const matchedPoseShiftSummaries: MatchedPoseShiftSummary[] = predictors.map(
    (pred) => {
      const mine = matchedPoseShifts.filter((r) => r.estimatorId === pred.id);
      if (!pred.available) {
        return {
          estimatorId: pred.id,
          available: false,
          pairCount: 0,
          medianPredDeltaMagPx: null,
          p90PredDeltaMagPx: null,
          fractionShiftExceedsWithinVisit: null,
        };
      }
      const mags = mine
        .map((r) => r.predDeltaMagPx)
        .filter((v): v is number => v != null);
      const exceed = mine.filter((r) => r.shiftExceedsWithinVisit === true)
        .length;
      const known = mine.filter((r) => r.shiftExceedsWithinVisit != null)
        .length;
      return {
        estimatorId: pred.id,
        available: true,
        pairCount: mags.length,
        medianPredDeltaMagPx: median(mags),
        p90PredDeltaMagPx: percentile(mags, 90),
        fractionShiftExceedsWithinVisit: known ? exceed / known : null,
      };
    },
  );

  // Late neutral repeatability after stress.
  const lateRepeats = options.targets.filter(
    (t) => t.blockId === "test_neutral_late" && t.revisitOf,
  );
  const repeatability: HeadRepeatabilityRow[] = [];
  for (const rep of lateRepeats) {
    const trainId = rep.revisitOf!;
    const earlyIdx = byTarget.get(trainId) ?? [];
    const lateIdx = byTarget.get(rep.id) ?? [];
    let gapMs: number | null = null;
    if (earlyIdx.length && lateIdx.length) {
      gapMs =
        Math.min(...lateIdx.map((i) => options.raw[i]!.acceptedAtMs)) -
        Math.max(...earlyIdx.map((i) => options.raw[i]!.acceptedAtMs));
    }
    for (const pred of predictors) {
      if (!pred.available || !pred.predict) {
        repeatability.push({
          estimatorId: pred.id,
          available: false,
          locationKey: `${rep.x.toFixed(2)},${rep.y.toFixed(2)}`,
          trainTargetId: trainId,
          repeatTargetId: rep.id,
          gapMs,
          predDeltaPx: null,
          predDeltaMagPx: null,
          withinVisitDispersionTrainPx: null,
          withinVisitDispersionRepeatPx: null,
          lateAbsErrorPx: null,
        });
        continue;
      }
      const earlyPreds = earlyIdx
        .map((i) => pred.predict!(i))
        .filter((p): p is Point2 => p != null);
      const latePreds = lateIdx
        .map((i) => pred.predict!(i))
        .filter((p): p is Point2 => p != null);
      const m0 =
        earlyPreds.length > 0
          ? {
              x: avg(earlyPreds.map((p) => p.x))!,
              y: avg(earlyPreds.map((p) => p.y))!,
            }
          : null;
      const m1 =
        latePreds.length > 0
          ? {
              x: avg(latePreds.map((p) => p.x))!,
              y: avg(latePreds.map((p) => p.y))!,
            }
          : null;
      let predDeltaPx: { x: number; y: number } | null = null;
      let predDeltaMagPx: number | null = null;
      if (m0 && m1) {
        predDeltaPx = {
          x: (m1.x - m0.x) * plane.width,
          y: (m1.y - m0.y) * plane.height,
        };
        predDeltaMagPx = Math.hypot(predDeltaPx.x, predDeltaPx.y);
      }
      const lateErrs = latePreds.map((p) =>
        Math.hypot((p.x - rep.x) * plane.width, (p.y - rep.y) * plane.height),
      );
      repeatability.push({
        estimatorId: pred.id,
        available: true,
        locationKey: `${rep.x.toFixed(2)},${rep.y.toFixed(2)}`,
        trainTargetId: trainId,
        repeatTargetId: rep.id,
        gapMs,
        predDeltaPx,
        predDeltaMagPx,
        withinVisitDispersionTrainPx: dispersionPx(earlyPreds, plane),
        withinVisitDispersionRepeatPx: dispersionPx(latePreds, plane),
        lateAbsErrorPx: avg(lateErrs),
      });
    }
  }

  const repeatabilitySummaries: HeadRepeatabilitySummary[] = predictors.map(
    (pred) => {
      const mine = repeatability.filter((r) => r.estimatorId === pred.id);
      if (!pred.available) {
        return {
          estimatorId: pred.id,
          available: false,
          validLocationCount: 0,
          medianPredDeltaMagPx: null,
          p90PredDeltaMagPx: null,
          medianLateAbsErrorPx: null,
        };
      }
      const mags = mine
        .map((r) => r.predDeltaMagPx)
        .filter((v): v is number => v != null);
      const late = mine
        .map((r) => r.lateAbsErrorPx)
        .filter((v): v is number => v != null);
      return {
        estimatorId: pred.id,
        available: true,
        validLocationCount: mags.length,
        medianPredDeltaMagPx: median(mags),
        p90PredDeltaMagPx: percentile(mags, 90),
        medianLateAbsErrorPx: median(late),
      };
    },
  );

  // Fixation-level sensitivity: head TEST and late-neutral both use fixation means.
  const headPoseSensitivity: HeadPoseSensitivity[] = predictors.map((pred) => {
    if (!pred.available || !pred.predict) {
      return {
        estimatorId: pred.id,
        available: false,
        errorAggregation: "fixation_mean",
        signedDyVsPitchCorr: null,
        signedDyVsPitchFixationCount: 0,
        signedDxVsYawCorr: null,
        signedDxVsYawFixationCount: 0,
        headTestMedianPx: null,
        lateNeutralMedianPx: null,
        headMinusLateNeutralMedianPx: null,
        notes: ["Estimator unavailable or train pose coverage insufficient."],
      };
    }
    const headFixMap = new Map<
      string,
      { dys: number[]; dxs: number[]; pitches: number[]; yaws: number[]; errs: number[] }
    >();
    const lateFixMap = new Map<string, number[]>();
    for (const i of sharedIdx) {
      const o = options.raw[i]!;
      const p = pred.predict!(i);
      if (!p) continue;
      const err = Math.hypot(
        (p.x - o.target.x) * plane.width,
        (p.y - o.target.y) * plane.height,
      );
      if (isHeadTestEvalId(o.targetId)) {
        const f = featsAll[i];
        if (!f) continue;
        const dx = (p.x - o.target.x) * plane.width;
        const dy = (p.y - o.target.y) * plane.height;
        const g = headFixMap.get(o.targetId) ?? {
          dys: [],
          dxs: [],
          pitches: [],
          yaws: [],
          errs: [],
        };
        g.dys.push(dy);
        g.dxs.push(dx);
        g.pitches.push(f.pitch);
        g.yaws.push(f.yaw);
        g.errs.push(err);
        headFixMap.set(o.targetId, g);
      } else if (o.blockId === "test_neutral_late") {
        const list = lateFixMap.get(o.targetId) ?? [];
        list.push(err);
        lateFixMap.set(o.targetId, list);
      }
    }
    const fixDy: number[] = [];
    const fixPitch: number[] = [];
    const fixDx: number[] = [];
    const fixYaw: number[] = [];
    const headErrs: number[] = [];
    for (const g of headFixMap.values()) {
      fixDy.push(avg(g.dys)!);
      fixPitch.push(avg(g.pitches)!);
      fixDx.push(avg(g.dxs)!);
      fixYaw.push(avg(g.yaws)!);
      headErrs.push(avg(g.errs)!);
    }
    const lateFixErrs: number[] = [];
    for (const errs of lateFixMap.values()) {
      const m = avg(errs);
      if (m != null) lateFixErrs.push(m);
    }
    const headMed = median(headErrs);
    const lateMed = median(lateFixErrs);
    return {
      estimatorId: pred.id,
      available: true,
      errorAggregation: "fixation_mean",
      signedDyVsPitchCorr: pearson(fixDy, fixPitch),
      signedDyVsPitchFixationCount: Math.min(fixDy.length, fixPitch.length),
      signedDxVsYawCorr: pearson(fixDx, fixYaw),
      signedDxVsYawFixationCount: Math.min(fixDx.length, fixYaw.length),
      headTestMedianPx: headMed,
      lateNeutralMedianPx: lateMed,
      headMinusLateNeutralMedianPx:
        headMed != null && lateMed != null ? headMed - lateMed : null,
      notes: [
        "headTestMedianPx and lateNeutralMedianPx are both medians of per-fixation mean absolute errors (not mixed with frame-level).",
        "Correlations use fixation-level means on independent head TEST blocks.",
        "Head pose is an experimental proxy — correlations are exploratory.",
      ],
    };
  });

  const defectHypothesisNotes: string[] = [];
  if (!trainPoseCoverage.sufficient) {
    defectHypothesisNotes.push(
      `Train pose coverage insufficient: ${trainPoseCoverage.unavailableReason}`,
    );
  }
  if (!trainPoseCoverage.testPoseSufficient) {
    defectHypothesisNotes.push(
      "Independent test pose variation insufficient — negative compensation conclusions unsupported.",
    );
  }
  const primaryUv = estimators.find((e) => e.id === "std_affine_pose_train");
  const primaryHead = estimators.find((e) => e.id === "head_yaw_pitch_affine");
  const canClaim =
    trainPoseCoverage.sufficient && trainPoseCoverage.testPoseSufficient;
  if (
    canClaim &&
    primaryUv?.available &&
    primaryHead?.available &&
    primaryUv.headTestHeldOut.medianPx != null &&
    primaryHead.headTestHeldOut.medianPx != null &&
    primaryHead.headTestHeldOut.medianPx + 10 <
      primaryUv.headTestHeldOut.medianPx
  ) {
    defectHypothesisNotes.push(
      "Head yaw/pitch affine improves independent head-test median vs pose-trained UV control.",
    );
  } else if (
    canClaim &&
    primaryUv?.available &&
    primaryHead?.available &&
    primaryUv.headTestHeldOut.medianPx != null &&
    primaryHead.headTestHeldOut.medianPx != null &&
    primaryHead.headTestHeldOut.medianPx >=
      primaryUv.headTestHeldOut.medianPx + 10
  ) {
    defectHypothesisNotes.push(
      "Head yaw/pitch affine does not improve independent head-test median vs pose-trained UV control (achieved train+test pose coverage sufficient).",
    );
  }
  if (
    canClaim &&
    primaryUv?.heldOutSignedBiasDyPx != null &&
    primaryHead?.heldOutSignedBiasDyPx != null &&
    Math.abs(primaryHead.heldOutSignedBiasDyPx) + 5 <
      Math.abs(primaryUv.heldOutSignedBiasDyPx)
  ) {
    defectHypothesisNotes.push(
      "Head compensation reduces |vertical signed bias| on val-*.",
    );
  }

  const notes = [
    "Task 03.9 head-pose compensation — no λ sweep, no adaptive val correction.",
    "Primary comparison: UV-only vs UV+yaw/pitch, both trained on identical pose-diverse train blocks.",
    "std_affine_neutral_only is a separately labeled diagnostic (neutral train only).",
    "Independent test-* blocks and val-* never enter fit or feature normalization.",
    "Head cues are operator prompts; achieved pose is verified from measured yaw/pitch.",
    meanKeyWidthPx != null
      ? `Mean key width: ${meanKeyWidthPx.toFixed(1)} px.`
      : "Mean key width unavailable.",
    frame
      ? `Camera frozen at ${frame.widthPx}×${frame.heightPx}px.`
      : "Camera frame unknown — freeze not enforced.",
  ];

  return {
    schema_version: 1,
    created_at_ms: options.nowMs ?? Date.now(),
    dataSource: options.dataSource,
    experimentSeed: options.experimentSeed,
    collectionGate: "extractor_independent",
    visitOrder: visitOrderMap(options.targets),
    frozenPlane: { ...plane },
    frozenCameraFrame: frame ? { ...frame } : null,
    cameraFreezeEnforced: frame != null,
    meanKeyWidthPx,
    settleMs,
    protocol,
    rejectionCoverage,
    poseBlockStats,
    trainPoseCoverage,
    fixationPoseAchievements,
    estimators,
    blockAccuracy,
    matchedPoseShifts,
    matchedPoseShiftSummaries,
    repeatability,
    repeatabilitySummaries,
    headPoseSensitivity,
    defectHypothesisNotes,
    notes,
  };
}

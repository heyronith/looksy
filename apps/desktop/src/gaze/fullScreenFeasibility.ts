import { isValidationTargetId, visitOrderMap } from "./auditTargets";
import {
  evaluateStandardizedMinimalAffine,
  fitStandardizedMinimalAffine,
  predictStandardizedAffine,
} from "./independentAxisLinear";
import {
  evaluateHeadCompensatedAffine,
  fitHeadCompensatedAffine,
  predictHeadCompensatedAffine,
} from "./headPoseAffine";
import { isFitEligibleTargetId } from "./fitCalibration";
import type { FrameSize } from "./frameGeometry";
import {
  analyzeHeadPoseCompensation,
  extractHeadFeats,
  type RawHeadPoseObservation,
} from "./headPoseCompensation";
import {
  isHeadPoseTrainBlockId,
  isHeadTrainTargetId,
} from "./headPoseTargets";
import {
  isJitterBlockId,
  isHeadTestTargetId,
} from "./fullScreenFeasibilityTargets";
import {
  extractMinimalIris,
  type MinimalIrisFeatures,
} from "./minimalIrisAffine";
import { POSE_CONVENTION_VERSION } from "../tracking/headPoseGeometry";
import { axisErrorsFromPredictions } from "./signalStats";
import type {
  ErrorUnitsRow,
  FixationErrorRow,
  FullScreenFeasibilityBundle,
  FullscreenEstimatorId,
  FullscreenEstimatorRow,
  JitterDriftRow,
  PhysicalDisplayConfig,
  FrozenDisplayGeometry,
} from "./fullScreenFeasibilityTypes";
import { FULLSCREEN_FEASIBILITY_KIND } from "./fullScreenFeasibilityTypes";
import type {
  CalibrationTarget,
  CollectedSample,
  PlaneBounds,
  Point2,
} from "./types";

export type { RawHeadPoseObservation };

/** Convert CSS-pixel error → visual angle (degrees) using operator geometry. */
export function pxToVisualDegrees(
  errorPx: number,
  options: {
    planeWidthPx: number;
    displayWidthMm: number;
    viewingDistanceMm: number;
  },
): number | null {
  if (
    !(options.planeWidthPx > 0) ||
    !(options.displayWidthMm > 0) ||
    !(options.viewingDistanceMm > 0) ||
    !Number.isFinite(errorPx)
  ) {
    return null;
  }
  const mmPerPx = options.displayWidthMm / options.planeWidthPx;
  const errorMm = Math.abs(errorPx) * mmPerPx;
  return (Math.atan(errorMm / options.viewingDistanceMm) * 180) / Math.PI;
}

function unitsFrom(
  summary: ReturnType<typeof axisErrorsFromPredictions>,
  plane: PlaneBounds,
  physical: PhysicalDisplayConfig,
  meanKeyWidthPx: number | null,
): ErrorUnitsRow {
  const toDeg = (px: number | null) =>
    px == null
      ? null
      : pxToVisualDegrees(px, {
          planeWidthPx: plane.width,
          displayWidthMm: physical.widthMm,
          viewingDistanceMm: physical.viewingDistanceMm,
        });
  const toKeys = (px: number | null) =>
    px != null && meanKeyWidthPx != null && meanKeyWidthPx > 0
      ? px / meanKeyWidthPx
      : null;
  return {
    medianPx: summary.medianPx,
    p90Px: summary.p90Px,
    medianDeg: toDeg(summary.medianPx),
    p90Deg: toDeg(summary.p90Px),
    medianKeys: toKeys(summary.medianPx),
    p90Keys: toKeys(summary.p90Px),
    n: summary.n,
  };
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

function isPrimaryTrainId(id: string): boolean {
  return isHeadTrainTargetId(id) && isFitEligibleTargetId(id);
}

function isHeadTestEvalId(id: string): boolean {
  return (
    isHeadTestTargetId(id) &&
    !id.startsWith("test-neutral") &&
    !isValidationTargetId(id)
  );
}

function irisUvSeries(
  raw: RawHeadPoseObservation[],
  frame: FrameSize | null,
): Array<{ u: number; v: number; t: number } | null> {
  return raw.map((o) => {
    const uv = extractMinimalIris(o.face, "eye_width_v", frame);
    if (!uv) return null;
    return { u: uv.u, v: uv.v, t: o.featureTimestampMs };
  });
}

function rms(xs: number[]): number | null {
  if (!xs.length) return null;
  return Math.sqrt(xs.reduce((s, x) => s + x * x, 0) / xs.length);
}

function buildJitterRows(
  raw: RawHeadPoseObservation[],
  frame: FrameSize | null,
  plane: PlaneBounds,
  predictUv: ((uv: MinimalIrisFeatures) => Point2 | null) | null,
): JitterDriftRow[] {
  const byTarget = new Map<string, number[]>();
  for (let i = 0; i < raw.length; i += 1) {
    const o = raw[i]!;
    if (!isJitterBlockId(o.blockId)) continue;
    const list = byTarget.get(o.targetId) ?? [];
    list.push(i);
    byTarget.set(o.targetId, list);
  }
  const uvAll = irisUvSeries(raw, frame);
  const rows: JitterDriftRow[] = [];
  for (const [targetId, idxs] of byTarget) {
    const o0 = raw[idxs[0]!]!;
    const samples = idxs
      .map((i) => uvAll[i])
      .filter((s): s is { u: number; v: number; t: number } => s != null);
    if (samples.length < 2) {
      rows.push({
        targetId,
        locationKey: `${o0.target.x.toFixed(2)},${o0.target.y.toFixed(2)}`,
        durationMs:
          Math.max(...idxs.map((i) => raw[i]!.acceptedAtMs)) -
          Math.min(...idxs.map((i) => raw[i]!.acceptedAtMs)),
        sampleCount: samples.length,
        irisUvRms: null,
        irisUvPeakToPeak: null,
        irisUvDrift: null,
        predRmsPx: null,
        predDriftPx: null,
      });
      continue;
    }
    const mu = samples.reduce((s, p) => s + p.u, 0) / samples.length;
    const mv = samples.reduce((s, p) => s + p.v, 0) / samples.length;
    const du = samples.map((p) => p.u - mu);
    const dv = samples.map((p) => p.v - mv);
    const mags = samples.map((p) => Math.hypot(p.u - mu, p.v - mv));
    const first = samples[0]!;
    const last = samples[samples.length - 1]!;
    let predRmsPx: number | null = null;
    let predDriftPx: number | null = null;
    if (predictUv) {
      const preds = samples
        .map((s) =>
          predictUv({ u: s.u, v: s.v, note: "jitter_uv" }),
        )
        .filter((p): p is Point2 => p != null);
      if (preds.length >= 2) {
        const mx = preds.reduce((s, p) => s + p.x, 0) / preds.length;
        const my = preds.reduce((s, p) => s + p.y, 0) / preds.length;
        const errPx = preds.map((p) =>
          Math.hypot((p.x - mx) * plane.width, (p.y - my) * plane.height),
        );
        predRmsPx = rms(errPx);
        const a = preds[0]!;
        const b = preds[preds.length - 1]!;
        predDriftPx = Math.hypot(
          (b.x - a.x) * plane.width,
          (b.y - a.y) * plane.height,
        );
      }
    }
    rows.push({
      targetId,
      locationKey: `${o0.target.x.toFixed(2)},${o0.target.y.toFixed(2)}`,
      durationMs: last.t - first.t,
      sampleCount: samples.length,
      irisUvRms: rms(mags),
      irisUvPeakToPeak:
        Math.hypot(Math.max(...du) - Math.min(...du), Math.max(...dv) - Math.min(...dv)),
      irisUvDrift: Math.hypot(last.u - first.u, last.v - first.v),
      predRmsPx,
      predDriftPx,
    });
  }
  return rows;
}

/**
 * Task 03.11 analysis: fullscreen geometry metadata + UV vs head-affine on
 * identical pose-diverse train; jitter/drift; angular + key-normalized errors.
 */
export function analyzeFullScreenFeasibility(options: {
  raw: RawHeadPoseObservation[];
  targets: CalibrationTarget[];
  frozenDisplay: FrozenDisplayGeometry;
  physicalDisplay: PhysicalDisplayConfig;
  rejectTallies?: Parameters<
    typeof analyzeHeadPoseCompensation
  >[0]["rejectTallies"];
  experimentSeed: number;
  meanKeyWidthPx?: number | null;
  settleMs?: number;
  poseVerifyRejectCount?: number;
  dataSource: FullScreenFeasibilityBundle["dataSource"];
  nowMs?: number;
}): FullScreenFeasibilityBundle {
  const plane = options.frozenDisplay.plane;
  const frame = options.frozenDisplay.camera;
  const settleMs = options.settleMs ?? 600;
  const meanKeyWidthPx =
    options.meanKeyWidthPx != null &&
    Number.isFinite(options.meanKeyWidthPx) &&
    options.meanKeyWidthPx > 0
      ? options.meanKeyWidthPx
      : null;

  // Reuse 03.9 analyzer for protocol + train pose coverage on non-jitter rows
  // that share the same observation schema, then layer fullscreen metrics.
  const headBundle = analyzeHeadPoseCompensation({
    raw: options.raw.filter((o) => !isJitterBlockId(o.blockId)),
    targets: options.targets.filter((t) => !isJitterBlockId(t.blockId)),
    frozenPlane: plane,
    frozenCameraFrame: frame,
    rejectTallies: options.rejectTallies ?? [],
    experimentSeed: options.experimentSeed,
    meanKeyWidthPx,
    settleMs,
    dataSource: options.dataSource,
    nowMs: options.nowMs,
  });

  const featsAll = options.raw.map((o) => extractHeadFeats(o.face, frame));
  const uvAll = options.raw.map((o) =>
    extractMinimalIris(o.face, "eye_width_v", frame),
  );
  const sharedIdx: number[] = [];
  for (let i = 0; i < options.raw.length; i += 1) {
    if (uvAll[i] && featsAll[i] && !isJitterBlockId(options.raw[i]!.blockId)) {
      sharedIdx.push(i);
    }
  }
  const rawShared = sharedIdx.map((i) => options.raw[i]!);
  const uvShared = sharedIdx.map((i) => uvAll[i]!);
  const featsShared = sharedIdx.map((i) => featsAll[i]!);
  const samplesShared = rawShared.map(toCollected);

  const poseTrainMask = rawShared.map(
    (o) =>
      isPrimaryTrainId(o.targetId) && isHeadPoseTrainBlockId(o.blockId),
  );
  const fitSamples = samplesShared.filter((_, i) => poseTrainMask[i]);
  const fitUv = uvShared.filter((_, i) => poseTrainMask[i]);
  const fitFeats = featsShared.filter((_, i) => poseTrainMask[i]);

  const valFilter = (id: string) => isValidationTargetId(id);
  const headTestFilter = (id: string) => isHeadTestEvalId(id);
  const empty = axisErrorsFromPredictions([]);
  const estimators: FullscreenEstimatorRow[] = [];
  let predictUv: ((uv: MinimalIrisFeatures) => Point2 | null) | null = null;
  let uvModel: ReturnType<typeof fitStandardizedMinimalAffine> | null = null;
  let headModel: ReturnType<typeof fitHeadCompensatedAffine> | null = null;

  const push = (
    id: FullscreenEstimatorId,
    label: string,
    available: boolean,
    held: ReturnType<typeof axisErrorsFromPredictions>,
    headHeld: ReturnType<typeof axisErrorsFromPredictions>,
    trainSampleCount: number | null,
    note: string,
  ) => {
    estimators.push({
      id,
      label,
      available,
      trainSet: "pose_diverse",
      heldOut: held,
      headTestHeldOut: headHeld,
      heldOutUnits: unitsFrom(
        held,
        plane,
        options.physicalDisplay,
        meanKeyWidthPx,
      ),
      headTestUnits: unitsFrom(
        headHeld,
        plane,
        options.physicalDisplay,
        meanKeyWidthPx,
      ),
      trainSampleCount,
      sharedObservationCount: sharedIdx.length,
      note,
    });
  };

  try {
    uvModel = fitStandardizedMinimalAffine({
      samples: fitSamples,
      uv: fitUv,
    });
    const held = evaluateStandardizedMinimalAffine({
      model: uvModel,
      samples: samplesShared,
      uv: uvShared,
      evalTargetFilter: valFilter,
      calibrationPlane: plane,
    });
    const headHeld = evaluateStandardizedMinimalAffine({
      model: uvModel,
      samples: samplesShared,
      uv: uvShared,
      evalTargetFilter: headTestFilter,
      calibrationPlane: plane,
    });
    const heldSum = {
      medianAbsDxPx: held.heldOutMedianAbsDxPx,
      medianAbsDyPx: held.heldOutMedianAbsDyPx,
      signedBiasDxPx: held.signedBiasDxPx,
      signedBiasDyPx: held.signedBiasDyPx,
      medianPx: held.heldOutMedianPx,
      p90Px: held.heldOutP90Px,
      n: samplesShared.filter((s) => valFilter(s.targetId)).length,
    };
    const headSum = {
      medianAbsDxPx: headHeld.heldOutMedianAbsDxPx,
      medianAbsDyPx: headHeld.heldOutMedianAbsDyPx,
      signedBiasDxPx: headHeld.signedBiasDxPx,
      signedBiasDyPx: headHeld.signedBiasDyPx,
      medianPx: headHeld.heldOutMedianPx,
      p90Px: headHeld.heldOutP90Px,
      n: samplesShared.filter((s) => headTestFilter(s.targetId)).length,
    };
    const ok = headBundle.trainPoseCoverage.sufficient;
    push(
      "std_affine_pose_train",
      "UV-only affine on pose-diverse train (primary control)",
      ok,
      heldSum,
      headSum,
      uvModel.trainSampleCount,
      ok ? held.note : `${held.note} ${headBundle.trainPoseCoverage.unavailableReason}`,
    );
    predictUv = (uv) => predictStandardizedAffine(uvModel!, uv);
  } catch (err) {
    push(
      "std_affine_pose_train",
      "UV-only affine on pose-diverse train (primary control)",
      false,
      empty,
      empty,
      null,
      err instanceof Error ? err.message : String(err),
    );
  }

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
    const heldSum = {
      medianAbsDxPx: held.heldOutMedianAbsDxPx,
      medianAbsDyPx: held.heldOutMedianAbsDyPx,
      signedBiasDxPx: held.signedBiasDxPx,
      signedBiasDyPx: held.signedBiasDyPx,
      medianPx: held.heldOutMedianPx,
      p90Px: held.heldOutP90Px,
      n: samplesShared.filter((s) => valFilter(s.targetId)).length,
    };
    const headSum = {
      medianAbsDxPx: headHeld.heldOutMedianAbsDxPx,
      medianAbsDyPx: headHeld.heldOutMedianAbsDyPx,
      signedBiasDxPx: headHeld.signedBiasDxPx,
      signedBiasDyPx: headHeld.signedBiasDyPx,
      medianPx: headHeld.heldOutMedianPx,
      p90Px: headHeld.heldOutP90Px,
      n: samplesShared.filter((s) => headTestFilter(s.targetId)).length,
    };
    const ok = headBundle.trainPoseCoverage.sufficient;
    push(
      "head_yaw_pitch_affine",
      "UV+yaw/pitch affine on same pose-diverse train (candidate)",
      ok,
      heldSum,
      headSum,
      headModel.trainSampleCount,
      ok ? held.note : `${held.note} ${headBundle.trainPoseCoverage.unavailableReason}`,
    );
  } catch (err) {
    push(
      "head_yaw_pitch_affine",
      "UV+yaw/pitch affine on same pose-diverse train (candidate)",
      false,
      empty,
      empty,
      null,
      err instanceof Error ? err.message : String(err),
    );
  }

  const jitterDrift = buildJitterRows(
    options.raw,
    frame,
    plane,
    predictUv,
  );

  const fixationErrors: FixationErrorRow[] = [];
  const predictors: Array<{
    id: FullscreenEstimatorId;
    available: boolean;
    predict: ((i: number) => Point2 | null) | null;
  }> = [
    {
      id: "std_affine_pose_train",
      available: uvModel != null && headBundle.trainPoseCoverage.sufficient,
      predict: uvModel
        ? (i) => {
            const f = uvAll[i];
            return f ? predictStandardizedAffine(uvModel!, f) : null;
          }
        : null,
    },
    {
      id: "head_yaw_pitch_affine",
      available: headModel != null && headBundle.trainPoseCoverage.sufficient,
      predict: headModel
        ? (i) => {
            const f = featsAll[i];
            return f ? predictHeadCompensatedAffine(headModel!, f) : null;
          }
        : null,
    },
  ];

  for (const pred of predictors) {
    const byTarget = new Map<string, number[]>();
    for (const i of sharedIdx) {
      const o = options.raw[i]!;
      if (!valFilter(o.targetId) && !isHeadTestEvalId(o.targetId)) continue;
      const list = byTarget.get(o.targetId) ?? [];
      list.push(i);
      byTarget.set(o.targetId, list);
    }
    for (const [targetId, idxs] of byTarget) {
      if (!pred.available || !pred.predict) {
        fixationErrors.push({
          estimatorId: pred.id,
          targetId,
          blockId: options.raw[idxs[0]!]!.blockId ?? "unknown",
          meanAbsErrorPx: null,
          meanAbsErrorDeg: null,
          meanAbsErrorKeys: null,
          sampleCount: idxs.length,
        });
        continue;
      }
      const errs: number[] = [];
      for (const i of idxs) {
        const p = pred.predict(i);
        if (!p) continue;
        const t = options.raw[i]!.target;
        errs.push(
          Math.hypot((p.x - t.x) * plane.width, (p.y - t.y) * plane.height),
        );
      }
      const meanPx =
        errs.length > 0
          ? errs.reduce((a, b) => a + b, 0) / errs.length
          : null;
      fixationErrors.push({
        estimatorId: pred.id,
        targetId,
        blockId: options.raw[idxs[0]!]!.blockId ?? "unknown",
        meanAbsErrorPx: meanPx,
        meanAbsErrorDeg:
          meanPx == null
            ? null
            : pxToVisualDegrees(meanPx, {
                planeWidthPx: plane.width,
                displayWidthMm: options.physicalDisplay.widthMm,
                viewingDistanceMm: options.physicalDisplay.viewingDistanceMm,
              }),
        meanAbsErrorKeys:
          meanPx != null && meanKeyWidthPx != null && meanKeyWidthPx > 0
            ? meanPx / meanKeyWidthPx
            : null,
        sampleCount: idxs.length,
      });
    }
  }

  const lateRep = headBundle.repeatabilitySummaries.find(
    (s) => s.estimatorId === "std_affine_pose_train",
  );
  const repeatabilityMedianPx = lateRep?.medianPredDeltaMagPx ?? null;
  const repeatabilityMedianDeg =
    repeatabilityMedianPx == null
      ? null
      : pxToVisualDegrees(repeatabilityMedianPx, {
          planeWidthPx: plane.width,
          displayWidthMm: options.physicalDisplay.widthMm,
          viewingDistanceMm: options.physicalDisplay.viewingDistanceMm,
        });

  const notes = [
    "Task 03.11 fullscreen gaze feasibility — no polynomial λ sweep, no adaptive val correction.",
    `Pose convention: ${POSE_CONVENTION_VERSION}.`,
    "UV-only vs UV+yaw/pitch trained on identical pose-diverse train observations.",
    "Jitter/drift from dedicated 10s fixations; test/val never enter fit/norm.",
    "Angular degrees use operator-entered display mm + viewing distance.",
    ...headBundle.notes.filter((n) => n.includes("camera") || n.includes("key")),
  ];

  return {
    schema_version: 1,
    kind: FULLSCREEN_FEASIBILITY_KIND,
    created_at_ms: options.nowMs ?? Date.now(),
    dataSource: options.dataSource,
    experimentSeed: options.experimentSeed,
    poseConventionVersion: POSE_CONVENTION_VERSION,
    collectionGate: "extractor_independent",
    visitOrder: visitOrderMap(options.targets),
    frozenDisplay: {
      window: { ...options.frozenDisplay.window },
      plane: { ...plane },
      camera: { ...frame },
      devicePixelRatio: options.frozenDisplay.devicePixelRatio,
    },
    physicalDisplay: { ...options.physicalDisplay },
    meanKeyWidthPx,
    settleMs,
    protocol: headBundle.protocol,
    rejectionCoverage: headBundle.rejectionCoverage,
    trainPoseCoverage: headBundle.trainPoseCoverage,
    poseVerifyRejectCount: options.poseVerifyRejectCount ?? 0,
    estimators,
    jitterDrift,
    fixationErrors,
    repeatabilityMedianPx,
    repeatabilityMedianDeg,
    defectHypothesisNotes: [
      ...headBundle.defectHypothesisNotes,
      ...(options.poseVerifyRejectCount
        ? [
            `Pose-verify rejected ${options.poseVerifyRejectCount} frames that failed achieved-orientation gates.`,
          ]
        : []),
    ],
    notes,
  };
}

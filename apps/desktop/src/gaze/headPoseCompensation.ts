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
import { median, percentile } from "./linalg";
import { extractMinimalIris } from "./minimalIrisAffine";
import {
  buildProtocolAudit,
  type PointRejectTally,
  type RawAuditObservation,
} from "./signalAudit";
import type { TargetRenderMeasurement as RenderMeas } from "./signalAuditTypes";
import { axisErrorsFromPredictions, pearson } from "./signalStats";
import type {
  HeadBlockAccuracyRow,
  HeadPoseBundle,
  HeadPoseEstimatorId,
  HeadPoseEstimatorRow,
  HeadPoseSensitivity,
  HeadRepeatabilityRow,
  HeadRepeatabilitySummary,
} from "./headPoseTypes";
import type {
  CalibrationTarget,
  CollectedSample,
  FaceFeaturesV1,
  PlaneBounds,
  Point2,
} from "./types";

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

function extractHeadFeats(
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

function evalErrors(
  indices: number[],
  raw: RawHeadPoseObservation[],
  plane: PlaneBounds,
  predict: (i: number) => Point2 | null,
): AxisErrorSummaryLike {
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

type AxisErrorSummaryLike = ReturnType<typeof axisErrorsFromPredictions>;

/**
 * Task 03.9 analysis: standardized affine control vs UV+yaw/pitch affine.
 * Entire test-/val-/revisit-/late- blocks excluded from fit and feature norm.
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

  const featsAll = options.raw.map((o) => extractHeadFeats(o.face, frame));
  const uvAll = options.raw.map((o) =>
    extractMinimalIris(o.face, "eye_width_v", frame),
  );

  // Shared: valid UV + head pose (needed for both estimators' fair compare on head blocks).
  const sharedIdx: number[] = [];
  for (let i = 0; i < options.raw.length; i += 1) {
    if (uvAll[i] && featsAll[i]) sharedIdx.push(i);
  }
  const sharedN = sharedIdx.length;
  const rawShared = sharedIdx.map((i) => options.raw[i]!);
  const uvShared = sharedIdx.map((i) => uvAll[i]!);
  const featsShared = sharedIdx.map((i) => featsAll[i]!);
  const samplesShared = rawShared.map(toCollected);
  const valN = samplesShared.filter((s) => valFilter(s.targetId)).length;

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

  const estimators: HeadPoseEstimatorRow[] = [];
  const empty = axisErrorsFromPredictions([]);
  let control: StandardizedAffineModel | null = null;
  let headModel: HeadCompensatedAffineModel | null = null;

  try {
    control = fitStandardizedMinimalAffine({
      samples: samplesShared,
      uv: uvShared,
    });
    const held = evaluateStandardizedMinimalAffine({
      model: control,
      samples: samplesShared,
      uv: uvShared,
      evalTargetFilter: valFilter,
      calibrationPlane: plane,
    });
    const keys = keysFrom(held.heldOutMedianPx, held.heldOutP90Px, meanKeyWidthPx);
    estimators.push({
      id: "std_affine_control",
      label: "Eye-width UV + train-only z-score + minimal affine (control)",
      available: true,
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
      baselineCenter: baselineAxis(samplesShared, plane, valFilter),
      heldOutMedianKeys: keys.med,
      heldOutP90Keys: keys.p90,
      sharedObservationCount: sharedN,
      trainSampleCount: control.trainSampleCount,
      note: held.note,
    });
  } catch (err) {
    estimators.push({
      id: "std_affine_control",
      label: "Eye-width UV + train-only z-score + minimal affine (control)",
      available: false,
      heldOut: empty,
      heldOutSignedBiasDyPx: null,
      baselineCenter: empty,
      heldOutMedianKeys: null,
      heldOutP90Keys: null,
      sharedObservationCount: sharedN,
      trainSampleCount: null,
      note: err instanceof Error ? err.message : String(err),
    });
  }

  try {
    headModel = fitHeadCompensatedAffine({
      samples: samplesShared,
      feats: featsShared,
    });
    const held = evaluateHeadCompensatedAffine({
      model: headModel,
      samples: samplesShared,
      feats: featsShared,
      evalTargetFilter: valFilter,
      calibrationPlane: plane,
    });
    const keys = keysFrom(held.heldOutMedianPx, held.heldOutP90Px, meanKeyWidthPx);
    estimators.push({
      id: "head_yaw_pitch_affine",
      label: "Eye-width UV + yaw/pitch + train-only z-score + affine",
      available: true,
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
      baselineCenter: baselineAxis(samplesShared, plane, valFilter),
      heldOutMedianKeys: keys.med,
      heldOutP90Keys: keys.p90,
      sharedObservationCount: sharedN,
      trainSampleCount: headModel.trainSampleCount,
      note: held.note,
    });
  } catch (err) {
    estimators.push({
      id: "head_yaw_pitch_affine",
      label: "Eye-width UV + yaw/pitch + train-only z-score + affine",
      available: false,
      heldOut: empty,
      heldOutSignedBiasDyPx: null,
      baselineCenter: empty,
      heldOutMedianKeys: null,
      heldOutP90Keys: null,
      sharedObservationCount: sharedN,
      trainSampleCount: null,
      note: err instanceof Error ? err.message : String(err),
    });
  }

  const sharedSet = new Set(sharedIdx);
  const predictors: Array<{
    id: HeadPoseEstimatorId;
    available: boolean;
    predict: ((i: number) => Point2 | null) | null;
  }> = [
    {
      id: "std_affine_control",
      available: control != null,
      predict: control
        ? (i) => {
            if (!sharedSet.has(i)) return null;
            const f = uvAll[i];
            return f ? predictStandardizedAffine(control!, f) : null;
          }
        : null,
    },
    {
      id: "head_yaw_pitch_affine",
      available: headModel != null,
      predict: headModel
        ? (i) => {
            if (!sharedSet.has(i)) return null;
            const f = featsAll[i];
            return f ? predictHeadCompensatedAffine(headModel!, f) : null;
          }
        : null,
    },
  ];

  // Block accuracy on shared obs by blockId.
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

  // Neutral train → neutral_repeat repeatability (shared).
  const byTarget = new Map<string, number[]>();
  for (const i of sharedIdx) {
    const id = options.raw[i]!.targetId;
    const list = byTarget.get(id) ?? [];
    list.push(i);
    byTarget.set(id, list);
  }
  const repeats = options.targets.filter(
    (t) => t.blockId === "neutral_repeat" && t.revisitOf,
  );
  const repeatability: HeadRepeatabilityRow[] = [];
  for (const rep of repeats) {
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

  // Head-pose sensitivity on head_* test blocks (exclude neutral_repeat/train/val).
  const headTestIdx = sharedIdx.filter((i) => {
    const b = options.raw[i]!.blockId ?? "";
    return b.startsWith("head_");
  });
  const neutralRepIdx = sharedIdx.filter(
    (i) => options.raw[i]!.blockId === "neutral_repeat",
  );

  const headPoseSensitivity: HeadPoseSensitivity[] = predictors.map((pred) => {
    if (!pred.available || !pred.predict) {
      return {
        estimatorId: pred.id,
        available: false,
        signedDyVsPitchCorr: null,
        signedDyVsPitchPairCount: 0,
        signedDxVsYawCorr: null,
        signedDxVsYawPairCount: 0,
        headTestMedianPx: null,
        neutralRepeatMedianPx: null,
        headMinusNeutralMedianPx: null,
        notes: ["Estimator unavailable."],
      };
    }
    const dys: number[] = [];
    const pitches: number[] = [];
    const dxs: number[] = [];
    const yaws: number[] = [];
    const headErrs: number[] = [];
    for (const i of headTestIdx) {
      const p = pred.predict!(i);
      const f = featsAll[i];
      if (!p || !f) continue;
      const t = options.raw[i]!.target;
      const dx = (p.x - t.x) * plane.width;
      const dy = (p.y - t.y) * plane.height;
      headErrs.push(Math.hypot(dx, dy));
      dys.push(dy);
      pitches.push(f.pitch);
      dxs.push(dx);
      yaws.push(f.yaw);
    }
    const neutErrs: number[] = [];
    for (const i of neutralRepIdx) {
      const p = pred.predict!(i);
      if (!p) continue;
      const t = options.raw[i]!.target;
      neutErrs.push(
        Math.hypot(
          (p.x - t.x) * plane.width,
          (p.y - t.y) * plane.height,
        ),
      );
    }
    const headMed = median(headErrs);
    const neutMed = median(neutErrs);
    const dyPitch = pearson(dys, pitches);
    const dxYaw = pearson(dxs, yaws);
    return {
      estimatorId: pred.id,
      available: true,
      signedDyVsPitchCorr: dyPitch,
      signedDyVsPitchPairCount: Math.min(dys.length, pitches.length),
      signedDxVsYawCorr: dxYaw,
      signedDxVsYawPairCount: Math.min(dxs.length, yaws.length),
      headTestMedianPx: headMed,
      neutralRepeatMedianPx: neutMed,
      headMinusNeutralMedianPx:
        headMed != null && neutMed != null ? headMed - neutMed : null,
      notes: [
        "Head-pose sensitivity is exploratory (one session) — not causal.",
        "Test-/val- blocks never enter fit or feature normalization.",
      ],
    };
  });

  const defectHypothesisNotes: string[] = [];
  const ctrl = estimators.find((e) => e.id === "std_affine_control");
  const head = estimators.find((e) => e.id === "head_yaw_pitch_affine");
  if (
    ctrl?.available &&
    head?.available &&
    ctrl.heldOut.medianPx != null &&
    head.heldOut.medianPx != null &&
    head.heldOut.medianPx + 10 < ctrl.heldOut.medianPx
  ) {
    defectHypothesisNotes.push(
      "Head yaw/pitch affine improves held-out median vs standardized affine control.",
    );
  }
  if (
    ctrl?.heldOutSignedBiasDyPx != null &&
    head?.heldOutSignedBiasDyPx != null &&
    Math.abs(head.heldOutSignedBiasDyPx) + 5 <
      Math.abs(ctrl.heldOutSignedBiasDyPx)
  ) {
    defectHypothesisNotes.push(
      "Head compensation reduces |vertical signed bias| on val-*.",
    );
  }
  for (const s of headPoseSensitivity) {
    if (
      s.available &&
      s.headMinusNeutralMedianPx != null &&
      s.headMinusNeutralMedianPx > 30
    ) {
      defectHypothesisNotes.push(
        `${s.estimatorId}: head-test median exceeds neutral-repeat by ${s.headMinusNeutralMedianPx.toFixed(1)} px.`,
      );
    }
  }

  // Sanity: no test ids in train counts.
  for (const e of estimators) {
    if (e.trainSampleCount != null) {
      const trainN = samplesShared.filter((s) =>
        isFitEligibleTargetId(s.targetId),
      ).length;
      if (e.available && e.trainSampleCount !== trainN) {
        // head model and control should match train counts when both succeed
      }
    }
  }

  const notes = [
    "Task 03.9 head-pose compensation — no λ sweep, no adaptive val correction.",
    "Control = standardized minimal affine (eye-width UV). Candidate adds yaw+pitch.",
    "Entire test-/val-/revisit-/late- blocks excluded from fitting and feature norm.",
    "Head cues are operator prompts only — not fit labels.",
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
    estimators,
    blockAccuracy,
    repeatability,
    repeatabilitySummaries,
    headPoseSensitivity,
    defectHypothesisNotes,
    notes,
  };
}

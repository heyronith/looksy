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
import { toPixelCoords } from "./frameGeometry";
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
  JITTER_FIXATION_MS,
} from "./fullScreenFeasibilityTargets";
import { extractMinimalIris } from "./minimalIrisAffine";
import { MESH } from "./types";
import { POSE_CONVENTION_VERSION } from "../tracking/headPoseGeometry";
import { median } from "./linalg";
import { axisErrorsFromPredictions } from "./signalStats";
import { buildProtocolAudit } from "./signalAudit";
import {
  angularErrorDegrees,
  axisVisualAngleDegrees,
  buildAngularGeometryContext,
  keyWidthPxFromPhysical,
  pxToVisualDegrees,
  type AngularGeometryContext,
  type PhysicalDisplayConfig,
  type FrozenDisplayGeometry,
} from "./physicalDisplayGeometry";
import type {
  ErrorUnitsRow,
  FixationErrorRow,
  FullScreenFeasibilityBundle,
  FullscreenEstimatorId,
  FullscreenEstimatorRow,
  JitterDriftRow,
  SignalGainRow,
} from "./fullScreenFeasibilityTypes";
import { FULLSCREEN_FEASIBILITY_KIND } from "./fullScreenFeasibilityTypes";
import type {
  CalibrationTarget,
  CollectedSample,
  FaceFeaturesV1,
  PlaneBounds,
  Point2,
} from "./types";

export type { RawHeadPoseObservation };
export { pxToVisualDegrees };

function unitsFromPxSummary(
  summary: ReturnType<typeof axisErrorsFromPredictions>,
  degMedian: number | null,
  degP90: number | null,
  meanKeyWidthPx: number | null,
  angularQuality: AngularGeometryContext["quality"],
): ErrorUnitsRow {
  const toKeys = (px: number | null) =>
    px != null && meanKeyWidthPx != null && meanKeyWidthPx > 0
      ? px / meanKeyWidthPx
      : null;
  return {
    medianPx: summary.medianPx,
    p90Px: summary.p90Px,
    medianDeg: degMedian,
    p90Deg: degP90,
    medianKeys: toKeys(summary.medianPx),
    p90Keys: toKeys(summary.p90Px),
    n: summary.n,
    angularQuality,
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

function irisCenterPx(
  face: FaceFeaturesV1,
  side: "left" | "right",
  frame: FrameSize | null,
): Point2 | null {
  const idx = side === "left" ? MESH.LEFT_IRIS_CENTER : MESH.RIGHT_IRIS_CENTER;
  const p = face.face_landmarks[idx];
  if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return null;
  if (frame && frame.widthPx > 0 && frame.heightPx > 0) {
    return toPixelCoords(p, frame);
  }
  return { x: p.x, y: p.y };
}

function rms(xs: number[]): number | null {
  if (!xs.length) return null;
  return Math.sqrt(xs.reduce((s, x) => s + x * x, 0) / xs.length);
}

function windowMedian(xs: number[]): number | null {
  if (!xs.length) return null;
  return median(xs);
}

function computeEvalDegrees(
  samples: CollectedSample[],
  preds: Array<Point2 | null>,
  plane: PlaneBounds,
  ctx: AngularGeometryContext,
  filter: (id: string) => boolean,
): { medianDeg: number | null; p90Deg: number | null } {
  const degs: number[] = [];
  for (let i = 0; i < samples.length; i += 1) {
    if (!filter(samples[i]!.targetId)) continue;
    const p = preds[i];
    if (!p) continue;
    const d = angularErrorDegrees({
      targetNorm: samples[i]!.target,
      predNorm: p,
      plane,
      ctx,
    });
    if (d != null) degs.push(d);
  }
  if (!degs.length) return { medianDeg: null, p90Deg: null };
  const sorted = [...degs].sort((a, b) => a - b);
  const mid = sorted[Math.floor(sorted.length / 2)]!;
  const p90 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.9))]!;
  return { medianDeg: mid, p90Deg: p90 };
}

type PredictFn = (i: number) => Point2 | null;

function buildJitterRows(options: {
  raw: RawHeadPoseObservation[];
  frame: FrameSize | null;
  plane: PlaneBounds;
  ctx: AngularGeometryContext;
  predictors: Array<{ id: FullscreenEstimatorId; predict: PredictFn | null }>;
}): JitterDriftRow[] {
  const { raw, frame, plane, ctx, predictors } = options;
  const byTarget = new Map<string, number[]>();
  for (let i = 0; i < raw.length; i += 1) {
    const o = raw[i]!;
    if (!isJitterBlockId(o.blockId)) continue;
    const list = byTarget.get(o.targetId) ?? [];
    list.push(i);
    byTarget.set(o.targetId, list);
  }
  const rows: JitterDriftRow[] = [];
  for (const [targetId, idxs] of byTarget) {
    const o0 = raw[idxs[0]!]!;
    const sorted = [...idxs].sort(
      (a, b) => raw[a]!.featureTimestampMs - raw[b]!.featureTimestampMs,
    );
    const uvSamples: Array<{ u: number; v: number; t: number; i: number }> = [];
    const leftPx: Point2[] = [];
    const rightPx: Point2[] = [];
    const yaws: number[] = [];
    const pitches: number[] = [];
    const openness: number[] = [];
    for (const i of sorted) {
      const o = raw[i]!;
      const uv = extractMinimalIris(o.face, "eye_width_v", frame);
      if (uv) uvSamples.push({ u: uv.u, v: uv.v, t: o.featureTimestampMs, i });
      const lp = irisCenterPx(o.face, "left", frame);
      const rp = irisCenterPx(o.face, "right", frame);
      if (lp) leftPx.push(lp);
      if (rp) rightPx.push(rp);
      if (o.face.head_pose) {
        yaws.push(o.face.head_pose.yaw);
        pitches.push(o.face.head_pose.pitch);
      }
      const op =
        ((o.face.left_eye_openness ?? 0) + (o.face.right_eye_openness ?? 0)) / 2;
      if (Number.isFinite(op)) openness.push(op);
    }
    const firstT = uvSamples[0]?.t ?? raw[sorted[0]!]!.featureTimestampMs;
    const lastT =
      uvSamples[uvSamples.length - 1]?.t ??
      raw[sorted[sorted.length - 1]!]!.featureTimestampMs;
    const durationMs = lastT - firstT;
    const spanCovers10s = durationMs >= JITTER_FIXATION_MS;

    const emptyPred: Partial<Record<FullscreenEstimatorId, number | null>> = {};
    if (uvSamples.length < 2) {
      rows.push({
        targetId,
        locationKey: `${o0.target.x.toFixed(2)},${o0.target.y.toFixed(2)}`,
        durationMs,
        spanCovers10s,
        sampleCount: uvSamples.length,
        leftIrisRmsPx: null,
        rightIrisRmsPx: null,
        irisURms: null,
        irisVRms: null,
        irisUvRms: null,
        irisUvPeakToPeak: null,
        irisUvEarlyLateDrift: null,
        irisUvDrift: null,
        meanYaw: windowMedian(yaws),
        meanPitch: windowMedian(pitches),
        meanOpenness: windowMedian(openness),
        predRmsPxByEstimator: emptyPred,
        predDriftPxByEstimator: emptyPred,
        predRmsDegByEstimator: emptyPred,
      });
      continue;
    }

    const mu = uvSamples.reduce((s, p) => s + p.u, 0) / uvSamples.length;
    const mv = uvSamples.reduce((s, p) => s + p.v, 0) / uvSamples.length;
    const du = uvSamples.map((p) => p.u - mu);
    const dv = uvSamples.map((p) => p.v - mv);
    const mags = uvSamples.map((p) => Math.hypot(p.u - mu, p.v - mv));
    const first = uvSamples[0]!;
    const last = uvSamples[uvSamples.length - 1]!;
    const earlyN = Math.max(1, Math.floor(uvSamples.length * 0.2));
    const early = uvSamples.slice(0, earlyN);
    const late = uvSamples.slice(uvSamples.length - earlyN);
    const earlyU = windowMedian(early.map((p) => p.u));
    const earlyV = windowMedian(early.map((p) => p.v));
    const lateU = windowMedian(late.map((p) => p.u));
    const lateV = windowMedian(late.map((p) => p.v));
    const earlyLateDrift =
      earlyU != null && earlyV != null && lateU != null && lateV != null
        ? Math.hypot(lateU - earlyU, lateV - earlyV)
        : null;

    const leftRms = (() => {
      if (leftPx.length < 2) return null;
      const mx = leftPx.reduce((s, p) => s + p.x, 0) / leftPx.length;
      const my = leftPx.reduce((s, p) => s + p.y, 0) / leftPx.length;
      return rms(leftPx.map((p) => Math.hypot(p.x - mx, p.y - my)));
    })();
    const rightRms = (() => {
      if (rightPx.length < 2) return null;
      const mx = rightPx.reduce((s, p) => s + p.x, 0) / rightPx.length;
      const my = rightPx.reduce((s, p) => s + p.y, 0) / rightPx.length;
      return rms(rightPx.map((p) => Math.hypot(p.x - mx, p.y - my)));
    })();

    const predRmsPxByEstimator: Partial<
      Record<FullscreenEstimatorId, number | null>
    > = {};
    const predDriftPxByEstimator: Partial<
      Record<FullscreenEstimatorId, number | null>
    > = {};
    const predRmsDegByEstimator: Partial<
      Record<FullscreenEstimatorId, number | null>
    > = {};
    for (const pred of predictors) {
      if (!pred.predict) {
        predRmsPxByEstimator[pred.id] = null;
        predDriftPxByEstimator[pred.id] = null;
        predRmsDegByEstimator[pred.id] = null;
        continue;
      }
      const preds = uvSamples
        .map((s) => pred.predict!(s.i))
        .filter((p): p is Point2 => p != null);
      if (preds.length < 2) {
        predRmsPxByEstimator[pred.id] = null;
        predDriftPxByEstimator[pred.id] = null;
        predRmsDegByEstimator[pred.id] = null;
        continue;
      }
      const mx = preds.reduce((s, p) => s + p.x, 0) / preds.length;
      const my = preds.reduce((s, p) => s + p.y, 0) / preds.length;
      const errPx = preds.map((p) =>
        Math.hypot((p.x - mx) * plane.width, (p.y - my) * plane.height),
      );
      predRmsPxByEstimator[pred.id] = rms(errPx);
      const eN = Math.max(1, Math.floor(preds.length * 0.2));
      const pEarly = preds.slice(0, eN);
      const pLate = preds.slice(preds.length - eN);
      const ex = windowMedian(pEarly.map((p) => p.x));
      const ey = windowMedian(pEarly.map((p) => p.y));
      const lx = windowMedian(pLate.map((p) => p.x));
      const ly = windowMedian(pLate.map((p) => p.y));
      predDriftPxByEstimator[pred.id] =
        ex != null && ey != null && lx != null && ly != null
          ? Math.hypot((lx - ex) * plane.width, (ly - ey) * plane.height)
          : null;
      const degs = preds
        .map((p) =>
          angularErrorDegrees({
            targetNorm: { x: mx, y: my },
            predNorm: p,
            plane,
            ctx,
          }),
        )
        .filter((d): d is number => d != null);
      predRmsDegByEstimator[pred.id] = rms(degs);
    }

    rows.push({
      targetId,
      locationKey: `${o0.target.x.toFixed(2)},${o0.target.y.toFixed(2)}`,
      durationMs,
      spanCovers10s,
      sampleCount: uvSamples.length,
      leftIrisRmsPx: leftRms,
      rightIrisRmsPx: rightRms,
      irisURms: rms(du),
      irisVRms: rms(dv),
      irisUvRms: rms(mags),
      irisUvPeakToPeak: Math.hypot(
        Math.max(...du) - Math.min(...du),
        Math.max(...dv) - Math.min(...dv),
      ),
      irisUvEarlyLateDrift: earlyLateDrift,
      irisUvDrift: Math.hypot(last.u - first.u, last.v - first.v),
      meanYaw: windowMedian(yaws),
      meanPitch: windowMedian(pitches),
      meanOpenness: windowMedian(openness),
      predRmsPxByEstimator,
      predDriftPxByEstimator,
      predRmsDegByEstimator,
    });
  }
  return rows;
}

function buildSignalGain(options: {
  raw: RawHeadPoseObservation[];
  frame: FrameSize | null;
  plane: PlaneBounds;
  ctx: AngularGeometryContext;
}): SignalGainRow[] {
  const { raw, frame, plane, ctx } = options;
  const neutrals = raw.filter((o) => o.blockId === "neutral_train");
  const byLoc = new Map<string, Array<{ u: number; v: number; x: number; y: number }>>();
  for (const o of neutrals) {
    const uv = extractMinimalIris(o.face, "eye_width_v", frame);
    if (!uv) continue;
    const key = `${o.target.x.toFixed(3)},${o.target.y.toFixed(3)}`;
    const list = byLoc.get(key) ?? [];
    list.push({ u: uv.u, v: uv.v, x: o.target.x, y: o.target.y });
    byLoc.set(key, list);
  }
  const locs = [...byLoc.entries()].map(([k, samples]) => {
    const x = samples[0]!.x;
    const y = samples[0]!.y;
    return {
      key: k,
      x,
      y,
      u: samples.reduce((s, p) => s + p.u, 0) / samples.length,
      v: samples.reduce((s, p) => s + p.v, 0) / samples.length,
    };
  });

  const pairGain = (
    axis: "horizontal" | "vertical",
    pick: (a: (typeof locs)[0], b: (typeof locs)[0]) => boolean,
    signal: (a: (typeof locs)[0], b: (typeof locs)[0]) => number,
  ): SignalGainRow => {
    const deltas: number[] = [];
    const angles: number[] = [];
    for (let i = 0; i < locs.length; i += 1) {
      for (let j = i + 1; j < locs.length; j += 1) {
        const a = locs[i]!;
        const b = locs[j]!;
        if (!pick(a, b)) continue;
        const ang = axisVisualAngleDegrees({
          fromNorm: { x: a.x, y: a.y },
          toNorm: { x: b.x, y: b.y },
          axis: axis === "horizontal" ? "x" : "y",
          plane,
          ctx,
        });
        if (ang == null || !(ang > 1e-6)) continue;
        deltas.push(Math.abs(signal(a, b)));
        angles.push(ang);
      }
    }
    if (!deltas.length) {
      return {
        axis,
        targetAngleDeg: null,
        medianSignalDelta: null,
        gainPerDeg: null,
        pairCount: 0,
        note: "Insufficient neutral location pairs for axis gain.",
      };
    }
    const medDelta = median(deltas);
    const medAngle = median(angles);
    return {
      axis,
      targetAngleDeg: medAngle,
      medianSignalDelta: medDelta,
      gainPerDeg:
        medDelta != null && medAngle != null && medAngle > 0
          ? medDelta / medAngle
          : null,
      pairCount: deltas.length,
      note:
        "Gain = median |ΔUV| / median target visual angle on neutral pairs. Jitter angular equiv. is gain-scaled and not a verified sensor noise floor (fixation/head motion not independently locked).",
    };
  };

  return [
    pairGain(
      "horizontal",
      (a, b) => Math.abs(a.y - b.y) < 0.05 && Math.abs(a.x - b.x) > 0.15,
      (a, b) => a.u - b.u,
    ),
    pairGain(
      "vertical",
      (a, b) => Math.abs(a.x - b.x) < 0.05 && Math.abs(a.y - b.y) > 0.15,
      (a, b) => a.v - b.v,
    ),
  ];
}

/**
 * Task 03.11 analysis: fullscreen geometry metadata + UV vs head-affine on
 * identical pose-diverse train; jitter/drift; ray-based angular + key errors.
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
  poseVerifyAcceptedCount?: number;
  dataSource: FullScreenFeasibilityBundle["dataSource"];
  nowMs?: number;
}): FullScreenFeasibilityBundle {
  const plane = options.frozenDisplay.plane;
  const frame = options.frozenDisplay.camera;
  const settleMs = options.settleMs ?? 600;
  const angularGeometry = buildAngularGeometryContext({
    physical: options.physicalDisplay,
    frozen: options.frozenDisplay,
  });
  const keyFromPhysical = keyWidthPxFromPhysical(
    options.physicalDisplay,
    angularGeometry,
  );
  const meanKeyWidthPx =
    keyFromPhysical != null
      ? keyFromPhysical
      : options.meanKeyWidthPx != null &&
          Number.isFinite(options.meanKeyWidthPx) &&
          options.meanKeyWidthPx > 0
        ? options.meanKeyWidthPx
        : null;

  // Full protocol including jitter — then head-pose analysis on non-jitter.
  const protocol = buildProtocolAudit({
    raw: options.raw.map((o) => ({
      targetId: o.targetId,
      target: { ...o.target },
      revisitOf: o.revisitOf,
      displayedAtMs: o.displayedAtMs,
      settleEndsAtMs: o.settleEndsAtMs,
      acceptedAtMs: o.acceptedAtMs,
      featureTimestampMs: o.featureTimestampMs,
      render: o.render,
      face: o.face,
    })),
    targets: options.targets,
    frozenPlane: plane,
    frozenKeyboardPlane: null,
    frozenCameraFrame: frame,
    rejectTallies: options.rejectTallies ?? [],
    settleMs,
  });

  const jitterTargets = options.targets.filter((t) =>
    isJitterBlockId(t.blockId),
  );
  const jitterAccepted = options.raw.filter((o) => isJitterBlockId(o.blockId));
  const jitterRejectCount = (options.rejectTallies ?? [])
    .filter((t) => jitterTargets.some((j) => j.id === t.targetId))
    .reduce((s, t) => s + t.rejectCount, 0);
  const jitterProtocol = {
    targetCount: jitterTargets.length,
    acceptedObservationCount: jitterAccepted.length,
    rejectCount: jitterRejectCount,
    note: `Jitter kept out of fits; protocol visitOrder covers all ${options.targets.length} targets including ${jitterTargets.length} jitter sites.`,
  };

  const nonJitterRaw = options.raw.filter((o) => !isJitterBlockId(o.blockId));
  const nonJitterTargets = options.targets.filter(
    (t) => !isJitterBlockId(t.blockId),
  );
  const headBundle = analyzeHeadPoseCompensation({
    raw: nonJitterRaw,
    targets: nonJitterTargets,
    frozenPlane: plane,
    frozenCameraFrame: frame,
    rejectTallies: (options.rejectTallies ?? []).filter(
      (t) => !jitterTargets.some((j) => j.id === t.targetId),
    ),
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
  let uvModel: ReturnType<typeof fitStandardizedMinimalAffine> | null = null;
  let headModel: ReturnType<typeof fitHeadCompensatedAffine> | null = null;

  const baselineCenter =
    headBundle.estimators.find((e) => e.id === "std_affine_pose_train")
      ?.baselineCenter ?? empty;

  const push = (
    id: FullscreenEstimatorId,
    label: string,
    available: boolean,
    held: ReturnType<typeof axisErrorsFromPredictions>,
    headHeld: ReturnType<typeof axisErrorsFromPredictions>,
    heldDeg: { medianDeg: number | null; p90Deg: number | null },
    headDeg: { medianDeg: number | null; p90Deg: number | null },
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
      baselineCenter,
      heldOutUnits: unitsFromPxSummary(
        held,
        heldDeg.medianDeg,
        heldDeg.p90Deg,
        meanKeyWidthPx,
        angularGeometry.quality,
      ),
      headTestUnits: unitsFromPxSummary(
        headHeld,
        headDeg.medianDeg,
        headDeg.p90Deg,
        meanKeyWidthPx,
        angularGeometry.quality,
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
    const heldPreds = uvShared.map((f) => predictStandardizedAffine(uvModel!, f));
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
      computeEvalDegrees(samplesShared, heldPreds, plane, angularGeometry, valFilter),
      computeEvalDegrees(
        samplesShared,
        heldPreds,
        plane,
        angularGeometry,
        headTestFilter,
      ),
      uvModel.trainSampleCount,
      ok ? held.note : `${held.note} ${headBundle.trainPoseCoverage.unavailableReason}`,
    );
  } catch (err) {
    push(
      "std_affine_pose_train",
      "UV-only affine on pose-diverse train (primary control)",
      false,
      empty,
      empty,
      { medianDeg: null, p90Deg: null },
      { medianDeg: null, p90Deg: null },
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
    const heldPreds = featsShared.map((f) =>
      predictHeadCompensatedAffine(headModel!, f),
    );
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
      computeEvalDegrees(samplesShared, heldPreds, plane, angularGeometry, valFilter),
      computeEvalDegrees(
        samplesShared,
        heldPreds,
        plane,
        angularGeometry,
        headTestFilter,
      ),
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
      { medianDeg: null, p90Deg: null },
      { medianDeg: null, p90Deg: null },
      null,
      err instanceof Error ? err.message : String(err),
    );
  }

  const predictors: Array<{
    id: FullscreenEstimatorId;
    available: boolean;
    predict: PredictFn | null;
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

  const jitterDrift = buildJitterRows({
    raw: options.raw,
    frame,
    plane,
    ctx: angularGeometry,
    predictors: predictors.map((p) => ({
      id: p.id,
      predict: p.available ? p.predict : null,
    })),
  });
  const signalGain = buildSignalGain({
    raw: options.raw,
    frame,
    plane,
    ctx: angularGeometry,
  });

  const fixationErrors: FixationErrorRow[] = [];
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
      const errsPx: number[] = [];
      const errsDeg: number[] = [];
      for (const i of idxs) {
        const p = pred.predict(i);
        if (!p) continue;
        const t = options.raw[i]!.target;
        errsPx.push(
          Math.hypot((p.x - t.x) * plane.width, (p.y - t.y) * plane.height),
        );
        const d = angularErrorDegrees({
          targetNorm: t,
          predNorm: p,
          plane,
          ctx: angularGeometry,
        });
        if (d != null) errsDeg.push(d);
      }
      const meanPx =
        errsPx.length > 0
          ? errsPx.reduce((a, b) => a + b, 0) / errsPx.length
          : null;
      const meanDeg =
        errsDeg.length > 0
          ? errsDeg.reduce((a, b) => a + b, 0) / errsDeg.length
          : null;
      fixationErrors.push({
        estimatorId: pred.id,
        targetId,
        blockId: options.raw[idxs[0]!]!.blockId ?? "unknown",
        meanAbsErrorPx: meanPx,
        meanAbsErrorDeg: meanDeg,
        meanAbsErrorKeys:
          meanPx != null && meanKeyWidthPx != null && meanKeyWidthPx > 0
            ? meanPx / meanKeyWidthPx
            : null,
        sampleCount: idxs.length,
      });
    }
  }

  // Map 03.9 repeatability / matched shifts onto the two fullscreen estimators.
  const estIds = new Set<string>([
    "std_affine_pose_train",
    "head_yaw_pitch_affine",
  ]);
  const repeatability = headBundle.repeatability.filter((r) =>
    estIds.has(r.estimatorId),
  );
  const repeatabilitySummaries = headBundle.repeatabilitySummaries.filter((r) =>
    estIds.has(r.estimatorId),
  );
  const matchedPoseShifts = headBundle.matchedPoseShifts.filter((r) =>
    estIds.has(r.estimatorId),
  );
  const matchedPoseShiftSummaries =
    headBundle.matchedPoseShiftSummaries.filter((r) => estIds.has(r.estimatorId));

  const lateRep = repeatabilitySummaries.find(
    (s) => s.estimatorId === "std_affine_pose_train",
  );
  const repeatabilityMedianPx = lateRep?.medianPredDeltaMagPx ?? null;
  const repeatabilityMedianDeg =
    repeatabilityMedianPx == null || angularGeometry.quality === "unsupported"
      ? null
      : (() => {
          // Convert displacement at plane center via ray angle to a 1px-scaled
          // offset along x — avoids width-only atan on aggregated magnitude.
          const half = repeatabilityMedianPx / (2 * plane.width);
          return angularErrorDegrees({
            targetNorm: { x: 0.5 - half, y: 0.5 },
            predNorm: { x: 0.5 + half, y: 0.5 },
            plane,
            ctx: angularGeometry,
          });
        })();

  const notes = [
    "Task 03.11 fullscreen gaze feasibility — no polynomial λ sweep, no adaptive val correction.",
    `Pose convention: ${POSE_CONVENTION_VERSION}.`,
    `Angular geometry: ${angularGeometry.quality} — ${angularGeometry.note}`,
    "UV-only vs UV+yaw/pitch trained on identical pose-diverse train observations.",
    "Jitter/drift from dedicated ≥10s fixations; test/val never enter fit/norm.",
    "Degrees are per-frame ray angles when geometry is supported; keys use confirmed keyWidthMm or null.",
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
    angularGeometry,
    meanKeyWidthPx,
    settleMs,
    protocol,
    jitterProtocol,
    rejectionCoverage: headBundle.rejectionCoverage,
    trainPoseCoverage: headBundle.trainPoseCoverage,
    fixationPoseAchievements: headBundle.fixationPoseAchievements,
    poseVerifyRejectCount: options.poseVerifyRejectCount ?? 0,
    poseVerifyAcceptedCount: options.poseVerifyAcceptedCount ?? 0,
    estimators,
    jitterDrift,
    signalGain,
    fixationErrors,
    matchedPoseShifts,
    matchedPoseShiftSummaries,
    repeatability,
    repeatabilitySummaries,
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

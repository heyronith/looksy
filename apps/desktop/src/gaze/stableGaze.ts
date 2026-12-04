import { isValidationTargetId, visitOrderMap } from "./auditTargets";
import { extractGazeFeatures } from "./extractFeatures";
import { extractGazeFeaturesV1 } from "./extractFeaturesV1";
import {
  applyModel,
  fitCalibrationModel,
  isFitEligibleTargetId,
} from "./fitCalibration";
import type { FrameSize } from "./frameGeometry";
import {
  evaluateIndependentAxisLinear,
  evaluateStandardizedMinimalAffine,
  fitIndependentAxisLinear,
  fitStandardizedMinimalAffine,
  predictIndependentAxis,
  predictStandardizedAffine,
  type IndependentAxisModel,
  type StandardizedAffineModel,
} from "./independentAxisLinear";
import { median, percentile } from "./linalg";
import { extractMinimalIris, type MinimalIrisFeatures } from "./minimalIrisAffine";
import {
  buildProtocolAudit,
  type PointRejectTally,
  type RawAuditObservation,
} from "./signalAudit";
import type { TargetRenderMeasurement as RenderMeas } from "./signalAuditTypes";
import { axisErrorsFromPredictions, pearson } from "./signalStats";
import type {
  BlockPairCovariates,
  DriftCovariateSummary,
  EstimatorRepeatabilityLocation,
  EstimatorRepeatabilitySummary,
  SplitCoverageRow,
  StableGazeBundle,
  StableGazeEstimatorId,
  StableGazeEstimatorRow,
} from "./stableGazeTypes";
import type {
  CalibrationModelV1,
  CalibrationTarget,
  CollectedSample,
  FaceFeaturesV1,
  GazeFeatureSample,
  PlaneBounds,
  Point2,
} from "./types";

export type RawStableObservation = {
  targetId: string;
  target: { x: number; y: number };
  revisitOf: string | null;
  blockId: string | null;
  displayedAtMs: number;
  settleEndsAtMs: number;
  acceptedAtMs: number;
  featureTimestampMs: number;
  render: RenderMeas | null;
  /** Volatile only — never export. */
  face: FaceFeaturesV1;
};

function toAuditRaw(o: RawStableObservation): RawAuditObservation {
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

function toCollected(
  obs: RawStableObservation,
  features: GazeFeatureSample,
): CollectedSample {
  return {
    targetId: obs.targetId,
    features,
    target: { ...obs.target },
  };
}

function uvSamples(
  raw: RawStableObservation[],
  uv: Array<MinimalIrisFeatures | null>,
): CollectedSample[] {
  return raw.map((o, i) => {
    const f = uv[i];
    return {
      targetId: o.targetId,
      target: { ...o.target },
      features: {
        timestamp_ms: o.featureTimestampMs,
        validity: f ? ("valid" as const) : ("missing_iris" as const),
        vector: f ? [f.u, f.v, 0, 0, f.u, f.v, 0, 0, 0, 0, 0, 0, 0, 0] : null,
        leftIris: null,
        rightIris: null,
        notes: f ? [f.note] : [],
      },
    };
  });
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

function evalLegacy(
  model: CalibrationModelV1,
  samples: CollectedSample[],
  plane: PlaneBounds,
  filter: (id: string) => boolean,
) {
  const rows: Array<{ dxPx: number; dyPx: number }> = [];
  for (const s of samples) {
    if (!filter(s.targetId) || !s.features.vector) continue;
    const pred = applyModel(model, s.features.vector);
    rows.push({
      dxPx: (pred.x - s.target.x) * plane.width,
      dyPx: (pred.y - s.target.y) * plane.height,
    });
  }
  return axisErrorsFromPredictions(rows);
}

function keysFrom(
  medianPx: number | null,
  p90Px: number | null,
  meanKeyWidthPx: number | null | undefined,
): { med: number | null; p90: number | null } {
  if (
    meanKeyWidthPx == null ||
    !Number.isFinite(meanKeyWidthPx) ||
    meanKeyWidthPx <= 0
  ) {
    return { med: null, p90: null };
  }
  return {
    med: medianPx != null ? medianPx / meanKeyWidthPx : null,
    p90: p90Px != null ? p90Px / meanKeyWidthPx : null,
  };
}

function evalToAxis(
  held: {
    heldOutMedianPx: number | null;
    heldOutP90Px: number | null;
    heldOutMedianAbsDxPx: number | null;
    heldOutMedianAbsDyPx: number | null;
    signedBiasDxPx: number | null;
    signedBiasDyPx: number | null;
  },
  n: number,
) {
  return {
    medianAbsDxPx: held.heldOutMedianAbsDxPx,
    medianAbsDyPx: held.heldOutMedianAbsDyPx,
    signedBiasDxPx: held.signedBiasDxPx,
    signedBiasDyPx: held.signedBiasDyPx,
    medianPx: held.heldOutMedianPx,
    p90Px: held.heldOutP90Px,
    n,
  };
}

function avg(xs: number[]): number | null {
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
}

/** Head pose means from frames that actually expose head_pose. */
function meanHead(faces: FaceFeaturesV1[]): {
  yaw: number;
  pitch: number;
  roll: number;
  validCount: number;
} | null {
  const yaw: number[] = [];
  const pitch: number[] = [];
  const roll: number[] = [];
  for (const f of faces) {
    if (!f.head_pose) continue;
    if (
      ![f.head_pose.yaw, f.head_pose.pitch, f.head_pose.roll].every(
        Number.isFinite,
      )
    ) {
      continue;
    }
    yaw.push(f.head_pose.yaw);
    pitch.push(f.head_pose.pitch);
    roll.push(f.head_pose.roll);
  }
  if (!yaw.length) return null;
  return {
    yaw: avg(yaw)!,
    pitch: avg(pitch)!,
    roll: avg(roll)!,
    validCount: yaw.length,
  };
}

/**
 * Eyelid openness mean — require finite values; prefer both eyes, else one eye.
 * Missing openness is not coerced to zero.
 */
function meanEyelid(faces: FaceFeaturesV1[]): {
  open: number;
  aggregation: "both_eyes" | "left_only" | "right_only";
  validCount: number;
} | null {
  const both: number[] = [];
  const leftOnly: number[] = [];
  const rightOnly: number[] = [];
  for (const f of faces) {
    const lo = f.left_eye_openness;
    const ro = f.right_eye_openness;
    const loOk = lo != null && Number.isFinite(lo);
    const roOk = ro != null && Number.isFinite(ro);
    if (loOk && roOk) both.push((lo! + ro!) / 2);
    else if (loOk) leftOnly.push(lo!);
    else if (roOk) rightOnly.push(ro!);
  }
  if (both.length) {
    return {
      open: avg(both)!,
      aggregation: "both_eyes",
      validCount: both.length,
    };
  }
  if (leftOnly.length) {
    return {
      open: avg(leftOnly)!,
      aggregation: "left_only",
      validCount: leftOnly.length,
    };
  }
  if (rightOnly.length) {
    return {
      open: avg(rightOnly)!,
      aggregation: "right_only",
      validCount: rightOnly.length,
    };
  }
  return null;
}

function meanUv(
  uv: Array<MinimalIrisFeatures | null>,
  indices: number[],
): { u: number; v: number } | null {
  const us: number[] = [];
  const vs: number[] = [];
  for (const i of indices) {
    const f = uv[i];
    if (!f) continue;
    us.push(f.u);
    vs.push(f.v);
  }
  if (!us.length) return null;
  return { u: avg(us)!, v: avg(vs)! };
}

function dispersionPx(preds: Point2[], plane: PlaneBounds): number | null {
  if (!preds.length) return null;
  const mx = avg(preds.map((p) => p.x))!;
  const my = avg(preds.map((p) => p.y))!;
  const ds = preds.map((p) =>
    Math.hypot((p.x - mx) * plane.width, (p.y - my) * plane.height),
  );
  return avg(ds);
}

function lateAbsErrorPx(
  preds: Point2[],
  target: { x: number; y: number },
  plane: PlaneBounds,
): number | null {
  if (!preds.length) return null;
  const errs = preds.map((p) =>
    Math.hypot((p.x - target.x) * plane.width, (p.y - target.y) * plane.height),
  );
  return avg(errs);
}

type Predictor = {
  id: StableGazeEstimatorId;
  available: boolean;
  predict: ((obsIndex: number) => Point2 | null) | null;
};

function buildPredictors(options: {
  sharedIdx: number[];
  raw: RawStableObservation[];
  uvAll: Array<MinimalIrisFeatures | null>;
  v1All: GazeFeatureSample[];
  legacy: CalibrationModelV1 | null;
  indep: IndependentAxisModel | null;
  affine: StandardizedAffineModel | null;
}): Predictor[] {
  const sharedSet = new Set(options.sharedIdx);
  return [
    {
      id: "legacy_v1_control",
      available: options.legacy != null,
      predict: options.legacy
        ? (i) => {
            if (!sharedSet.has(i)) return null;
            const v = options.v1All[i];
            if (!v?.vector) return null;
            return applyModel(options.legacy!, v.vector);
          }
        : null,
    },
    {
      id: "eye_width_indep_axis",
      available: options.indep != null,
      predict: options.indep
        ? (i) => {
            if (!sharedSet.has(i)) return null;
            const f = options.uvAll[i];
            return f ? predictIndependentAxis(options.indep!, f) : null;
          }
        : null,
    },
    {
      id: "eye_width_std_affine",
      available: options.affine != null,
      predict: options.affine
        ? (i) => {
            if (!sharedSet.has(i)) return null;
            const f = options.uvAll[i];
            return f ? predictStandardizedAffine(options.affine!, f) : null;
          }
        : null,
    },
  ];
}

function blockRepeatabilityForEstimators(options: {
  raw: RawStableObservation[];
  targets: CalibrationTarget[];
  uvAll: Array<MinimalIrisFeatures | null>;
  sharedIdx: number[];
  plane: PlaneBounds;
  predictors: Predictor[];
}): {
  rows: EstimatorRepeatabilityLocation[];
  summaries: EstimatorRepeatabilitySummary[];
  covariates: BlockPairCovariates[];
} {
  const sharedSet = new Set(options.sharedIdx);
  const byTarget = new Map<string, number[]>();
  for (let i = 0; i < options.raw.length; i += 1) {
    if (!sharedSet.has(i)) continue;
    const id = options.raw[i]!.targetId;
    const list = byTarget.get(id) ?? [];
    list.push(i);
    byTarget.set(id, list);
  }

  const late = options.targets.filter(
    (t) => t.blockId === "late" && t.revisitOf,
  );
  const rows: EstimatorRepeatabilityLocation[] = [];
  const covariates: BlockPairCovariates[] = [];

  for (const lateT of late) {
    const earlyId = lateT.revisitOf!;
    const earlyIdx = byTarget.get(earlyId) ?? [];
    const lateIdx = byTarget.get(lateT.id) ?? [];
    const earlyFaces = earlyIdx.map((i) => options.raw[i]!.face);
    const lateFaces = lateIdx.map((i) => options.raw[i]!.face);

    let gapMs: number | null = null;
    if (earlyIdx.length && lateIdx.length) {
      const t0 = Math.max(
        ...earlyIdx.map((i) => options.raw[i]!.acceptedAtMs),
      );
      const t1 = Math.min(...lateIdx.map((i) => options.raw[i]!.acceptedAtMs));
      gapMs = t1 - t0;
    }

    const head0 = meanHead(earlyFaces);
    const head1 = meanHead(lateFaces);
    const lid0 = meanEyelid(earlyFaces);
    const lid1 = meanEyelid(lateFaces);
    const uv0 = meanUv(options.uvAll, earlyIdx);
    const uv1 = meanUv(options.uvAll, lateIdx);

    let eyelidAggregation: BlockPairCovariates["eyelidAggregation"] = "missing";
    if (lid0 && lid1) {
      eyelidAggregation =
        lid0.aggregation === "both_eyes" && lid1.aggregation === "both_eyes"
          ? "both_eyes"
          : lid0.aggregation === "left_only" || lid1.aggregation === "left_only"
            ? "left_only"
            : lid0.aggregation === "right_only" ||
                lid1.aggregation === "right_only"
              ? "right_only"
              : "both_eyes";
    }

    covariates.push({
      locationKey: `${lateT.x.toFixed(2)},${lateT.y.toFixed(2)}`,
      earlyTargetId: earlyId,
      lateTargetId: lateT.id,
      gapMs,
      featureDeltaUv:
        uv0 && uv1 ? { u: uv1.u - uv0.u, v: uv1.v - uv0.v } : null,
      headDelta:
        head0 && head1
          ? {
              yaw: head1.yaw - head0.yaw,
              pitch: head1.pitch - head0.pitch,
              roll: head1.roll - head0.roll,
            }
          : null,
      headValidFrameCountEarly: head0?.validCount ?? 0,
      headValidFrameCountLate: head1?.validCount ?? 0,
      eyelidOpenDelta:
        lid0 && lid1 ? lid1.open - lid0.open : null,
      eyelidAggregation,
      eyelidValidFrameCountEarly: lid0?.validCount ?? 0,
      eyelidValidFrameCountLate: lid1?.validCount ?? 0,
    });

    for (const pred of options.predictors) {
      if (!pred.available || !pred.predict) {
        rows.push({
          estimatorId: pred.id,
          available: false,
          locationKey: `${lateT.x.toFixed(2)},${lateT.y.toFixed(2)}`,
          earlyTargetId: earlyId,
          lateTargetId: lateT.id,
          gapMs,
          earlySharedCount: earlyIdx.length,
          lateSharedCount: lateIdx.length,
          predDeltaPx: null,
          predDeltaMagPx: null,
          withinVisitDispersionEarlyPx: null,
          withinVisitDispersionLatePx: null,
          lateAbsErrorPx: null,
          note: "Estimator unavailable (fit failed) — no center substitute.",
        });
        continue;
      }

      const earlyPreds = earlyIdx
        .map((i) => pred.predict!(i))
        .filter((p): p is Point2 => p != null);
      const latePreds = lateIdx
        .map((i) => pred.predict!(i))
        .filter((p): p is Point2 => p != null);

      const meanEarly =
        earlyPreds.length > 0
          ? {
              x: avg(earlyPreds.map((p) => p.x))!,
              y: avg(earlyPreds.map((p) => p.y))!,
            }
          : null;
      const meanLate =
        latePreds.length > 0
          ? {
              x: avg(latePreds.map((p) => p.x))!,
              y: avg(latePreds.map((p) => p.y))!,
            }
          : null;

      let predDeltaPx: { x: number; y: number } | null = null;
      let predDeltaMagPx: number | null = null;
      if (meanEarly && meanLate) {
        predDeltaPx = {
          x: (meanLate.x - meanEarly.x) * options.plane.width,
          y: (meanLate.y - meanEarly.y) * options.plane.height,
        };
        predDeltaMagPx = Math.hypot(predDeltaPx.x, predDeltaPx.y);
      }

      rows.push({
        estimatorId: pred.id,
        available: true,
        locationKey: `${lateT.x.toFixed(2)},${lateT.y.toFixed(2)}`,
        earlyTargetId: earlyId,
        lateTargetId: lateT.id,
        gapMs,
        earlySharedCount: earlyIdx.length,
        lateSharedCount: lateIdx.length,
        predDeltaPx,
        predDeltaMagPx,
        withinVisitDispersionEarlyPx: dispersionPx(earlyPreds, options.plane),
        withinVisitDispersionLatePx: dispersionPx(latePreds, options.plane),
        lateAbsErrorPx: lateAbsErrorPx(latePreds, lateT, options.plane),
        note:
          "Early→late on shared observations; late ids never enter fit or UV norm.",
      });
    }
  }

  const summaries: EstimatorRepeatabilitySummary[] = options.predictors.map(
    (pred) => {
      const mine = rows.filter((r) => r.estimatorId === pred.id);
      if (!pred.available) {
        return {
          estimatorId: pred.id,
          available: false,
          locationCount: mine.length,
          validLocationCount: 0,
          medianPredDeltaMagPx: null,
          p90PredDeltaMagPx: null,
          medianLateAbsErrorPx: null,
          note: "Fit failed — repeatability marked unavailable.",
        };
      }
      const mags = mine
        .map((r) => r.predDeltaMagPx)
        .filter((v): v is number => v != null);
      const lateErr = mine
        .map((r) => r.lateAbsErrorPx)
        .filter((v): v is number => v != null);
      return {
        estimatorId: pred.id,
        available: true,
        locationCount: mine.length,
        validLocationCount: mags.length,
        medianPredDeltaMagPx: median(mags),
        p90PredDeltaMagPx: percentile(mags, 90),
        medianLateAbsErrorPx: median(lateErr),
        note: "Primary early→late repeatability summary (mid revisits excluded).",
      };
    },
  );

  return { rows, summaries, covariates };
}

function corrWithCount(
  xs: number[],
  ys: number[],
): { r: number | null; n: number } {
  const n = Math.min(xs.length, ys.length);
  return { r: pearson(xs, ys), n };
}

function driftCovariates(options: {
  covariates: BlockPairCovariates[];
  repeatability: EstimatorRepeatabilityLocation[];
}): DriftCovariateSummary {
  const prefOrder: StableGazeEstimatorId[] = [
    "eye_width_indep_axis",
    "eye_width_std_affine",
    "legacy_v1_control",
  ];
  let predEstimator: StableGazeEstimatorId | null = null;
  for (const id of prefOrder) {
    if (
      options.repeatability.some((r) => r.estimatorId === id && r.available)
    ) {
      predEstimator = id;
      break;
    }
  }

  const predByLoc = new Map<string, EstimatorRepeatabilityLocation>();
  if (predEstimator) {
    for (const r of options.repeatability) {
      if (r.estimatorId === predEstimator && r.available) {
        predByLoc.set(r.locationKey, r);
      }
    }
  }

  const predVsHeadX: number[] = [];
  const predVsHeadY: number[] = [];
  const predVsLidX: number[] = [];
  const predVsLidY: number[] = [];
  const predXVsYawX: number[] = [];
  const predXVsYawY: number[] = [];
  const predYVsPitchX: number[] = [];
  const predYVsPitchY: number[] = [];
  const predYVsLidX: number[] = [];
  const predYVsLidY: number[] = [];
  const featVsHeadX: number[] = [];
  const featVsHeadY: number[] = [];
  const featVsLidX: number[] = [];
  const featVsLidY: number[] = [];

  for (const c of options.covariates) {
    const pred = predByLoc.get(c.locationKey);
    const pMag = pred?.predDeltaMagPx ?? null;
    const pDx = pred?.predDeltaPx?.x ?? null;
    const pDy = pred?.predDeltaPx?.y ?? null;
    const hMag = c.headDelta
      ? Math.hypot(c.headDelta.yaw, c.headDelta.pitch, c.headDelta.roll)
      : null;
    const lMag =
      c.eyelidOpenDelta != null ? Math.abs(c.eyelidOpenDelta) : null;
    const fMag = c.featureDeltaUv
      ? Math.hypot(c.featureDeltaUv.u, c.featureDeltaUv.v)
      : null;

    if (pMag != null && hMag != null) {
      predVsHeadX.push(pMag);
      predVsHeadY.push(hMag);
    }
    if (pMag != null && lMag != null) {
      predVsLidX.push(pMag);
      predVsLidY.push(lMag);
    }
    if (pDx != null && c.headDelta) {
      predXVsYawX.push(pDx);
      predXVsYawY.push(c.headDelta.yaw);
    }
    if (pDy != null && c.headDelta) {
      predYVsPitchX.push(pDy);
      predYVsPitchY.push(c.headDelta.pitch);
    }
    if (pDy != null && c.eyelidOpenDelta != null) {
      predYVsLidX.push(pDy);
      predYVsLidY.push(c.eyelidOpenDelta);
    }
    if (fMag != null && hMag != null) {
      featVsHeadX.push(fMag);
      featVsHeadY.push(hMag);
    }
    if (fMag != null && lMag != null) {
      featVsLidX.push(fMag);
      featVsLidY.push(lMag);
    }
  }

  const predHead = corrWithCount(predVsHeadX, predVsHeadY);
  const predLid = corrWithCount(predVsLidX, predVsLidY);
  const predXYaw = corrWithCount(predXVsYawX, predXVsYawY);
  const predYPitch = corrWithCount(predYVsPitchX, predYVsPitchY);
  const predYLid = corrWithCount(predYVsLidX, predYVsLidY);
  const featHead = corrWithCount(featVsHeadX, featVsHeadY);
  const featLid = corrWithCount(featVsLidX, featVsLidY);

  const notes: string[] = [
    "Drift covariates are exploratory aggregates from one session (≤9 location pairs) — not causal claims.",
    "Head and eyelid statistics are computed independently; missing values are not zero-filled.",
    predEstimator
      ? `Prediction-shift correlations use estimator ${predEstimator}.`
      : "No available estimator for prediction-shift correlations.",
  ];

  return {
    predDeltaVsHeadDeltaCorr: predHead.r,
    predDeltaVsHeadPairCount: predHead.n,
    predDeltaVsEyelidDeltaCorr: predLid.r,
    predDeltaVsEyelidPairCount: predLid.n,
    predDeltaXVsHeadYawCorr: predXYaw.r,
    predDeltaXVsHeadYawPairCount: predXYaw.n,
    predDeltaYVsHeadPitchCorr: predYPitch.r,
    predDeltaYVsHeadPitchPairCount: predYPitch.n,
    predDeltaYVsEyelidDeltaCorr: predYLid.r,
    predDeltaYVsEyelidPairCount: predYLid.n,
    featureDeltaVsHeadDeltaCorr: featHead.r,
    featureDeltaVsHeadPairCount: featHead.n,
    featureDeltaVsEyelidDeltaCorr: featLid.r,
    featureDeltaVsEyelidPairCount: featLid.n,
    locationPairCount: options.covariates.length,
    predDeltaEstimatorId: predEstimator,
    notes,
  };
}

function splitCoverage(
  raw: RawStableObservation[],
  targets: CalibrationTarget[],
  sharedIdx: number[],
  v1All: GazeFeatureSample[],
  uvAll: Array<MinimalIrisFeatures | null>,
): SplitCoverageRow[] {
  const blockOf = new Map(targets.map((t) => [t.id, t.blockId ?? null]));
  const sharedSet = new Set(sharedIdx);
  const splits: Array<SplitCoverageRow["split"]> = [
    "early",
    "mid",
    "late",
    "validation",
    "all",
  ];
  return splits.map((split) => {
    const idxs: number[] = [];
    for (let i = 0; i < raw.length; i += 1) {
      const b = blockOf.get(raw[i]!.targetId);
      if (split === "all" || b === split) idxs.push(i);
    }
    let v1Accepted = 0;
    let eyeWidthUvAccepted = 0;
    let sharedValidCount = 0;
    for (const i of idxs) {
      if (v1All[i]?.validity === "valid" && v1All[i]?.vector) v1Accepted += 1;
      if (uvAll[i]) eyeWidthUvAccepted += 1;
      if (sharedSet.has(i)) sharedValidCount += 1;
    }
    return {
      split,
      observationCount: idxs.length,
      sharedValidCount,
      v1Accepted,
      eyeWidthUvAccepted,
    };
  });
}

/**
 * Task 03.8 analysis: legacy control vs eye-width UV + train-only standardization
 * with independent-axis linear and standardized minimal affine. Val held out.
 */
export function analyzeStableGaze(options: {
  raw: RawStableObservation[];
  targets: CalibrationTarget[];
  frozenPlane: PlaneBounds;
  frozenCameraFrame: FrameSize | null;
  rejectTallies?: PointRejectTally[];
  experimentSeed: number;
  meanKeyWidthPx?: number | null;
  settleMs?: number;
  dataSource: StableGazeBundle["dataSource"];
  nowMs?: number;
}): StableGazeBundle {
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
  const uvAll = options.raw.map((o) =>
    extractMinimalIris(o.face, "eye_width_v", frame),
  );
  const v1All = options.raw.map((o) => extractGazeFeaturesV1(o.face));
  const v2All = options.raw.map((o) =>
    extractGazeFeatures(o.face, { frame }),
  );

  const sharedIdx: number[] = [];
  for (let i = 0; i < options.raw.length; i += 1) {
    const v1 = v1All[i]!;
    if (v1.validity === "valid" && v1.vector && uvAll[i]) {
      sharedIdx.push(i);
    }
  }
  const sharedN = sharedIdx.length;
  const rawShared = sharedIdx.map((i) => options.raw[i]!);
  const uvShared = sharedIdx.map((i) => uvAll[i]!);
  const v1Shared = sharedIdx.map((i) =>
    toCollected(options.raw[i]!, v1All[i]!),
  );
  const uvCollected = uvSamples(rawShared, uvShared);
  const valN = uvCollected.filter((s) => valFilter(s.targetId)).length;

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
      extractor: "v1" as const,
      acceptedCount: v1All.filter((f) => f.validity === "valid" && f.vector)
        .length,
      rejectedCount: v1All.filter((f) => !(f.validity === "valid" && f.vector))
        .length,
      acceptRate: options.raw.length
        ? v1All.filter((f) => f.validity === "valid" && f.vector).length /
          options.raw.length
        : 0,
    },
    {
      extractor: "v2" as const,
      acceptedCount: v2All.filter((f) => f.validity === "valid" && f.vector)
        .length,
      rejectedCount: v2All.filter((f) => !(f.validity === "valid" && f.vector))
        .length,
      acceptRate: options.raw.length
        ? v2All.filter((f) => f.validity === "valid" && f.vector).length /
          options.raw.length
        : 0,
    },
    {
      extractor: "minimal_iris_eye_width_v" as const,
      acceptedCount: uvAll.filter(Boolean).length,
      rejectedCount: options.raw.length - uvAll.filter(Boolean).length,
      acceptRate: options.raw.length
        ? uvAll.filter(Boolean).length / options.raw.length
        : 0,
    },
  ];

  const estimators: StableGazeEstimatorRow[] = [];
  const emptyHeld = axisErrorsFromPredictions([]);
  let legacyModel: CalibrationModelV1 | null = null;
  let indepModel: IndependentAxisModel | null = null;
  let affineModel: StandardizedAffineModel | null = null;

  try {
    legacyModel = fitCalibrationModel(v1Shared, {
      basisKind: "polynomial",
      ridgeLambda: 0.08,
      featureSubset: "combined",
      skipFeatureNorm: true,
    });
    const held = evalLegacy(legacyModel, v1Shared, plane, valFilter);
    const keys = keysFrom(held.medianPx, held.p90Px, meanKeyWidthPx);
    estimators.push({
      id: "legacy_v1_control",
      label: "Legacy v1 extract + legacy poly (no featureNorm) — control",
      regression: "legacy_no_norm_poly",
      available: true,
      heldOut: held,
      baselineCenter: baselineAxis(v1Shared, plane, valFilter),
      heldOutMedianKeys: keys.med,
      heldOutP90Keys: keys.p90,
      sharedObservationCount: sharedN,
      trainSampleCount: v1Shared.filter((s) =>
        isFitEligibleTargetId(s.targetId),
      ).length,
      note: "Task 03.7 control baseline retained for comparison.",
    });
  } catch (err) {
    estimators.push({
      id: "legacy_v1_control",
      label: "Legacy v1 extract + legacy poly (no featureNorm) — control",
      regression: "legacy_no_norm_poly",
      available: false,
      heldOut: emptyHeld,
      baselineCenter: emptyHeld,
      heldOutMedianKeys: null,
      heldOutP90Keys: null,
      sharedObservationCount: sharedN,
      trainSampleCount: null,
      note: err instanceof Error ? err.message : String(err),
    });
  }

  try {
    indepModel = fitIndependentAxisLinear({
      samples: uvCollected,
      uv: uvShared,
    });
    const held = evaluateIndependentAxisLinear({
      model: indepModel,
      samples: uvCollected,
      uv: uvShared,
      evalTargetFilter: valFilter,
      calibrationPlane: plane,
    });
    const axis = evalToAxis(held, valN);
    const keys = keysFrom(axis.medianPx, axis.p90Px, meanKeyWidthPx);
    estimators.push({
      id: "eye_width_indep_axis",
      label: "Eye-width UV + train-only z-score + independent-axis linear",
      regression: "indep_axis_linear",
      available: true,
      heldOut: axis,
      baselineCenter: baselineAxis(uvCollected, plane, valFilter),
      heldOutMedianKeys: keys.med,
      heldOutP90Keys: keys.p90,
      sharedObservationCount: sharedN,
      trainSampleCount: indepModel.trainSampleCount,
      note: held.note,
    });
  } catch (err) {
    estimators.push({
      id: "eye_width_indep_axis",
      label: "Eye-width UV + train-only z-score + independent-axis linear",
      regression: "indep_axis_linear",
      available: false,
      heldOut: emptyHeld,
      baselineCenter: emptyHeld,
      heldOutMedianKeys: null,
      heldOutP90Keys: null,
      sharedObservationCount: sharedN,
      trainSampleCount: null,
      note: err instanceof Error ? err.message : String(err),
    });
  }

  try {
    affineModel = fitStandardizedMinimalAffine({
      samples: uvCollected,
      uv: uvShared,
    });
    const held = evaluateStandardizedMinimalAffine({
      model: affineModel,
      samples: uvCollected,
      uv: uvShared,
      evalTargetFilter: valFilter,
      calibrationPlane: plane,
    });
    const axis = evalToAxis(held, valN);
    const keys = keysFrom(axis.medianPx, axis.p90Px, meanKeyWidthPx);
    estimators.push({
      id: "eye_width_std_affine",
      label: "Eye-width UV + train-only z-score + minimal affine",
      regression: "std_minimal_affine",
      available: true,
      heldOut: axis,
      baselineCenter: baselineAxis(uvCollected, plane, valFilter),
      heldOutMedianKeys: keys.med,
      heldOutP90Keys: keys.p90,
      sharedObservationCount: sharedN,
      trainSampleCount: affineModel.trainSampleCount,
      note: held.note,
    });
  } catch (err) {
    estimators.push({
      id: "eye_width_std_affine",
      label: "Eye-width UV + train-only z-score + minimal affine",
      regression: "std_minimal_affine",
      available: false,
      heldOut: emptyHeld,
      baselineCenter: emptyHeld,
      heldOutMedianKeys: null,
      heldOutP90Keys: null,
      sharedObservationCount: sharedN,
      trainSampleCount: null,
      note: err instanceof Error ? err.message : String(err),
    });
  }

  const predictors = buildPredictors({
    sharedIdx,
    raw: options.raw,
    uvAll,
    v1All,
    legacy: legacyModel,
    indep: indepModel,
    affine: affineModel,
  });

  const {
    rows: blockRepeatabilityRows,
    summaries: repeatabilitySummaries,
    covariates: blockPairCovariates,
  } = blockRepeatabilityForEstimators({
    raw: options.raw,
    targets: options.targets,
    uvAll,
    sharedIdx,
    plane,
    predictors,
  });

  const covariates = driftCovariates({
    covariates: blockPairCovariates,
    repeatability: blockRepeatabilityRows,
  });

  const midRevisitNote =
    "Mid-block revisits are collected for protocol continuity but are unused in the primary early→late repeatability comparison.";

  const defectHypothesisNotes: string[] = [];
  const indep = estimators.find((e) => e.id === "eye_width_indep_axis");
  const aff = estimators.find((e) => e.id === "eye_width_std_affine");
  const legacy = estimators.find((e) => e.id === "legacy_v1_control");
  if (
    indep?.available &&
    aff?.available &&
    indep.heldOut.medianPx != null &&
    aff.heldOut.medianPx != null &&
    indep.heldOut.medianPx + 5 < aff.heldOut.medianPx
  ) {
    defectHypothesisNotes.push(
      "Independent-axis linear beats standardized affine on held-out — cross-axis coupling may hurt.",
    );
  }
  if (
    legacy?.available &&
    indep?.available &&
    legacy.heldOut.medianPx != null &&
    indep.heldOut.medianPx != null &&
    indep.heldOut.medianPx + 20 < legacy.heldOut.medianPx
  ) {
    defectHypothesisNotes.push(
      "Eye-width standardized independent-axis improves on legacy control median.",
    );
  }
  for (const s of repeatabilitySummaries) {
    if (
      s.available &&
      s.medianPredDeltaMagPx != null &&
      s.medianPredDeltaMagPx > 80
    ) {
      defectHypothesisNotes.push(
        `Large early→late median displacement for ${s.estimatorId} (${s.medianPredDeltaMagPx.toFixed(1)} px).`,
      );
    }
  }
  if (protocol.points.some((p) => p.measurementStatus === "missing")) {
    defectHypothesisNotes.push(
      "Protocol suspect: missing rendered-target measurements.",
    );
  }

  const notes = [
    "Task 03.8 stable-gaze experiment — no polynomial expansion, no λ sweep.",
    "Train-only UV standardization; val-* and late/revisit ids never enter fit or norm.",
    "Repeatability computed independently per estimator on identical shared observations.",
    "Failed fits are marked unavailable — never substituted with constant-center predictions.",
    midRevisitNote,
    meanKeyWidthPx != null
      ? `Mean key width used for key-normalized errors: ${meanKeyWidthPx.toFixed(1)} px.`
      : "Mean key width unavailable — key-normalized errors are null.",
    options.frozenCameraFrame
      ? `Camera geometry frozen at ${options.frozenCameraFrame.widthPx}×${options.frozenCameraFrame.heightPx}px.`
      : "Camera frame size unknown — geometry freeze not enforced.",
  ];

  return {
    schema_version: 1,
    created_at_ms: options.nowMs ?? Date.now(),
    dataSource: options.dataSource,
    experimentSeed: options.experimentSeed,
    collectionGate: "extractor_independent",
    visitOrder: visitOrderMap(options.targets),
    frozenPlane: { ...plane },
    frozenCameraFrame: options.frozenCameraFrame
      ? { ...options.frozenCameraFrame }
      : null,
    cameraFreezeEnforced: options.frozenCameraFrame != null,
    meanKeyWidthPx,
    settleMs,
    protocol,
    rejectionCoverage,
    splitCoverage: splitCoverage(
      options.raw,
      options.targets,
      sharedIdx,
      v1All,
      uvAll,
    ),
    estimators,
    blockRepeatability: blockRepeatabilityRows,
    repeatabilitySummaries,
    midRevisitNote,
    blockPairCovariates,
    driftCovariates: covariates,
    weakAxisNotes: [],
    defectHypothesisNotes,
    notes,
  };
}

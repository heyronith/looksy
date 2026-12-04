import { isValidationTargetId, visitOrderMap } from "./auditTargets";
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
import { extractMinimalIris, type MinimalIrisFeatures } from "./minimalIrisAffine";
import { axisErrorsFromPredictions, pearson } from "./signalStats";
import type {
  BlockRepeatabilityRow,
  DriftCovariateSummary,
  StableGazeBundle,
  StableGazeEstimatorRow,
} from "./stableGazeTypes";
import type { TargetRenderMeasurement as RenderMeas } from "./signalAuditTypes";
import type {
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
  model: Parameters<typeof applyModel>[0],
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

function meanPose(faces: FaceFeaturesV1[]): {
  yaw: number;
  pitch: number;
  roll: number;
  open: number;
} | null {
  const yaw: number[] = [];
  const pitch: number[] = [];
  const roll: number[] = [];
  const open: number[] = [];
  for (const f of faces) {
    if (f.head_pose) {
      yaw.push(f.head_pose.yaw);
      pitch.push(f.head_pose.pitch);
      roll.push(f.head_pose.roll);
    }
    const lo = f.left_eye_openness ?? 0;
    const ro = f.right_eye_openness ?? 0;
    open.push((lo + ro) / 2);
  }
  if (!yaw.length || !open.length) return null;
  const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
  return {
    yaw: avg(yaw),
    pitch: avg(pitch),
    roll: avg(roll),
    open: avg(open),
  };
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
  return {
    u: us.reduce((a, b) => a + b, 0) / us.length,
    v: vs.reduce((a, b) => a + b, 0) / vs.length,
  };
}

function meanPred(
  indices: number[],
  uv: Array<MinimalIrisFeatures | null>,
  predict: (f: MinimalIrisFeatures) => Point2,
): Point2 | null {
  const xs: number[] = [];
  const ys: number[] = [];
  for (const i of indices) {
    const f = uv[i];
    if (!f) continue;
    const p = predict(f);
    xs.push(p.x);
    ys.push(p.y);
  }
  if (!xs.length) return null;
  return {
    x: xs.reduce((a, b) => a + b, 0) / xs.length,
    y: ys.reduce((a, b) => a + b, 0) / ys.length,
  };
}

function blockRepeatability(options: {
  raw: RawStableObservation[];
  targets: CalibrationTarget[];
  uv: Array<MinimalIrisFeatures | null>;
  plane: PlaneBounds;
  predict: (f: MinimalIrisFeatures) => Point2;
}): BlockRepeatabilityRow[] {
  const byTarget = new Map<string, number[]>();
  for (let i = 0; i < options.raw.length; i += 1) {
    const id = options.raw[i]!.targetId;
    const list = byTarget.get(id) ?? [];
    list.push(i);
    byTarget.set(id, list);
  }

  const late = options.targets.filter((t) => t.blockId === "late" && t.revisitOf);
  const rows: BlockRepeatabilityRow[] = [];

  for (const lateT of late) {
    const earlyId = lateT.revisitOf!;
    const earlyIdx = byTarget.get(earlyId) ?? [];
    const lateIdx = byTarget.get(lateT.id) ?? [];
    const earlyFaces = earlyIdx.map((i) => options.raw[i]!.face);
    const lateFaces = lateIdx.map((i) => options.raw[i]!.face);
    const pose0 = meanPose(earlyFaces);
    const pose1 = meanPose(lateFaces);
    const uv0 = meanUv(options.uv, earlyIdx);
    const uv1 = meanUv(options.uv, lateIdx);
    const pred0 = meanPred(earlyIdx, options.uv, options.predict);
    const pred1 = meanPred(lateIdx, options.uv, options.predict);

    let gapMs: number | null = null;
    if (earlyIdx.length && lateIdx.length) {
      const t0 = Math.max(
        ...earlyIdx.map((i) => options.raw[i]!.acceptedAtMs),
      );
      const t1 = Math.min(...lateIdx.map((i) => options.raw[i]!.acceptedAtMs));
      gapMs = t1 - t0;
    }

    let predDeltaPx: { x: number; y: number } | null = null;
    let predDeltaNorm: number | null = null;
    if (pred0 && pred1) {
      predDeltaPx = {
        x: (pred1.x - pred0.x) * options.plane.width,
        y: (pred1.y - pred0.y) * options.plane.height,
      };
      predDeltaNorm = Math.hypot(pred1.x - pred0.x, pred1.y - pred0.y);
    }

    const headDelta =
      pose0 && pose1
        ? {
            yaw: pose1.yaw - pose0.yaw,
            pitch: pose1.pitch - pose0.pitch,
            roll: pose1.roll - pose0.roll,
          }
        : null;
    const eyelidOpenDelta =
      pose0 && pose1 ? pose1.open - pose0.open : null;
    const featureDeltaUv =
      uv0 && uv1 ? { u: uv1.u - uv0.u, v: uv1.v - uv0.v } : null;

    const headMag = headDelta
      ? Math.hypot(headDelta.yaw, headDelta.pitch, headDelta.roll)
      : null;
    const predMag = predDeltaPx
      ? Math.hypot(predDeltaPx.x, predDeltaPx.y)
      : null;

    let note =
      "Early→late block repeatability; late ids never enter fit or UV norm.";
    if (predMag != null && predMag > 40) {
      note += " Large prediction shift across blocks.";
    }
    if (headMag != null && headMag > 8) {
      note += " Notable head-pose change.";
    }
    if (eyelidOpenDelta != null && Math.abs(eyelidOpenDelta) > 0.15) {
      note += " Notable eyelid openness change.";
    }

    rows.push({
      locationKey: `${lateT.x.toFixed(2)},${lateT.y.toFixed(2)}`,
      earlyTargetId: earlyId,
      lateTargetId: lateT.id,
      earlyBlockId: "early",
      lateBlockId: "late",
      gapMs,
      predDeltaPx,
      predDeltaNorm,
      featureDeltaUv,
      headDelta,
      eyelidOpenDelta,
      note,
    });
  }
  return rows;
}

function driftCovariates(rows: BlockRepeatabilityRow[]): DriftCovariateSummary {
  const predVsHeadX: number[] = [];
  const predVsHeadY: number[] = [];
  const predVsLidX: number[] = [];
  const predVsLidY: number[] = [];
  const featVsHeadX: number[] = [];
  const featVsHeadY: number[] = [];
  const featVsLidX: number[] = [];
  const featVsLidY: number[] = [];

  for (const r of rows) {
    const pMag = r.predDeltaPx
      ? Math.hypot(r.predDeltaPx.x, r.predDeltaPx.y)
      : null;
    const hMag = r.headDelta
      ? Math.hypot(r.headDelta.yaw, r.headDelta.pitch, r.headDelta.roll)
      : null;
    const lMag =
      r.eyelidOpenDelta != null ? Math.abs(r.eyelidOpenDelta) : null;
    const fMag = r.featureDeltaUv
      ? Math.hypot(r.featureDeltaUv.u, r.featureDeltaUv.v)
      : null;
    if (pMag != null && hMag != null) {
      predVsHeadX.push(pMag);
      predVsHeadY.push(hMag);
    }
    if (pMag != null && lMag != null) {
      predVsLidX.push(pMag);
      predVsLidY.push(lMag);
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

  const notes: string[] = [
    "Drift covariates use early→late block pairs only (aggregates).",
    "Head Δ = hypot(Δyaw, Δpitch, Δroll); eyelid Δ = |Δ mean eye openness|.",
  ];
  const predHead = pearson(predVsHeadX, predVsHeadY);
  const predLid = pearson(predVsLidX, predVsLidY);
  if (predHead != null && Math.abs(predHead) > 0.4) {
    notes.push(
      `Prediction shift correlates with head change (r=${predHead.toFixed(2)}).`,
    );
  }
  if (predLid != null && Math.abs(predLid) > 0.4) {
    notes.push(
      `Prediction shift correlates with eyelid openness change (r=${predLid.toFixed(2)}).`,
    );
  }

  return {
    predDeltaVsHeadDeltaCorr: predHead,
    predDeltaVsEyelidDeltaCorr: predLid,
    featureDeltaVsHeadDeltaCorr: pearson(featVsHeadX, featVsHeadY),
    featureDeltaVsEyelidDeltaCorr: pearson(featVsLidX, featVsLidY),
    pairCount: rows.length,
    notes,
  };
}

function evalToAxis(held: {
  heldOutMedianPx: number | null;
  heldOutP90Px: number | null;
  heldOutMedianAbsDxPx: number | null;
  heldOutMedianAbsDyPx: number | null;
  signedBiasDxPx: number | null;
  signedBiasDyPx: number | null;
  n?: number;
}, n: number) {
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

/**
 * Task 03.8 analysis: legacy control vs eye-width UV + train-only standardization
 * with independent-axis linear and standardized minimal affine. Val held out.
 */
export function analyzeStableGaze(options: {
  raw: RawStableObservation[];
  targets: CalibrationTarget[];
  frozenPlane: PlaneBounds;
  frozenCameraFrame: FrameSize | null;
  experimentSeed: number;
  meanKeyWidthPx?: number | null;
  dataSource: StableGazeBundle["dataSource"];
  nowMs?: number;
}): StableGazeBundle {
  const frame = options.frozenCameraFrame;
  const plane = options.frozenPlane;
  const valFilter = (id: string) => isValidationTargetId(id);
  const uvAll = options.raw.map((o) =>
    extractMinimalIris(o.face, "eye_width_v", frame),
  );
  const v1All = options.raw.map((o) => extractGazeFeaturesV1(o.face));

  // Shared observations: valid legacy v1 AND eye-width UV.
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

  const estimators: StableGazeEstimatorRow[] = [];
  const emptyHeld = axisErrorsFromPredictions([]);

  let indepModel: IndependentAxisModel | null = null;
  let affineModel: StandardizedAffineModel | null = null;

  try {
    const legacy = fitCalibrationModel(v1Shared, {
      basisKind: "polynomial",
      ridgeLambda: 0.08,
      featureSubset: "combined",
      skipFeatureNorm: true,
    });
    const held = evalLegacy(legacy, v1Shared, plane, valFilter);
    const keys = keysFrom(held.medianPx, held.p90Px, options.meanKeyWidthPx);
    estimators.push({
      id: "legacy_v1_control",
      label: "Legacy v1 extract + legacy poly (no featureNorm) — control",
      regression: "legacy_no_norm_poly",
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
    const keys = keysFrom(axis.medianPx, axis.p90Px, options.meanKeyWidthPx);
    estimators.push({
      id: "eye_width_indep_axis",
      label: "Eye-width UV + train-only z-score + independent-axis linear",
      regression: "indep_axis_linear",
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
    const keys = keysFrom(axis.medianPx, axis.p90Px, options.meanKeyWidthPx);
    estimators.push({
      id: "eye_width_std_affine",
      label: "Eye-width UV + train-only z-score + minimal affine",
      regression: "std_minimal_affine",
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
      heldOut: emptyHeld,
      baselineCenter: emptyHeld,
      heldOutMedianKeys: null,
      heldOutP90Keys: null,
      sharedObservationCount: sharedN,
      trainSampleCount: null,
      note: err instanceof Error ? err.message : String(err),
    });
  }

  const predictFn = affineModel
    ? (f: MinimalIrisFeatures) => predictStandardizedAffine(affineModel!, f)
    : indepModel
      ? (f: MinimalIrisFeatures) => predictIndependentAxis(indepModel!, f)
      : () => ({ x: 0.5, y: 0.5 });

  const blockRepeatabilityRows = blockRepeatability({
    raw: options.raw,
    targets: options.targets,
    uv: uvAll,
    plane,
    predict: predictFn,
  });
  const covariates = driftCovariates(blockRepeatabilityRows);

  const defectHypothesisNotes: string[] = [];
  const indep = estimators.find((e) => e.id === "eye_width_indep_axis");
  const aff = estimators.find((e) => e.id === "eye_width_std_affine");
  const legacy = estimators.find((e) => e.id === "legacy_v1_control");
  if (
    indep?.heldOut.medianPx != null &&
    aff?.heldOut.medianPx != null &&
    indep.heldOut.medianPx + 5 < aff.heldOut.medianPx
  ) {
    defectHypothesisNotes.push(
      "Independent-axis linear beats standardized affine on held-out — cross-axis coupling may hurt.",
    );
  }
  if (
    legacy?.heldOut.medianPx != null &&
    indep?.heldOut.medianPx != null &&
    indep.heldOut.medianPx + 20 < legacy.heldOut.medianPx
  ) {
    defectHypothesisNotes.push(
      "Eye-width standardized independent-axis improves on legacy control median.",
    );
  }
  if (
    blockRepeatabilityRows.some(
      (r) =>
        r.predDeltaPx != null &&
        Math.hypot(r.predDeltaPx.x, r.predDeltaPx.y) > 80,
    )
  ) {
    defectHypothesisNotes.push(
      "Large early→late prediction displacement — investigate head/eyelid covariates.",
    );
  }
  for (const n of covariates.notes) {
    if (n.includes("correlates")) defectHypothesisNotes.push(n);
  }

  const notes = [
    "Task 03.8 stable-gaze experiment — no polynomial expansion, no λ sweep.",
    "Train-only UV standardization; val-* and late/revisit ids never enter fit or norm.",
    "Repeatability uses time-separated early vs late fixation blocks.",
    "Head and eyelid deltas are aggregate covariates only (no adaptive correction).",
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
    estimators,
    blockRepeatability: blockRepeatabilityRows,
    driftCovariates: covariates,
    weakAxisNotes: [],
    defectHypothesisNotes,
    notes,
  };
}

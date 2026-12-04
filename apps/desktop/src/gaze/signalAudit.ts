import { isValidationTargetId, visitOrderMap } from "./auditTargets";
import { extractGazeFeatures } from "./extractFeatures";
import { extractGazeFeaturesV1 } from "./extractFeaturesV1";
import {
  applyModel,
  fitCalibrationModel,
  isFitEligibleTargetId,
} from "./fitCalibration";
import type { FrameSize } from "./frameGeometry";
import { median } from "./linalg";
import {
  evaluateMinimalIrisAffine,
  extractMinimalIris,
  fitMinimalIrisAffine,
  type MinimalIrisVariant,
} from "./minimalIrisAffine";
import {
  axisErrorsFromPredictions,
  pearson,
  perFixationMeans,
} from "./signalStats";
import type {
  CorrelationBlock,
  DriftRow,
  EstimatorCompareRow,
  ProtocolAuditSummary,
  ProtocolPointAudit,
  RejectionCoverageCompare,
  SignalAuditBundle,
  TargetRenderMeasurement,
} from "./signalAuditTypes";
import type {
  CalibrationTarget,
  CollectedSample,
  FaceFeaturesV1,
  GazeFeatureSample,
  PlaneBounds,
} from "./types";

/** Weak |correlation| threshold on the *intended* axis only. */
export const WEAK_CORR_THRESHOLD = 0.3;

/**
 * Normalize a painted target against the **frozen** plane rect (not the live
 * plane). Live plane is recorded only to quantify freeze drift.
 */
export function measureTargetAgainstFrozenPlane(options: {
  frozenPlane: PlaneBounds;
  targetRect: { left: number; top: number; width: number; height: number };
  livePlaneRect?: {
    left: number;
    top: number;
    width: number;
    height: number;
  } | null;
}): TargetRenderMeasurement | null {
  const fp = options.frozenPlane;
  if (!(fp.width > 1) || !(fp.height > 1)) return null;
  const tr = options.targetRect;
  const live = options.livePlaneRect ?? null;
  let planeRectDeltaPx: number | null = null;
  if (live) {
    planeRectDeltaPx = Math.hypot(
      live.left - fp.left,
      live.top - fp.top,
      live.width - fp.width,
      live.height - fp.height,
    );
  }
  return {
    measuredCenterNorm: {
      x: (tr.left + tr.width / 2 - fp.left) / fp.width,
      y: (tr.top + tr.height / 2 - fp.top) / fp.height,
    },
    measuredRectCss: {
      left: tr.left,
      top: tr.top,
      width: tr.width,
      height: tr.height,
    },
    frozenPlaneUsed: { ...fp },
    livePlaneRectCss: live ? { ...live } : null,
    planeRectDeltaPx,
    measurementStatus: "measured",
    acknowledgementKind: "raf_ack",
  };
}

export type RawAuditObservation = {
  targetId: string;
  target: { x: number; y: number };
  revisitOf: string | null;
  displayedAtMs: number;
  settleEndsAtMs: number;
  acceptedAtMs: number;
  featureTimestampMs: number;
  render: TargetRenderMeasurement | null;
  /** Volatile only — never export. */
  face: FaceFeaturesV1;
};

export type PointRejectTally = {
  targetId: string;
  reasons: Record<string, number>;
  rejectCount: number;
};

function toCollected(
  obs: RawAuditObservation,
  features: GazeFeatureSample,
): CollectedSample {
  return {
    targetId: obs.targetId,
    features,
    target: { ...obs.target },
  };
}

function coverage(
  raw: RawAuditObservation[],
  extract: (f: FaceFeaturesV1) => GazeFeatureSample,
  extractor: RejectionCoverageCompare["extractor"],
): RejectionCoverageCompare {
  let accepted = 0;
  let rejected = 0;
  for (const o of raw) {
    const feat = extract(o.face);
    if (feat.validity === "valid" && feat.vector) accepted += 1;
    else rejected += 1;
  }
  return {
    extractor,
    acceptedCount: accepted,
    rejectedCount: rejected,
    acceptRate: raw.length ? accepted / raw.length : 0,
  };
}

function evalAxis(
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

function correlationsFor(
  samples: CollectedSample[],
  channelIndex: number,
  channelName: string,
  intendedAxis: "x" | "y",
): CorrelationBlock {
  const framesX: Array<{
    targetId: string;
    feature: number;
    targetAxis: number;
  }> = [];
  const framesY: Array<{
    targetId: string;
    feature: number;
    targetAxis: number;
  }> = [];
  for (const s of samples) {
    if (!isFitEligibleTargetId(s.targetId) || !s.features.vector) continue;
    const f = s.features.vector[channelIndex]!;
    framesX.push({ targetId: s.targetId, feature: f, targetAxis: s.target.x });
    framesY.push({ targetId: s.targetId, feature: f, targetAxis: s.target.y });
  }
  const fixX = perFixationMeans(framesX);
  const fixY = perFixationMeans(framesY);
  const frameVsTargetX = pearson(
    framesX.map((f) => f.feature),
    framesX.map((f) => f.targetAxis),
  );
  const frameVsTargetY = pearson(
    framesY.map((f) => f.feature),
    framesY.map((f) => f.targetAxis),
  );
  const fixationVsTargetX = pearson(
    fixX.map((f) => f.feature),
    fixX.map((f) => f.targetAxis),
  );
  const fixationVsTargetY = pearson(
    fixY.map((f) => f.feature),
    fixY.map((f) => f.targetAxis),
  );
  const intendedFixationCorr =
    intendedAxis === "x" ? fixationVsTargetX : fixationVsTargetY;
  return {
    channel: channelName,
    intendedAxis,
    frameVsTargetX,
    frameVsTargetY,
    fixationVsTargetX,
    fixationVsTargetY,
    intendedFixationCorr,
    intendedCorrAvailable: intendedFixationCorr != null,
  };
}

/**
 * Aggregate protocol diagnostics (render/timing/rejects). Shared by Task 03.7
 * audit and Task 03.8 stable-gaze so collection regressions stay visible.
 */
export function buildProtocolAudit(options: {
  raw: RawAuditObservation[];
  targets: CalibrationTarget[];
  frozenPlane: PlaneBounds;
  frozenKeyboardPlane: PlaneBounds | null;
  frozenCameraFrame: FrameSize | null;
  rejectTallies: PointRejectTally[];
  settleMs: number;
}): ProtocolAuditSummary {
  const order = visitOrderMap(options.targets);
  const byTarget = new Map<string, RawAuditObservation[]>();
  for (const o of options.raw) {
    const list = byTarget.get(o.targetId) ?? [];
    list.push(o);
    byTarget.set(o.targetId, list);
  }
  // Cumulative tallies already merged by session — index by targetId.
  const rejectMap = new Map(
    options.rejectTallies.map((t) => [t.targetId, t] as const),
  );
  const reasonCounts: Record<string, number> = {};
  for (const t of options.rejectTallies) {
    for (const [r, c] of Object.entries(t.reasons)) {
      reasonCounts[r] = (reasonCounts[r] ?? 0) + c;
    }
  }

  const mismatchPxAll: number[] = [];
  const points: ProtocolPointAudit[] = options.targets.map((t) => {
    const obs = [...(byTarget.get(t.id) ?? [])].sort(
      (a, b) => a.featureTimestampMs - b.featureTimestampMs,
    );
    const tallies = rejectMap.get(t.id);
    let topRejectReason: string | null = null;
    if (tallies) {
      let best = 0;
      for (const [r, c] of Object.entries(tallies.reasons)) {
        if (c > best) {
          best = c;
          topRejectReason = r;
        }
      }
    }
    const first = obs[0] ?? null;
    const render = first?.render ?? null;
    let positionMismatchNorm: number | null = null;
    let positionMismatchPx: number | null = null;
    if (render?.measurementStatus === "measured") {
      const dx = render.measuredCenterNorm.x - t.x;
      const dy = render.measuredCenterNorm.y - t.y;
      positionMismatchNorm = Math.hypot(dx, dy);
      positionMismatchPx = Math.hypot(
        dx * options.frozenPlane.width,
        dy * options.frozenPlane.height,
      );
      mismatchPxAll.push(positionMismatchPx);
    }
    const spacings: number[] = [];
    for (let i = 1; i < obs.length; i += 1) {
      spacings.push(
        obs[i]!.featureTimestampMs - obs[i - 1]!.featureTimestampMs,
      );
    }
    const settleEnds =
      first?.settleEndsAtMs ??
      (first != null ? first.displayedAtMs + options.settleMs : null);
    return {
      targetId: t.id,
      visitOrder: order[t.id] ?? 0,
      intended: { x: t.x, y: t.y },
      measuredCenterNorm: render?.measuredCenterNorm ?? null,
      measurementStatus:
        render?.measurementStatus === "measured" ? "measured" : "missing",
      positionMismatchNorm,
      positionMismatchPx,
      planeRectDeltaPx: render?.planeRectDeltaPx ?? null,
      revisitOf: t.revisitOf ?? null,
      displayedAtMs: first?.displayedAtMs ?? null,
      settleEndsAtMs: settleEnds,
      firstFeatureTimestampMs: first?.featureTimestampMs ?? null,
      firstAcceptedAtMs: first?.acceptedAtMs ?? null,
      featureAfterSettleMs:
        first != null && settleEnds != null
          ? first.featureTimestampMs - settleEnds
          : null,
      featureToAcceptDelayMs:
        first != null
          ? first.acceptedAtMs - first.featureTimestampMs
          : null,
      settleToFirstAcceptMs:
        first != null ? first.acceptedAtMs - first.displayedAtMs : null,
      medianSampleSpacingMs: median(spacings),
      acceptedCount: obs.length,
      rejectCount: tallies?.rejectCount ?? 0,
      topRejectReason,
      acknowledgementKind: render?.acknowledgementKind ?? null,
    };
  });

  const missingMeasurements = points.filter(
    (p) => p.measurementStatus === "missing",
  ).length;
  const planeDeltas = points
    .map((p) => p.planeRectDeltaPx)
    .filter((d): d is number => d != null);
  const maxPlaneDeltaPx = planeDeltas.length ? Math.max(...planeDeltas) : null;

  const notes = [
    "All audit timestamps use one monotonic clock domain (session nowMs / feature timestamp_ms).",
    "Target display acknowledgement is rAF-based — not physical photon presentation.",
    "Collection uses an extractor-independent gate; v1/v2/minimal validity is tallied separately.",
    "Rendered-target centers are normalized against the frozen plane rect, not the live plane.",
    options.frozenCameraFrame
      ? `Camera geometry frozen at ${options.frozenCameraFrame.widthPx}×${options.frozenCameraFrame.heightPx}px.`
      : "Camera frame size was unknown at audit start.",
  ];
  if (missingMeasurements > 0) {
    notes.push(
      `Rendered-target measurement missing for ${missingMeasurements}/${points.length} point(s); protocol cannot claim clean DOM positioning.`,
    );
  }
  if (maxPlaneDeltaPx != null && maxPlaneDeltaPx > 2) {
    notes.push(
      `Live plane drifted from frozen plane (max Δ=${maxPlaneDeltaPx.toFixed(1)} px); mismatch uses frozen rect.`,
    );
  }

  return {
    clockDomain: "monotonic",
    frozenPlane: { ...options.frozenPlane },
    frozenKeyboardPlane: options.frozenKeyboardPlane
      ? { ...options.frozenKeyboardPlane }
      : null,
    frozenCameraFrame: options.frozenCameraFrame
      ? { ...options.frozenCameraFrame }
      : null,
    cameraFreezeEnforced: options.frozenCameraFrame != null,
    points,
    totalAccepted: options.raw.length,
    totalRejected: options.rejectTallies.reduce((s, t) => s + t.rejectCount, 0),
    rejectReasonCounts: reasonCounts,
    medianPositionMismatchPx: median(mismatchPxAll),
    maxPositionMismatchPx: mismatchPxAll.length
      ? Math.max(...mismatchPxAll)
      : null,
    notes,
  };
}

function visitDispersion(
  samples: CollectedSample[],
  model: Parameters<typeof applyModel>[0],
  plane: PlaneBounds,
): number | null {
  if (!samples.length) return null;
  let sx = 0;
  let sy = 0;
  let n = 0;
  const preds: Array<{ x: number; y: number }> = [];
  for (const s of samples) {
    if (!s.features.vector) continue;
    const p = applyModel(model, s.features.vector);
    preds.push(p);
    sx += p.x;
    sy += p.y;
    n += 1;
  }
  if (!n) return null;
  const mx = sx / n;
  const my = sy / n;
  const ds = preds.map((p) =>
    Math.hypot((p.x - mx) * plane.width, (p.y - my) * plane.height),
  );
  return ds.reduce((a, b) => a + b, 0) / ds.length;
}

function driftRows(
  raw: RawAuditObservation[],
  sharedSamples: CollectedSample[],
  plane: PlaneBounds,
  model: Parameters<typeof applyModel>[0] | null,
  visitOrder: Record<string, number>,
): DriftRow[] {
  const byId = new Map<string, RawAuditObservation[]>();
  for (const o of raw) {
    const list = byId.get(o.targetId) ?? [];
    list.push(o);
    byId.set(o.targetId, list);
  }
  const sampleById = new Map<string, CollectedSample[]>();
  for (const s of sharedSamples) {
    const list = sampleById.get(s.targetId) ?? [];
    list.push(s);
    sampleById.set(s.targetId, list);
  }

  const revisits = raw.filter((o) => o.revisitOf);
  const seen = new Set<string>();
  const rows: DriftRow[] = [];

  for (const rev of revisits) {
    if (!rev.revisitOf || seen.has(rev.targetId)) continue;
    seen.add(rev.targetId);
    const firstObs = byId.get(rev.revisitOf)?.[0];
    const revObs = byId.get(rev.targetId)?.[0];
    if (!firstObs || !revObs) continue;
    const gapMs = revObs.acceptedAtMs - firstObs.acceptedAtMs;
    if (gapMs <= 0) continue;

    const firstSamples = sampleById.get(rev.revisitOf) ?? [];
    const revSamples = sampleById.get(rev.targetId) ?? [];

    let predDelta: { x: number; y: number } | null = null;
    let dispFirst: number | null = null;
    let dispRev: number | null = null;
    if (model && firstSamples.length && revSamples.length) {
      const meanPred = (ss: CollectedSample[]) => {
        let sx = 0;
        let sy = 0;
        let n = 0;
        for (const s of ss) {
          if (!s.features.vector) continue;
          const p = applyModel(model, s.features.vector);
          sx += p.x;
          sy += p.y;
          n += 1;
        }
        return n ? { x: sx / n, y: sy / n } : null;
      };
      const a = meanPred(firstSamples);
      const b = meanPred(revSamples);
      if (a && b) {
        predDelta = {
          x: (b.x - a.x) * plane.width,
          y: (b.y - a.y) * plane.height,
        };
      }
      dispFirst = visitDispersion(firstSamples, model, plane);
      dispRev = visitDispersion(revSamples, model, plane);
    }

    const meanFeat = (ss: CollectedSample[], idx: number) => {
      const vals = ss
        .map((s) => s.features.vector?.[idx])
        .filter((v): v is number => v != null && Number.isFinite(v));
      return vals.length
        ? vals.reduce((a, b) => a + b, 0) / vals.length
        : null;
    };
    const u0 = meanFeat(firstSamples, 4);
    const v0 = meanFeat(firstSamples, 5);
    const u1 = meanFeat(revSamples, 4);
    const v1 = meanFeat(revSamples, 5);
    const refDisp = Math.max(dispFirst ?? 0, dispRev ?? 0);

    rows.push({
      locationKey: `${rev.target.x.toFixed(2)},${rev.target.y.toFixed(2)}`,
      firstTargetId: rev.revisitOf,
      revisitTargetId: rev.targetId,
      firstVisitOrder: visitOrder[rev.revisitOf] ?? 0,
      revisitVisitOrder: visitOrder[rev.targetId] ?? 0,
      gapMs,
      predDeltaPx: predDelta,
      featureDelta:
        u0 != null && v0 != null && u1 != null && v1 != null
          ? { meanIrisU: u1 - u0, meanIrisV: v1 - v0 }
          : null,
      withinVisitDispersionFirstPx: dispFirst,
      withinVisitDispersionRevisitPx: dispRev,
      note:
        predDelta != null &&
        Math.hypot(predDelta.x, predDelta.y) > refDisp * 2 + 5
          ? "Revisit shift exceeds within-visit dispersion — possible temporal drift / protocol issue."
          : "Revisit vs first-visit comparison (fit/norm never see revisit ids).",
    });
  }
  return rows;
}

function estimatorRow(options: {
  id: string;
  label: string;
  extractor: EstimatorCompareRow["extractor"];
  regression: EstimatorCompareRow["regression"];
  minimalVariant?: MinimalIrisVariant;
  heldOut: ReturnType<typeof evalAxis>;
  baseline: ReturnType<typeof baselineAxis>;
  meanKeyWidthPx?: number | null;
  sharedObservationCount: number;
  note: string;
}): EstimatorCompareRow {
  const k = keysFrom(
    options.heldOut.medianPx,
    options.heldOut.p90Px,
    options.meanKeyWidthPx,
  );
  return {
    id: options.id,
    label: options.label,
    extractor: options.extractor,
    regression: options.regression,
    minimalVariant: options.minimalVariant,
    heldOut: options.heldOut,
    baselineCenter: options.baseline,
    heldOutMedianKeys: k.med,
    heldOutP90Keys: k.p90,
    sharedObservationCount: options.sharedObservationCount,
    note: options.note,
  };
}

/**
 * Analyze a completed audit collection.
 * Caller must clear `raw` after this returns (session does so).
 */
export function analyzeSignalAudit(options: {
  raw: RawAuditObservation[];
  targets: CalibrationTarget[];
  frozenPlane: PlaneBounds;
  frozenKeyboardPlane?: PlaneBounds | null;
  frozenCameraFrame: FrameSize | null;
  rejectTallies: PointRejectTally[];
  auditSeed: number;
  meanKeyWidthPx?: number | null;
  settleMs?: number;
  dataSource: SignalAuditBundle["dataSource"];
  nowMs?: number;
}): SignalAuditBundle {
  const frame = options.frozenCameraFrame;
  const settleMs = options.settleMs ?? 600;
  const extractV2 = (f: FaceFeaturesV1) => extractGazeFeatures(f, { frame });
  const extractV1 = (f: FaceFeaturesV1) => extractGazeFeaturesV1(f);
  const uvEyelid = options.raw.map((o) =>
    extractMinimalIris(o.face, "eyelid_v", frame),
  );
  const uvWidth = options.raw.map((o) =>
    extractMinimalIris(o.face, "eye_width_v", frame),
  );

  const v1cov = coverage(options.raw, extractV1, "v1");
  const v2cov = coverage(options.raw, extractV2, "v2");
  const minLidCov: RejectionCoverageCompare = {
    extractor: "minimal_iris_eyelid_v",
    acceptedCount: uvEyelid.filter(Boolean).length,
    rejectedCount: options.raw.length - uvEyelid.filter(Boolean).length,
    acceptRate: options.raw.length
      ? uvEyelid.filter(Boolean).length / options.raw.length
      : 0,
  };
  const minWidthCov: RejectionCoverageCompare = {
    extractor: "minimal_iris_eye_width_v",
    acceptedCount: uvWidth.filter(Boolean).length,
    rejectedCount: options.raw.length - uvWidth.filter(Boolean).length,
    acceptRate: options.raw.length
      ? uvWidth.filter(Boolean).length / options.raw.length
      : 0,
  };

  // Shared indices: valid for v1, v2, AND both minimal variants.
  const sharedIdx: number[] = [];
  for (let i = 0; i < options.raw.length; i += 1) {
    const a = extractV1(options.raw[i]!.face);
    const b = extractV2(options.raw[i]!.face);
    if (
      a.validity === "valid" &&
      a.vector &&
      b.validity === "valid" &&
      b.vector &&
      uvEyelid[i] &&
      uvWidth[i]
    ) {
      sharedIdx.push(i);
    }
  }

  const v1Shared = sharedIdx.map((i) =>
    toCollected(options.raw[i]!, extractV1(options.raw[i]!.face)),
  );
  const v2Shared = sharedIdx.map((i) =>
    toCollected(options.raw[i]!, extractV2(options.raw[i]!.face)),
  );
  const sharedCount = sharedIdx.length;

  const plane = options.frozenPlane;
  const valFilter = (id: string) => isValidationTargetId(id);
  const estimators: EstimatorCompareRow[] = [];
  const sharedN = sharedCount;

  const pushErr = (
    id: string,
    label: string,
    extractor: EstimatorCompareRow["extractor"],
    regression: EstimatorCompareRow["regression"],
    err: unknown,
    minimalVariant?: MinimalIrisVariant,
  ) => {
    estimators.push(
      estimatorRow({
        id,
        label,
        extractor,
        regression,
        minimalVariant,
        heldOut: axisErrorsFromPredictions([]),
        baseline: axisErrorsFromPredictions([]),
        sharedObservationCount: sharedN,
        note: err instanceof Error ? err.message : String(err),
      }),
    );
  };

  try {
    const legacy = fitCalibrationModel(v1Shared, {
      basisKind: "polynomial",
      ridgeLambda: 0.08,
      featureSubset: "combined",
      skipFeatureNorm: true,
    });
    estimators.push(
      estimatorRow({
        id: "v1_legacy_pipeline",
        label: "Legacy v1 extract + legacy regression (no featureNorm)",
        extractor: "v1",
        regression: "legacy_no_norm_poly",
        heldOut: evalAxis(legacy, v1Shared, plane, valFilter),
        baseline: baselineAxis(v1Shared, plane, valFilter),
        meanKeyWidthPx: options.meanKeyWidthPx,
        sharedObservationCount: sharedN,
        note: "Full pre–03.6 pipeline on shared observation set.",
      }),
    );
  } catch (err) {
    pushErr(
      "v1_legacy_pipeline",
      "Legacy v1 extract + legacy regression (no featureNorm)",
      "v1",
      "legacy_no_norm_poly",
      err,
    );
  }

  const sameCfg = {
    basisKind: "polynomial" as const,
    ridgeLambda: 0.08,
    featureSubset: "combined" as const,
    skipFeatureNorm: false,
  };
  try {
    const m1 = fitCalibrationModel(v1Shared, sameCfg);
    estimators.push(
      estimatorRow({
        id: "v1_features_v2_regression",
        label: "v1 features + v2 regression (norm + poly λ0.08)",
        extractor: "v1",
        regression: "v2_norm_poly",
        heldOut: evalAxis(m1, v1Shared, plane, valFilter),
        baseline: baselineAxis(v1Shared, plane, valFilter),
        meanKeyWidthPx: options.meanKeyWidthPx,
        sharedObservationCount: sharedN,
        note: "Same regression + identical shared obs as v2 path.",
      }),
    );
  } catch (err) {
    pushErr(
      "v1_features_v2_regression",
      "v1 features + v2 regression (norm + poly λ0.08)",
      "v1",
      "v2_norm_poly",
      err,
    );
  }

  let v2Model: ReturnType<typeof fitCalibrationModel> | null = null;
  try {
    v2Model = fitCalibrationModel(v2Shared, sameCfg);
    estimators.push(
      estimatorRow({
        id: "v2_features_v2_regression",
        label: "v2 features + v2 regression (norm + poly λ0.08)",
        extractor: "v2",
        regression: "v2_norm_poly",
        heldOut: evalAxis(v2Model, v2Shared, plane, valFilter),
        baseline: baselineAxis(v2Shared, plane, valFilter),
        meanKeyWidthPx: options.meanKeyWidthPx,
        sharedObservationCount: sharedN,
        note: "Current Task 03.6 path on shared observations.",
      }),
    );
  } catch (err) {
    pushErr(
      "v2_features_v2_regression",
      "v2 features + v2 regression (norm + poly λ0.08)",
      "v2",
      "v2_norm_poly",
      err,
    );
  }

  for (const variant of ["eyelid_v", "eye_width_v"] as const) {
    const uvAll = variant === "eyelid_v" ? uvEyelid : uvWidth;
    const uvShared = sharedIdx.map((i) => uvAll[i]!);
    const samplesShared = sharedIdx.map((i) => {
      const o = options.raw[i]!;
      const f = uvAll[i]!;
      return {
        targetId: o.targetId,
        target: { ...o.target },
        features: {
          timestamp_ms: o.featureTimestampMs,
          validity: "valid" as const,
          vector: [f.u, f.v, 0, 0, f.u, f.v, 0, 0, 0, 0, 0, 0, 0, 0],
          leftIris: null,
          rightIris: null,
          notes: [f.note],
        },
      };
    });
    try {
      const model = fitMinimalIrisAffine({
        samples: samplesShared,
        uv: uvShared,
        variant,
      });
      const held = evaluateMinimalIrisAffine({
        model,
        samples: samplesShared,
        uv: uvShared,
        evalTargetFilter: valFilter,
        calibrationPlane: plane,
      });
      const heldAxis = {
        medianAbsDxPx: held.heldOutMedianAbsDxPx,
        medianAbsDyPx: held.heldOutMedianAbsDyPx,
        signedBiasDxPx: held.signedBiasDxPx,
        signedBiasDyPx: held.signedBiasDyPx,
        medianPx: held.heldOutMedianPx,
        p90Px: held.heldOutP90Px,
        n: samplesShared.filter((s) => valFilter(s.targetId)).length,
      };
      estimators.push(
        estimatorRow({
          id: `minimal_iris_${variant}`,
          label:
            variant === "eyelid_v"
              ? "Minimal iris affine (eyelid vertical scale)"
              : "Minimal iris affine (eye-width vertical scale)",
          extractor: "minimal_iris",
          regression: "minimal_affine",
          minimalVariant: variant,
          heldOut: heldAxis,
          baseline: baselineAxis(samplesShared, plane, valFilter),
          meanKeyWidthPx: options.meanKeyWidthPx,
          sharedObservationCount: sharedN,
          note: held.note,
        }),
      );
    } catch (err) {
      pushErr(
        `minimal_iris_${variant}`,
        `Minimal iris affine (${variant})`,
        "minimal_iris",
        "minimal_affine",
        err,
        variant,
      );
    }
  }

  const correlations: CorrelationBlock[] = [
    correlationsFor(v2Shared, 4, "v2_mean_iris_u", "x"),
    correlationsFor(v2Shared, 5, "v2_mean_iris_v", "y"),
    correlationsFor(v1Shared, 4, "v1_mean_iris_u", "x"),
    correlationsFor(v1Shared, 5, "v1_mean_iris_v", "y"),
  ];
  // Minimal iris u/v on shared set (channel 0/1 in synthetic vector, or 4/5 mean).
  const minSharedSamples = sharedIdx.map((i) => {
    const o = options.raw[i]!;
    const f = uvWidth[i]!;
    return {
      targetId: o.targetId,
      target: { ...o.target },
      features: {
        timestamp_ms: o.featureTimestampMs,
        validity: "valid" as const,
        vector: [f.u, f.v, 0, 0, f.u, f.v, 0, 0, 0, 0, 0, 0, 0, 0],
        leftIris: null,
        rightIris: null,
        notes: [],
      },
    };
  });
  correlations.push(
    correlationsFor(minSharedSamples, 4, "minimal_eye_width_u", "x"),
    correlationsFor(minSharedSamples, 5, "minimal_eye_width_v", "y"),
  );

  const weakAxisNotes: string[] = [];
  for (const c of correlations) {
    if (!c.intendedCorrAvailable) {
      weakAxisNotes.push(
        `Intended-axis correlation unavailable for ${c.channel} (${c.intendedAxis}).`,
      );
      continue;
    }
    const r = c.intendedFixationCorr!;
    if (Math.abs(r) < WEAK_CORR_THRESHOLD) {
      weakAxisNotes.push(
        `Weak intended-axis fixation corr for ${c.channel}→${c.intendedAxis}: r=${r.toFixed(2)} (threshold ${WEAK_CORR_THRESHOLD}).`,
      );
    }
  }

  const visitOrder = visitOrderMap(options.targets);
  const protocol = buildProtocolAudit({
    raw: options.raw,
    targets: options.targets,
    frozenPlane: options.frozenPlane,
    frozenKeyboardPlane: options.frozenKeyboardPlane ?? null,
    frozenCameraFrame: options.frozenCameraFrame,
    rejectTallies: options.rejectTallies,
    settleMs,
  });

  const drift = driftRows(
    options.raw,
    v2Shared,
    plane,
    v2Model,
    visitOrder,
  );

  const defectHypothesisNotes: string[] = [];
  if (
    protocol.points.some(
      (p) => p.featureAfterSettleMs != null && p.featureAfterSettleMs < 0,
    )
  ) {
    defectHypothesisNotes.push(
      "Protocol suspect: feature timestamp before settle end.",
    );
  }
  if (
    protocol.medianPositionMismatchPx != null &&
    protocol.medianPositionMismatchPx > 8
  ) {
    defectHypothesisNotes.push(
      `Protocol suspect: median rendered-target mismatch ${protocol.medianPositionMismatchPx.toFixed(1)} px vs intended.`,
    );
  }
  if (protocol.points.some((p) => p.measurementStatus === "missing")) {
    defectHypothesisNotes.push(
      "Protocol suspect: one or more points lack rendered-target measurements; no clean protocol claim.",
    );
  }
  if (!protocol.cameraFreezeEnforced) {
    defectHypothesisNotes.push(
      "Protocol suspect: camera frame not frozen.",
    );
  }
  if (protocol.totalRejected > protocol.totalAccepted) {
    defectHypothesisNotes.push(
      "Protocol suspect: rejects exceed accepts.",
    );
  }
  for (const d of drift) {
    if (d.note.includes("temporal drift")) {
      defectHypothesisNotes.push(
        `Protocol/drift suspect at ${d.locationKey}: ${d.note}`,
      );
    }
  }
  const v1row = estimators.find((e) => e.id === "v1_features_v2_regression");
  const v2row = estimators.find((e) => e.id === "v2_features_v2_regression");
  if (
    v1row?.heldOut.medianPx != null &&
    v2row?.heldOut.medianPx != null &&
    v1row.heldOut.medianPx > 80 &&
    v2row.heldOut.medianPx > 80 &&
    Math.abs(v1row.heldOut.medianPx - v2row.heldOut.medianPx) < 20
  ) {
    defectHypothesisNotes.push(
      "Landmark suspect: v1 and v2 features both weak under the same regression on shared observations.",
    );
  }

  const eyelid = estimators.find((e) => e.id === "minimal_iris_eyelid_v");
  const widthV = estimators.find((e) => e.id === "minimal_iris_eye_width_v");
  if (
    eyelid?.heldOut.medianAbsDyPx != null &&
    widthV?.heldOut.medianAbsDyPx != null &&
    widthV.heldOut.medianAbsDyPx + 10 < eyelid.heldOut.medianAbsDyPx
  ) {
    defectHypothesisNotes.push(
      "Vertical scale suspect: eye-width-normalized minimal iris beats eyelid scaling on |Δy|.",
    );
  }

  return {
    schema_version: 1,
    created_at_ms: options.nowMs ?? Date.now(),
    dataSource: options.dataSource,
    auditSeed: options.auditSeed,
    collectionGate: "extractor_independent",
    visitOrder,
    protocol,
    correlations,
    estimators,
    rejectionCoverage: [v1cov, v2cov, minLidCov, minWidthCov],
    drift,
    weakAxisNotes,
    defectHypothesisNotes,
    notes: [
      "Task 03.7 signal audit — not a λ sweep; not Task 04.",
      `Audit seed ${options.auditSeed} (recorded for reproducibility).`,
      "Fit/norm exclude val-* and revisit-*.",
      `All estimator compare rows use the same shared observation set (n=${sharedN}).`,
      "Rejection coverage is independent of the shared compare set.",
      "Raw FaceFeatures are volatile and must be cleared after analysis.",
      ...protocol.notes,
    ],
  };
}

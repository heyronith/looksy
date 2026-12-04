import { isValidationTargetId } from "./auditTargets";
import { extractGazeFeatures } from "./extractFeatures";
import { extractGazeFeaturesV1 } from "./extractFeaturesV1";
import {
  applyModel,
  fitCalibrationModel,
  isFitEligibleTargetId,
} from "./fitCalibration";
import type { FrameSize } from "./frameGeometry";
import {
  evaluateMinimalIrisAffine,
  extractMinimalIris,
  fitMinimalIrisAffine,
  type MinimalIrisFeatures,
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
} from "./signalAuditTypes";
import type {
  CalibrationTarget,
  CollectedSample,
  FaceFeaturesV1,
  GazeFeatureSample,
  PlaneBounds,
} from "./types";

/** Weak |correlation| threshold (heuristic — not optical-gaze proof). */
export const WEAK_CORR_THRESHOLD = 0.3;

export type RawAuditObservation = {
  targetId: string;
  target: { x: number; y: number };
  revisitOf: string | null;
  /** Monotonic display timestamp. */
  displayedAtMs: number;
  /** Monotonic accept timestamp (session clock). */
  acceptedAtMs: number;
  /** Feature timestamp_ms from the frame (same monotonic domain). */
  featureTimestampMs: number;
  /** Volatile only — never export. */
  face: FaceFeaturesV1;
  rejectReasonBeforeAccept?: string;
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
): RejectionCoverageCompare & { samples: CollectedSample[] } {
  const samples: CollectedSample[] = [];
  let accepted = 0;
  let rejected = 0;
  for (const o of raw) {
    const feat = extract(o.face);
    if (feat.validity === "valid" && feat.vector) {
      accepted += 1;
      samples.push(toCollected(o, feat));
    } else {
      rejected += 1;
    }
  }
  return {
    extractor: "v2",
    acceptedCount: accepted,
    rejectedCount: rejected,
    acceptRate: raw.length ? accepted / raw.length : 0,
    samples,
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
): CorrelationBlock {
  const frames: Array<{
    targetId: string;
    feature: number;
    targetAxis: number;
    axis: "x" | "y";
  }> = [];
  for (const s of samples) {
    if (!isFitEligibleTargetId(s.targetId) || !s.features.vector) continue;
    const f = s.features.vector[channelIndex]!;
    frames.push({
      targetId: s.targetId,
      feature: f,
      targetAxis: s.target.x,
      axis: "x",
    });
    frames.push({
      targetId: s.targetId,
      feature: f,
      targetAxis: s.target.y,
      axis: "y",
    });
  }
  const fx = frames.filter((f) => f.axis === "x");
  const fy = frames.filter((f) => f.axis === "y");
  const fixX = perFixationMeans(fx);
  const fixY = perFixationMeans(fy);
  return {
    channel: channelName,
    frameVsTargetX: pearson(
      fx.map((f) => f.feature),
      fx.map((f) => f.targetAxis),
    ),
    frameVsTargetY: pearson(
      fy.map((f) => f.feature),
      fy.map((f) => f.targetAxis),
    ),
    fixationVsTargetX: pearson(
      fixX.map((f) => f.feature),
      fixX.map((f) => f.targetAxis),
    ),
    fixationVsTargetY: pearson(
      fixY.map((f) => f.feature),
      fixY.map((f) => f.targetAxis),
    ),
  };
}

function buildProtocol(options: {
  raw: RawAuditObservation[];
  targets: CalibrationTarget[];
  frozenPlane: PlaneBounds;
  frozenCameraFrame: FrameSize | null;
  rejectTallies: PointRejectTally[];
}): ProtocolAuditSummary {
  const byTarget = new Map<string, RawAuditObservation[]>();
  for (const o of options.raw) {
    const list = byTarget.get(o.targetId) ?? [];
    list.push(o);
    byTarget.set(o.targetId, list);
  }
  const rejectMap = new Map(
    options.rejectTallies.map((t) => [t.targetId, t] as const),
  );
  const reasonCounts: Record<string, number> = {};
  for (const t of options.rejectTallies) {
    for (const [r, c] of Object.entries(t.reasons)) {
      reasonCounts[r] = (reasonCounts[r] ?? 0) + c;
    }
  }
  const points: ProtocolPointAudit[] = options.targets.map((t) => {
    const obs = byTarget.get(t.id) ?? [];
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
    const settleToFirst =
      first != null ? first.acceptedAtMs - first.displayedAtMs : null;
    return {
      targetId: t.id,
      x: t.x,
      y: t.y,
      revisitOf: t.revisitOf ?? null,
      displayedAtMs: first?.displayedAtMs ?? null,
      firstAcceptedAtMs: first?.acceptedAtMs ?? null,
      settleToFirstAcceptMs: settleToFirst,
      acceptedCount: obs.length,
      rejectCount: tallies?.rejectCount ?? 0,
      topRejectReason,
    };
  });
  const notes = [
    "All audit timestamps use one monotonic clock domain (session nowMs / feature timestamp_ms).",
    "Do not mix Date.now() into settle/accept gaps.",
    options.frozenCameraFrame
      ? `Camera geometry frozen at ${options.frozenCameraFrame.widthPx}×${options.frozenCameraFrame.heightPx}px.`
      : "Camera frame size was unknown at audit start — aspect-isotropic geometry unavailable.",
  ];
  return {
    clockDomain: "monotonic",
    frozenPlane: { ...options.frozenPlane },
    frozenCameraFrame: options.frozenCameraFrame
      ? { ...options.frozenCameraFrame }
      : null,
    cameraFreezeEnforced: options.frozenCameraFrame != null,
    points,
    totalAccepted: options.raw.length,
    totalRejected: options.rejectTallies.reduce((s, t) => s + t.rejectCount, 0),
    rejectReasonCounts: reasonCounts,
    notes,
  };
}

function driftRows(
  raw: RawAuditObservation[],
  v2Samples: CollectedSample[],
  plane: PlaneBounds,
  model: Parameters<typeof applyModel>[0] | null,
): DriftRow[] {
  const byId = new Map<string, RawAuditObservation[]>();
  for (const o of raw) {
    const list = byId.get(o.targetId) ?? [];
    list.push(o);
    byId.set(o.targetId, list);
  }
  const sampleById = new Map<string, CollectedSample[]>();
  for (const s of v2Samples) {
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

    const firstSamples = sampleById.get(rev.revisitOf) ?? [];
    const revSamples = sampleById.get(rev.targetId) ?? [];

    let predDelta: { x: number; y: number } | null = null;
    let within: number | null = null;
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
      const dispersions: number[] = [];
      for (const s of firstSamples) {
        if (!s.features.vector || !a) continue;
        const p = applyModel(model, s.features.vector);
        dispersions.push(
          Math.hypot((p.x - a.x) * plane.width, (p.y - a.y) * plane.height),
        );
      }
      within =
        dispersions.length > 0
          ? dispersions.reduce((s, e) => s + e, 0) / dispersions.length
          : null;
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

    rows.push({
      locationKey: `${rev.target.x.toFixed(2)},${rev.target.y.toFixed(2)}`,
      firstTargetId: rev.revisitOf,
      revisitTargetId: rev.targetId,
      gapMs: revObs.acceptedAtMs - firstObs.acceptedAtMs,
      predDeltaPx: predDelta,
      featureDelta:
        u0 != null && v0 != null && u1 != null && v1 != null
          ? { meanIrisU: u1 - u0, meanIrisV: v1 - v0 }
          : null,
      withinVisitDispersionPx: within,
      note:
        within != null &&
        predDelta != null &&
        Math.hypot(predDelta.x, predDelta.y) > within * 2 + 5
          ? "Revisit shift exceeds within-visit dispersion — possible temporal drift / protocol issue."
          : "Revisit vs first-visit comparison (fit targets excluded from this probe's labels).",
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
  acceptedCount: number;
  rejectedCount: number;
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
    acceptedCount: options.acceptedCount,
    rejectedCount: options.rejectedCount,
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
  frozenCameraFrame: FrameSize | null;
  rejectTallies: PointRejectTally[];
  auditSeed: number;
  meanKeyWidthPx?: number | null;
  dataSource: SignalAuditBundle["dataSource"];
  nowMs?: number;
}): SignalAuditBundle {
  const frame = options.frozenCameraFrame;
  const extractV2 = (f: FaceFeaturesV1) =>
    extractGazeFeatures(f, { frame });
  const extractV1 = (f: FaceFeaturesV1) => extractGazeFeaturesV1(f);

  const v2cov = coverage(options.raw, extractV2);
  v2cov.extractor = "v2";
  const v1cov = coverage(options.raw, extractV1);
  v1cov.extractor = "v1";

  // Shared index set: frames accepted by BOTH extractors (identical obs compare).
  const bothIdx: number[] = [];
  for (let i = 0; i < options.raw.length; i += 1) {
    const a = extractV1(options.raw[i]!.face);
    const b = extractV2(options.raw[i]!.face);
    if (
      a.validity === "valid" &&
      a.vector &&
      b.validity === "valid" &&
      b.vector
    ) {
      bothIdx.push(i);
    }
  }
  const v1Shared = bothIdx.map((i) =>
    toCollected(options.raw[i]!, extractV1(options.raw[i]!.face)),
  );
  const v2Shared = bothIdx.map((i) =>
    toCollected(options.raw[i]!, extractV2(options.raw[i]!.face)),
  );

  const plane = options.frozenPlane;
  const valFilter = (id: string) => isValidationTargetId(id);
  const estimators: EstimatorCompareRow[] = [];

  // 1) Complete legacy v1 pipeline (features + no-norm poly ridge).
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
        acceptedCount: v1cov.acceptedCount,
        rejectedCount: v1cov.rejectedCount,
        note: "Full pre–03.6 pipeline reproduction.",
      }),
    );
  } catch (err) {
    estimators.push(
      estimatorRow({
        id: "v1_legacy_pipeline",
        label: "Legacy v1 extract + legacy regression (no featureNorm)",
        extractor: "v1",
        regression: "legacy_no_norm_poly",
        heldOut: axisErrorsFromPredictions([]),
        baseline: axisErrorsFromPredictions([]),
        acceptedCount: v1cov.acceptedCount,
        rejectedCount: v1cov.rejectedCount,
        note: err instanceof Error ? err.message : String(err),
      }),
    );
  }

  // 2) Same regression config: v1 features vs v2 features (isolate feature change).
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
        acceptedCount: bothIdx.length,
        rejectedCount: options.raw.length - bothIdx.length,
        note: "Same regression as v2 path — feature representation isolated.",
      }),
    );
  } catch (err) {
    estimators.push(
      estimatorRow({
        id: "v1_features_v2_regression",
        label: "v1 features + v2 regression (norm + poly λ0.08)",
        extractor: "v1",
        regression: "v2_norm_poly",
        heldOut: axisErrorsFromPredictions([]),
        baseline: axisErrorsFromPredictions([]),
        acceptedCount: bothIdx.length,
        rejectedCount: options.raw.length - bothIdx.length,
        note: err instanceof Error ? err.message : String(err),
      }),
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
        acceptedCount: bothIdx.length,
        rejectedCount: options.raw.length - bothIdx.length,
        note: "Current Task 03.6 feature + regression path on shared observations.",
      }),
    );
  } catch (err) {
    estimators.push(
      estimatorRow({
        id: "v2_features_v2_regression",
        label: "v2 features + v2 regression (norm + poly λ0.08)",
        extractor: "v2",
        regression: "v2_norm_poly",
        heldOut: axisErrorsFromPredictions([]),
        baseline: axisErrorsFromPredictions([]),
        acceptedCount: bothIdx.length,
        rejectedCount: options.raw.length - bothIdx.length,
        note: err instanceof Error ? err.message : String(err),
      }),
    );
  }

  // 3) Minimal iris affine variants (eyelid v vs eye-width v).
  for (const variant of ["eyelid_v", "eye_width_v"] as const) {
    const uv: Array<MinimalIrisFeatures | null> = options.raw.map((o) =>
      extractMinimalIris(o.face, variant, frame),
    );
    // Align collected samples 1:1 with raw for eval helpers.
    const aligned: CollectedSample[] = options.raw.map((o, i) => {
      const f = uv[i];
      return {
        targetId: o.targetId,
        target: { ...o.target },
        features: {
          timestamp_ms: o.featureTimestampMs,
          validity: f ? "valid" : "degenerate_eye",
          vector: f ? [f.u, f.v, 0, 0, f.u, f.v, 0, 0, 0, 0, 0, 0, 0, 0] : null,
          leftIris: null,
          rightIris: null,
          notes: f ? [f.note] : [],
        },
      };
    });
    try {
      const model = fitMinimalIrisAffine({
        samples: aligned,
        uv,
        variant,
      });
      const held = evaluateMinimalIrisAffine({
        model,
        samples: aligned,
        uv,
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
        n: aligned.filter((s) => valFilter(s.targetId) && s.features.vector)
          .length,
      };
      const base = baselineAxis(aligned, plane, valFilter);
      const accepted = uv.filter((u) => u != null).length;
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
          baseline: base,
          meanKeyWidthPx: options.meanKeyWidthPx,
          acceptedCount: accepted,
          rejectedCount: options.raw.length - accepted,
          note: held.note,
        }),
      );
    } catch (err) {
      estimators.push(
        estimatorRow({
          id: `minimal_iris_${variant}`,
          label: `Minimal iris affine (${variant})`,
          extractor: "minimal_iris",
          regression: "minimal_affine",
          minimalVariant: variant,
          heldOut: axisErrorsFromPredictions([]),
          baseline: axisErrorsFromPredictions([]),
          acceptedCount: 0,
          rejectedCount: options.raw.length,
          note: err instanceof Error ? err.message : String(err),
        }),
      );
    }
  }

  const correlations: CorrelationBlock[] = [
    correlationsFor(v2Shared, 4, "v2_mean_iris_u"),
    correlationsFor(v2Shared, 5, "v2_mean_iris_v"),
    correlationsFor(v1Shared, 4, "v1_mean_iris_u"),
    correlationsFor(v1Shared, 5, "v1_mean_iris_v"),
  ];

  const weakAxisNotes: string[] = [];
  for (const c of correlations) {
    const hx = c.fixationVsTargetX;
    const vy = c.fixationVsTargetY;
    if (hx != null && Math.abs(hx) < WEAK_CORR_THRESHOLD) {
      weakAxisNotes.push(
        `Weak horizontal fixation corr for ${c.channel}: r=${hx.toFixed(2)} (threshold ${WEAK_CORR_THRESHOLD}).`,
      );
    }
    if (vy != null && Math.abs(vy) < WEAK_CORR_THRESHOLD) {
      weakAxisNotes.push(
        `Weak vertical fixation corr for ${c.channel}: r=${vy.toFixed(2)} (threshold ${WEAK_CORR_THRESHOLD}).`,
      );
    }
  }

  const protocol = buildProtocol({
    raw: options.raw,
    targets: options.targets,
    frozenPlane: options.frozenPlane,
    frozenCameraFrame: options.frozenCameraFrame,
    rejectTallies: options.rejectTallies,
  });

  const drift = driftRows(options.raw, v2Shared, plane, v2Model);

  const defectHypothesisNotes: string[] = [];
  const skew = protocol.points.filter(
    (p) =>
      p.settleToFirstAcceptMs != null && p.settleToFirstAcceptMs < 0,
  );
  if (skew.length) {
    defectHypothesisNotes.push(
      "Protocol suspect: negative settle→accept gaps (clock / display ordering).",
    );
  }
  if (!protocol.cameraFreezeEnforced) {
    defectHypothesisNotes.push(
      "Protocol suspect: camera frame not frozen — aspect geometry may be inconsistent.",
    );
  }
  if (protocol.totalRejected > protocol.totalAccepted) {
    defectHypothesisNotes.push(
      "Protocol suspect: rejects exceed accepts — check settle/spacing/fixation thresholds.",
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
      "Landmark suspect: v1 and v2 features both weak under the same regression — feature-schema change alone may not explain failure.",
    );
  }
  if (weakAxisNotes.length && defectHypothesisNotes.every((n) => !n.includes("Protocol suspect"))) {
    defectHypothesisNotes.push(
      "Landmark suspect: weak axis correlations under an otherwise clean protocol checklist.",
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
      "Vertical scale suspect: eye-width-normalized minimal iris beats eyelid scaling on |Δy| — eyelid opening may corrupt vertical gaze estimates.",
    );
  }

  return {
    schema_version: 1,
    created_at_ms: options.nowMs ?? Date.now(),
    dataSource: options.dataSource,
    auditSeed: options.auditSeed,
    protocol,
    correlations,
    estimators,
    rejectionCoverage: [
      {
        extractor: "v1",
        acceptedCount: v1cov.acceptedCount,
        rejectedCount: v1cov.rejectedCount,
        acceptRate: v1cov.acceptRate,
      },
      {
        extractor: "v2",
        acceptedCount: v2cov.acceptedCount,
        rejectedCount: v2cov.rejectedCount,
        acceptRate: v2cov.acceptRate,
      },
    ],
    drift,
    weakAxisNotes,
    defectHypothesisNotes,
    notes: [
      "Task 03.7 signal audit — not a λ sweep; not Task 04.",
      "Fit/norm exclude val-* and revisit-*.",
      "Estimator rows labeled v1_features_v2_regression vs v2_features_v2_regression use identical accepted observation indices.",
      "Rejection coverage is reported separately from shared-observation estimator compares.",
      "Raw FaceFeatures are volatile and must be cleared after analysis.",
      ...protocol.notes,
    ],
  };
}

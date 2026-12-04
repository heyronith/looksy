import type {
  AccuracyReport,
  DiagnosticBundle,
  FeatureAblationRow,
  GeometryHypothesisResult,
  ModelCompareRow,
  PerTargetErrorSummary,
  SelectedCandidate,
  SmoothingProbe,
  TargetGroupedCvSummary,
} from "./types";

/** Aggregate per-target stats for export — no sample-level predictions. */
export type PerTargetExportSummary = {
  targetId: string;
  target: { x: number; y: number };
  n: number;
  meanPred: { x: number; y: number };
  medianErrorNorm: number | null;
  medianErrorPx: number | null;
  biasNorm: { x: number; y: number };
  biasPx: { x: number; y: number };
  dispersionNorm: { x: number; y: number };
};

export type DiagnosticExportBundle = {
  schema_version: 1;
  created_at_ms: number;
  dataSource: DiagnosticBundle["dataSource"];
  featureSchemaVersion: number;
  fitConfig: DiagnosticBundle["fitConfig"];
  selectedCandidate: SelectedCandidate | null;
  perTarget: PerTargetExportSummary[];
  geometryHypotheses: GeometryHypothesisResult[];
  modelCompare: ModelCompareRow[];
  featureAblation: FeatureAblationRow[];
  targetGroupedCv: TargetGroupedCvSummary | null;
  smoothing: SmoothingProbe | null;
  primaryMedianPx: number | null;
  notes: string[];
};

/**
 * Opt-in privacy-preserving export: aggregate calibration statistics only.
 * Never includes video, raw landmarks, feature vectors, or sample-level
 * predicted gaze coordinates (`predictions`).
 */
export type DiagnosticExportV1 = {
  schema_version: 1;
  exported_at_ms: number;
  privacy: {
    includes_video: false;
    includes_raw_landmarks: false;
    includes_feature_vectors: false;
    includes_sample_predictions: false;
    note: string;
  };
  accuracy: AccuracyReport | null;
  diagnostics: DiagnosticExportBundle;
};

function stripPredictions(row: PerTargetErrorSummary): PerTargetExportSummary {
  return {
    targetId: row.targetId,
    target: { ...row.target },
    n: row.n,
    meanPred: { ...row.meanPred },
    medianErrorNorm: row.medianErrorNorm,
    medianErrorPx: row.medianErrorPx,
    biasNorm: { ...row.biasNorm },
    biasPx: { ...row.biasPx },
    dispersionNorm: { ...row.dispersionNorm },
  };
}

export function toExportBundle(diagnostics: DiagnosticBundle): DiagnosticExportBundle {
  return {
    schema_version: diagnostics.schema_version,
    created_at_ms: diagnostics.created_at_ms,
    dataSource: diagnostics.dataSource,
    featureSchemaVersion: diagnostics.featureSchemaVersion,
    fitConfig: { ...diagnostics.fitConfig },
    selectedCandidate: diagnostics.selectedCandidate
      ? { ...diagnostics.selectedCandidate }
      : null,
    perTarget: diagnostics.perTarget.map(stripPredictions),
    geometryHypotheses: diagnostics.geometryHypotheses,
    modelCompare: diagnostics.modelCompare,
    featureAblation: diagnostics.featureAblation,
    targetGroupedCv: diagnostics.targetGroupedCv
      ? { ...diagnostics.targetGroupedCv }
      : null,
    smoothing: diagnostics.smoothing,
    primaryMedianPx: diagnostics.primaryMedianPx,
    notes: [...diagnostics.notes],
  };
}

export function buildDiagnosticExport(options: {
  diagnostics: DiagnosticBundle;
  accuracy?: AccuracyReport | null;
  nowMs?: number;
}): DiagnosticExportV1 {
  return {
    schema_version: 1,
    exported_at_ms: options.nowMs ?? Date.now(),
    privacy: {
      includes_video: false,
      includes_raw_landmarks: false,
      includes_feature_vectors: false,
      includes_sample_predictions: false,
      note:
        "Aggregate residuals, biases, dispersion, model-compare / ablation CV rows, and hypothesis scores only — no sample-level predictions, coefficients, or normalization parameters.",
    },
    accuracy: options.accuracy ?? null,
    diagnostics: toExportBundle(options.diagnostics),
  };
}

export function diagnosticExportJson(payload: DiagnosticExportV1): string {
  return `${JSON.stringify(payload, null, 2)}\n`;
}

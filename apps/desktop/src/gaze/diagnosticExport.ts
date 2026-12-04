import type { AccuracyReport, DiagnosticBundle } from "./types";

/**
 * Opt-in privacy-preserving export: numerical calibration statistics only.
 * Never includes video frames or raw landmark streams.
 */
export type DiagnosticExportV1 = {
  schema_version: 1;
  exported_at_ms: number;
  privacy: {
    includes_video: false;
    includes_raw_landmarks: false;
    includes_feature_vectors: false;
    note: string;
  };
  accuracy: AccuracyReport | null;
  diagnostics: DiagnosticBundle;
};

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
      note: "Numerical residuals, biases, model-compare rows, and hypothesis scores only.",
    },
    accuracy: options.accuracy ?? null,
    diagnostics: options.diagnostics,
  };
}

export function diagnosticExportJson(payload: DiagnosticExportV1): string {
  return `${JSON.stringify(payload, null, 2)}\n`;
}

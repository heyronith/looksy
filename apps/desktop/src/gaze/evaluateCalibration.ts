import { applyModel } from "./fitCalibration";
import { median, percentile } from "./linalg";
import type {
  AccuracyReport,
  CalibrationModelV1,
  CollectedSample,
  ErrorStats,
  PlaneBounds,
} from "./types";

function errorsFor(
  model: CalibrationModelV1 | null,
  samples: CollectedSample[],
  plane: PlaneBounds,
  mode: "model" | "center",
): ErrorStats {
  const usable = samples.filter((s) => s.features.validity === "valid" && s.features.vector);
  const rejected = samples.length - usable.length;
  const norms: number[] = [];
  const pxs: number[] = [];

  for (const s of usable) {
    const pred =
      mode === "center"
        ? { x: 0.5, y: 0.5 }
        : applyModel(model!, s.features.vector!);
    const dn = Math.hypot(pred.x - s.target.x, pred.y - s.target.y);
    norms.push(dn);
    const dx = dn * plane.width; // isotropic approx using width; also use hypot of scaled axes
    const dyX = (pred.x - s.target.x) * plane.width;
    const dyY = (pred.y - s.target.y) * plane.height;
    pxs.push(Math.hypot(dyX, dyY));
    void dx;
  }

  return {
    n: usable.length,
    rejected,
    medianPx: median(pxs),
    p90Px: percentile(pxs, 90),
    medianNorm: median(norms),
    p90Norm: percentile(norms, 90),
    planeWidthPx: plane.width,
    planeHeightPx: plane.height,
  };
}

/**
 * Build an accuracy report with train vs held-out validation splits and a
 * trivial constant-center baseline on the same validation samples.
 */
export function buildAccuracyReport(options: {
  model: CalibrationModelV1;
  trainSamples: CollectedSample[];
  validationSamples: CollectedSample[];
  plane: PlaneBounds;
  meanKeyWidth?: number;
  inferenceFps?: number | null;
  inferenceLatencyMs?: number | null;
  headMovementNote?: string;
}): AccuracyReport {
  const meanKeyWidth = options.meanKeyWidth ?? 0.085;
  const train = errorsFor(options.model, options.trainSamples, options.plane, "model");
  const validation = errorsFor(
    options.model,
    options.validationSamples,
    options.plane,
    "model",
  );
  const baselineCenter = errorsFor(
    null,
    options.validationSamples,
    options.plane,
    "center",
  );

  return {
    train,
    validation,
    baselineCenter,
    keyWidthUnits: {
      meanKeyWidth,
      validationMedianKeys:
        validation.medianNorm != null ? validation.medianNorm / meanKeyWidth : null,
      validationP90Keys:
        validation.p90Norm != null ? validation.p90Norm / meanKeyWidth : null,
    },
    headMovementNote:
      options.headMovementNote ??
      "Head-movement impact is not auto-measured in CI; use the Mac checklist to compare still vs slight lean.",
    inference: {
      fps: options.inferenceFps ?? null,
      latencyMs: options.inferenceLatencyMs ?? null,
    },
  };
}

export function formatAccuracySummary(report: AccuracyReport): string {
  const v = report.validation;
  const b = report.baselineCenter;
  const fmt = (n: number | null, digits = 3) =>
    n == null ? "—" : n.toFixed(digits);
  return [
    `Validation n=${v.n} (rejected ${v.rejected})`,
    `median ${fmt(v.medianNorm)} plane · ${fmt(v.medianPx, 1)} px · ${fmt(report.keyWidthUnits.validationMedianKeys, 2)} key-widths`,
    `p90 ${fmt(v.p90Norm)} plane · ${fmt(v.p90Px, 1)} px · ${fmt(report.keyWidthUnits.validationP90Keys, 2)} key-widths`,
    `baseline center median ${fmt(b.medianNorm)} plane / ${fmt(b.medianPx, 1)} px`,
  ].join("\n");
}

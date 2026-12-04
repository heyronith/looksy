import { applyModel } from "./fitCalibration";
import { median, percentile } from "./linalg";
import type {
  AccuracyReport,
  CalibrationModelV1,
  CollectedSample,
  ErrorStats,
  PlaneBounds,
} from "./types";

/**
 * Pixel error uses the **calibration plane** CSS dimensions:
 * dx_px = Δx_norm * calibrationPlane.width, dy_px = Δy_norm * calibrationPlane.height.
 */
function errorsFor(
  model: CalibrationModelV1 | null,
  samples: CollectedSample[],
  calibrationPlane: PlaneBounds,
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
    const dxNorm = pred.x - s.target.x;
    const dyNorm = pred.y - s.target.y;
    norms.push(Math.hypot(dxNorm, dyNorm));
    pxs.push(
      Math.hypot(dxNorm * calibrationPlane.width, dyNorm * calibrationPlane.height),
    );
  }

  return {
    n: usable.length,
    rejected,
    medianPx: median(pxs),
    p90Px: percentile(pxs, 90),
    medianNorm: median(norms),
    p90Norm: percentile(norms, 90),
    planeWidthPx: calibrationPlane.width,
    planeHeightPx: calibrationPlane.height,
  };
}

function keyWidthBlock(
  validation: ErrorStats,
  meanKeyWidthPx: number | null | undefined,
): AccuracyReport["keyWidthUnits"] {
  if (
    meanKeyWidthPx == null ||
    !Number.isFinite(meanKeyWidthPx) ||
    meanKeyWidthPx <= 0
  ) {
    return {
      meanKeyWidthPx: null,
      available: false,
      validationMedianKeys: null,
      validationP90Keys: null,
      note: "unavailable — need measured .keyboard-plane bounds and layout key widths in the same Settings CSS pixel frame",
    };
  }
  return {
    meanKeyWidthPx,
    available: true,
    validationMedianKeys:
      validation.medianPx != null ? validation.medianPx / meanKeyWidthPx : null,
    validationP90Keys:
      validation.p90Px != null ? validation.p90Px / meanKeyWidthPx : null,
    note: "key-width units = calibration-plane pixel error ÷ mean key width in Settings CSS pixels",
  };
}

/**
 * Build an accuracy report with train vs held-out validation splits and a
 * trivial constant-center baseline on the same validation samples.
 *
 * Key-width errors require `meanKeyWidthPx` from the same Settings viewport
 * CSS frame; otherwise they are reported as unavailable (never invent a
 * nominal normalized key width).
 */
export function buildAccuracyReport(options: {
  model: CalibrationModelV1;
  trainSamples: CollectedSample[];
  validationSamples: CollectedSample[];
  calibrationPlane: PlaneBounds;
  meanKeyWidthPx?: number | null;
  inferenceFps?: number | null;
  inferenceLatencyMs?: number | null;
  headMovementNote?: string;
  /**
   * Session-tracked rejects (frames never stored in sample arrays).
   * When set, overrides array-derived rejected counts so reports reflect
   * real collection rejects.
   */
  sessionRejected?: {
    train: number;
    validation: number;
  };
}): AccuracyReport {
  const train = errorsFor(
    options.model,
    options.trainSamples,
    options.calibrationPlane,
    "model",
  );
  const validation = errorsFor(
    options.model,
    options.validationSamples,
    options.calibrationPlane,
    "model",
  );
  const baselineCenter = errorsFor(
    null,
    options.validationSamples,
    options.calibrationPlane,
    "center",
  );

  if (options.sessionRejected) {
    train.rejected = options.sessionRejected.train;
    validation.rejected = options.sessionRejected.validation;
    baselineCenter.rejected = options.sessionRejected.validation;
  }

  return {
    train,
    validation,
    baselineCenter,
    keyWidthUnits: keyWidthBlock(validation, options.meanKeyWidthPx),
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
  const keys =
    report.keyWidthUnits.available
      ? `median ${fmt(report.keyWidthUnits.validationMedianKeys, 2)} · p90 ${fmt(report.keyWidthUnits.validationP90Keys, 2)} key-widths`
      : "key-widths unavailable";
  return [
    `Validation n=${v.n} (rejected ${v.rejected})`,
    `calibration plane ${v.planeWidthPx.toFixed(0)}×${v.planeHeightPx.toFixed(0)} CSS px`,
    `median ${fmt(v.medianNorm)} plane · ${fmt(v.medianPx, 1)} px`,
    `p90 ${fmt(v.p90Norm)} plane · ${fmt(v.p90Px, 1)} px`,
    keys,
    `baseline center median ${fmt(b.medianNorm)} plane / ${fmt(b.medianPx, 1)} px`,
    `uncertainty: null (not derived from train RMSE)`,
  ].join("\n");
}

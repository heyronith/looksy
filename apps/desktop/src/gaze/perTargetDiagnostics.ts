import { applyModel } from "./fitCalibration";
import { median } from "./linalg";
import type {
  CalibrationModelV1,
  CollectedSample,
  PerTargetErrorSummary,
  PlaneBounds,
  Point2,
} from "./types";

function mean(values: number[]): number {
  if (!values.length) return 0;
  return values.reduce((s, v) => s + v, 0) / values.length;
}

function std(values: number[]): number {
  if (values.length < 2) return 0;
  const m = mean(values);
  const v = values.reduce((s, x) => s + (x - m) * (x - m), 0) / (values.length - 1);
  return Math.sqrt(v);
}

/**
 * Per held-out target error summaries: H/V bias, dispersion, median error.
 */
export function buildPerTargetSummaries(
  model: CalibrationModelV1,
  validationSamples: CollectedSample[],
  plane: PlaneBounds,
): PerTargetErrorSummary[] {
  const byTarget = new Map<string, CollectedSample[]>();
  for (const s of validationSamples) {
    if (s.features.validity !== "valid" || !s.features.vector) continue;
    const list = byTarget.get(s.targetId) ?? [];
    list.push(s);
    byTarget.set(s.targetId, list);
  }

  const out: PerTargetErrorSummary[] = [];
  for (const [targetId, rows] of [...byTarget.entries()].sort((a, b) =>
    a[0].localeCompare(b[0]),
  )) {
    const target = rows[0]!.target;
    const predictions: Point2[] = [];
    const errsNorm: number[] = [];
    const errsPx: number[] = [];
    const dxs: number[] = [];
    const dys: number[] = [];
    const predXs: number[] = [];
    const predYs: number[] = [];

    for (const row of rows) {
      const pred = applyModel(model, row.features.vector!);
      predictions.push(pred);
      const dx = pred.x - target.x;
      const dy = pred.y - target.y;
      dxs.push(dx);
      dys.push(dy);
      predXs.push(pred.x);
      predYs.push(pred.y);
      errsNorm.push(Math.hypot(dx, dy));
      errsPx.push(Math.hypot(dx * plane.width, dy * plane.height));
    }

    const biasNorm = { x: mean(dxs), y: mean(dys) };
    out.push({
      targetId,
      target: { ...target },
      n: rows.length,
      meanPred: { x: mean(predXs), y: mean(predYs) },
      medianErrorNorm: median(errsNorm),
      medianErrorPx: median(errsPx),
      biasNorm,
      biasPx: {
        x: biasNorm.x * plane.width,
        y: biasNorm.y * plane.height,
      },
      dispersionNorm: { x: std(predXs), y: std(predYs) },
      predictions,
    });
  }
  return out;
}

export function formatPerTargetSummaries(rows: PerTargetErrorSummary[]): string {
  if (!rows.length) return "No per-target validation rows.";
  const lines = [
    "target   n  med_px   bias_x_px  bias_y_px  disp_x   disp_y",
  ];
  for (const r of rows) {
    lines.push(
      `${r.targetId.padEnd(8)} ${String(r.n).padStart(2)}  ${(r.medianErrorPx ?? NaN).toFixed(1).padStart(6)}  ${r.biasPx.x.toFixed(1).padStart(8)}  ${r.biasPx.y.toFixed(1).padStart(8)}  ${r.dispersionNorm.x.toFixed(3)}  ${r.dispersionNorm.y.toFixed(3)}`,
    );
  }
  return lines.join("\n");
}

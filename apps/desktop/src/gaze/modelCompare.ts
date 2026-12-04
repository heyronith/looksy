import { buildAccuracyReport } from "./evaluateCalibration";
import { fitCalibrationModel, withValidationQuality } from "./fitCalibration";
import type {
  CollectedSample,
  ModelCompareRow,
  PlaneBounds,
} from "./types";

const DEFAULT_LAMBDAS = [0.01, 0.08, 0.5, 2.0];

/**
 * Compare affine vs polynomial ridge and a small λ sweep on the same
 * held-out validation samples. Synthetic or real — caller labels the source.
 */
export function compareCalibrationModels(options: {
  trainSamples: CollectedSample[];
  validationSamples: CollectedSample[];
  calibrationPlane: PlaneBounds;
  meanKeyWidthPx?: number | null;
  lambdas?: number[];
}): ModelCompareRow[] {
  const lambdas = options.lambdas ?? DEFAULT_LAMBDAS;
  const rows: ModelCompareRow[] = [];

  const configs: Array<{ id: string; basisKind: "affine" | "polynomial"; lambda: number; note: string }> = [
    {
      id: "affine-λ0.08",
      basisKind: "affine",
      lambda: 0.08,
      note: "Bias + linear only (simpler than polynomial).",
    },
    ...lambdas.map((lambda) => ({
      id: `poly-λ${lambda}`,
      basisKind: "polynomial" as const,
      lambda,
      note: lambda === 0.08 ? "Default polynomial ridge." : "Polynomial λ sweep.",
    })),
  ];

  for (const cfg of configs) {
    try {
      let model = fitCalibrationModel(options.trainSamples, {
        basisKind: cfg.basisKind,
        ridgeLambda: cfg.lambda,
      });
      const report = buildAccuracyReport({
        model,
        trainSamples: options.trainSamples,
        validationSamples: options.validationSamples,
        calibrationPlane: options.calibrationPlane,
        meanKeyWidthPx: options.meanKeyWidthPx ?? null,
      });
      model = withValidationQuality(model, report.validation.medianNorm);
      rows.push({
        id: cfg.id,
        basisKind: cfg.basisKind,
        ridgeLambda: cfg.lambda,
        validationMedianPx: report.validation.medianPx,
        validationP90Px: report.validation.p90Px,
        trainRmse: model.trainRmse,
        note: cfg.note,
      });
    } catch (err) {
      rows.push({
        id: cfg.id,
        basisKind: cfg.basisKind,
        ridgeLambda: cfg.lambda,
        validationMedianPx: null,
        validationP90Px: null,
        trainRmse: NaN,
        note: err instanceof Error ? err.message : String(err),
      });
    }
  }
  return rows;
}

export function formatModelCompare(rows: ModelCompareRow[]): string {
  const lines = ["model            λ      med_px   p90_px   train_rmse"];
  for (const r of rows) {
    lines.push(
      `${r.id.padEnd(16)} ${r.ridgeLambda.toFixed(2).padStart(5)}  ${(r.validationMedianPx ?? NaN).toFixed(1).padStart(6)}  ${(r.validationP90Px ?? NaN).toFixed(1).padStart(6)}  ${Number.isFinite(r.trainRmse) ? r.trainRmse.toFixed(3) : "—"}`,
    );
  }
  return lines.join("\n");
}

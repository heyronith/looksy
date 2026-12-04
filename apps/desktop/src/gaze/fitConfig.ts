import type { FeatureSubset } from "./featureMasks";
import type { BasisKind } from "./types";

/** Explicit ridge fit configuration used for the actual calibration session. */
export type CalibrationFitConfig = {
  basisKind: BasisKind;
  ridgeLambda: number;
  featureSubset: FeatureSubset;
};

export const DEFAULT_FIT_CONFIG: CalibrationFitConfig = {
  basisKind: "polynomial",
  ridgeLambda: 0.08,
  featureSubset: "combined",
};

/** Preset λ values offered in the Run A/B selector (includes the default). */
export const FIT_LAMBDA_CHOICES = [0.01, 0.08, 0.5, 2.0] as const;

export const FEATURE_SUBSET_CHOICES: FeatureSubset[] = [
  "combined",
  "iris",
  "head",
];

export function formatFitConfig(config: CalibrationFitConfig): string {
  return `${config.basisKind} · λ=${config.ridgeLambda} · ${config.featureSubset}`;
}

export function parseFitConfig(options: {
  basisKind?: string;
  ridgeLambda?: number | string;
  featureSubset?: string;
}): CalibrationFitConfig {
  const basisKind: BasisKind =
    options.basisKind === "affine" ? "affine" : "polynomial";
  const raw =
    typeof options.ridgeLambda === "string"
      ? Number(options.ridgeLambda)
      : options.ridgeLambda;
  const ridgeLambda =
    raw != null && Number.isFinite(raw) && raw > 0
      ? raw
      : DEFAULT_FIT_CONFIG.ridgeLambda;
  const featureSubset: FeatureSubset =
    options.featureSubset === "iris" || options.featureSubset === "head"
      ? options.featureSubset
      : "combined";
  return { basisKind, ridgeLambda, featureSubset };
}

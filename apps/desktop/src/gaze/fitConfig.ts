import type { BasisKind } from "./types";

/** Explicit ridge fit configuration used for the actual calibration session. */
export type CalibrationFitConfig = {
  basisKind: BasisKind;
  ridgeLambda: number;
};

export const DEFAULT_FIT_CONFIG: CalibrationFitConfig = {
  basisKind: "polynomial",
  ridgeLambda: 0.08,
};

/** Preset λ values offered in the Run A/B selector (includes the default). */
export const FIT_LAMBDA_CHOICES = [0.01, 0.08, 0.5, 2.0] as const;

export function formatFitConfig(config: CalibrationFitConfig): string {
  return `${config.basisKind} · λ=${config.ridgeLambda}`;
}

export function parseFitConfig(options: {
  basisKind?: string;
  ridgeLambda?: number | string;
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
  return { basisKind, ridgeLambda };
}

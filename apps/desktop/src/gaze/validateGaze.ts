import type { GazeSampleV1 } from "./types";

export function validateGazeSampleV1(sample: GazeSampleV1): GazeSampleV1 {
  if (sample.schema_version !== 1) {
    throw new Error("GazeSampleV1.schema_version must be 1");
  }
  for (const [name, value] of [
    ["x", sample.x],
    ["y", sample.y],
    ["confidence", sample.confidence],
  ] as const) {
    if (!Number.isFinite(value)) {
      throw new Error(`GazeSampleV1.${name} must be finite`);
    }
  }
  if (sample.confidence < 0 || sample.confidence > 1) {
    throw new Error("GazeSampleV1.confidence must be in [0, 1]");
  }
  if (sample.uncertainty) {
    const { sigma_x, sigma_y } = sample.uncertainty;
    if (!Number.isFinite(sigma_x) || sigma_x < 0) {
      throw new Error("uncertainty.sigma_x must be finite and >= 0");
    }
    if (!Number.isFinite(sigma_y) || sigma_y < 0) {
      throw new Error("uncertainty.sigma_y must be finite and >= 0");
    }
  }
  // x/y may leave [0,1] — intentionally not clamped.
  return sample;
}

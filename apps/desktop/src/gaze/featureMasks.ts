import { FEATURE_NAMES } from "./types";

/** Which channels participate in a feature-ablation fit. */
export type FeatureSubset = "iris" | "head" | "combined";

/** Iris geometry + IOD scale (+ openness/coverage as iris quality). */
export const IRIS_FEATURE_INDICES = [0, 1, 2, 3, 4, 5, 6, 12, 13] as const;

/** Face center + head-pose terms. */
export const HEAD_FEATURE_INDICES = [7, 8, 9, 10, 11] as const;

export function indicesForSubset(subset: FeatureSubset): readonly number[] {
  if (subset === "iris") return IRIS_FEATURE_INDICES;
  if (subset === "head") return HEAD_FEATURE_INDICES;
  return FEATURE_NAMES.map((_, i) => i);
}

/** Zero features outside the subset (fixed-length vector preserved). */
export function maskFeatureVector(
  vector: number[],
  subset: FeatureSubset,
): number[] {
  if (vector.length !== FEATURE_NAMES.length) {
    throw new Error(`Expected ${FEATURE_NAMES.length} features`);
  }
  if (subset === "combined") return vector.slice();
  const keep = new Set(indicesForSubset(subset));
  return vector.map((v, i) => (keep.has(i) ? v : 0));
}

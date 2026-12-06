import { Matrix, solve } from "ml-matrix";

export type SpikeAffinePoint = {
  id: string;
  src: { x: number; y: number };
  dst: { x: number; y: number };
};

export type AffineFitResult = {
  /** Row-major 2×3 affine: [a00, a01, a02, a10, a11, a12]. */
  matrixFlat: number[];
  /** Always empty for `ls_all` (no trimming). */
  droppedIds: string[];
  keptIds: string[];
};

/** Apply a row-major 2×3 affine to a 2D point. */
export function applyAffine2x3Flat(
  flat: number[],
  p: { x: number; y: number },
): { x: number; y: number } {
  return {
    x: flat[0]! * p.x + flat[1]! * p.y + flat[2]!,
    y: flat[3]! * p.x + flat[4]! * p.y + flat[5]!,
  };
}

/** Ordinary least-squares 2×3 affine: src → dst. Needs ≥3 points. */
export function fitAffine2d(
  src: Array<{ x: number; y: number }>,
  dst: Array<{ x: number; y: number }>,
): number[] {
  if (src.length < 3 || src.length !== dst.length) {
    throw new Error("fitAffine2d requires ≥3 paired points");
  }
  const srcAug = src.map((p) => [p.x, p.y, 1]);
  const Y = dst.map((p) => [p.x, p.y]);
  const A = solve(new Matrix(srcAug), new Matrix(Y)); // [3, 2]
  const t = A.transpose().to2DArray(); // [2, 3]
  return [t[0]![0]!, t[0]![1]!, t[0]![2]!, t[1]![0]!, t[1]![1]!, t[1]![2]!];
}

/**
 * Ordinary least squares on all points (Task 04.3e `ls_all`).
 * No trimming — `droppedIds` is always [].
 */
export function fitLsAllAffine2d(options: {
  points: SpikeAffinePoint[];
}): AffineFitResult {
  if (options.points.length < 3) {
    throw new Error("fitLsAllAffine2d requires ≥3 points");
  }
  const matrixFlat = fitAffine2d(
    options.points.map((p) => p.src),
    options.points.map((p) => p.dst),
  );
  return {
    matrixFlat,
    droppedIds: [],
    keptIds: options.points.map((p) => p.id),
  };
}

/** @deprecated Prefer fitLsAllAffine2d — kept as an alias for callers/tests. */
export function fitTrimmedAffine2d(options: {
  points: SpikeAffinePoint[];
  dropFraction?: number;
  maxIterations?: number;
}): AffineFitResult {
  void options.dropFraction;
  void options.maxIterations;
  return fitLsAllAffine2d({ points: options.points });
}

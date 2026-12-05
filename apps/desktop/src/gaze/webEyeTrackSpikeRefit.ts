import { Matrix, solve } from "ml-matrix";

export type SpikeAffinePoint = {
  id: string;
  src: { x: number; y: number };
  dst: { x: number; y: number };
};

export type TrimmedAffineFit = {
  /** Row-major 2×3 affine: [a00, a01, a02, a10, a11, a12]. */
  matrixFlat: number[];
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

function residual(
  flat: number[],
  src: { x: number; y: number },
  dst: { x: number; y: number },
): number {
  const p = applyAffine2x3Flat(flat, src);
  const dx = p.x - dst.x;
  const dy = p.y - dst.y;
  return Math.hypot(dx, dy);
}

/**
 * Trimmed least squares: fit, drop worst `dropFraction` by residual, refit.
 * Up to `maxIterations` rounds. Dropped IDs are those excluded from the final fit.
 */
export function fitTrimmedAffine2d(options: {
  points: SpikeAffinePoint[];
  dropFraction?: number;
  maxIterations?: number;
}): TrimmedAffineFit {
  const dropFraction = options.dropFraction ?? 0.2;
  const maxIterations = options.maxIterations ?? 3;
  let active = [...options.points];
  if (active.length < 3) {
    throw new Error("fitTrimmedAffine2d requires ≥3 points");
  }

  let matrixFlat = fitAffine2d(
    active.map((p) => p.src),
    active.map((p) => p.dst),
  );

  for (let iter = 0; iter < maxIterations; iter += 1) {
    if (active.length <= 3) break;
    const dropCount = Math.min(
      active.length - 3,
      Math.floor(active.length * dropFraction),
    );
    if (dropCount <= 0) break;

    const scored = active
      .map((p) => ({ p, r: residual(matrixFlat, p.src, p.dst) }))
      .sort((a, b) => b.r - a.r);
    active = scored.slice(dropCount).map((s) => s.p);
    matrixFlat = fitAffine2d(
      active.map((p) => p.src),
      active.map((p) => p.dst),
    );
  }

  const keptIds = active.map((p) => p.id);
  const kept = new Set(keptIds);
  const droppedIds = options.points.map((p) => p.id).filter((id) => !kept.has(id));
  return { matrixFlat, droppedIds, keptIds };
}

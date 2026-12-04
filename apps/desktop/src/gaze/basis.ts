import { FEATURE_NAMES } from "./types";

/**
 * Build a polynomial-ish basis: bias + linear features + squares of the first
 * six iris/mean terms + selected cross terms. This is intentionally richer than
 * a pure affine map (task requirement: do not assume affine is enough).
 */
export function expandBasis(vector: number[]): { values: number[]; names: string[] } {
  if (vector.length !== FEATURE_NAMES.length) {
    throw new Error(`Expected ${FEATURE_NAMES.length} features`);
  }
  const names: string[] = ["bias"];
  const values: number[] = [1];

  for (let i = 0; i < vector.length; i += 1) {
    names.push(FEATURE_NAMES[i]!);
    values.push(vector[i]!);
  }

  // Squares for iris geometry terms (indices 0..5).
  for (let i = 0; i < 6; i += 1) {
    names.push(`${FEATURE_NAMES[i]}^2`);
    values.push(vector[i]! * vector[i]!);
  }

  // Cross terms that often absorb mild head/scale coupling.
  const crosses: Array<[number, number]> = [
    [0, 6], // left_u * iod
    [2, 6], // right_u * iod
    [4, 9], // mean_u * yaw
    [5, 10], // mean_v * pitch
    [4, 7], // mean_u * face_cx
    [5, 8], // mean_v * face_cy
  ];
  for (const [a, b] of crosses) {
    names.push(`${FEATURE_NAMES[a]}*${FEATURE_NAMES[b]}`);
    values.push(vector[a]! * vector[b]!);
  }

  return { values, names };
}

export function predictFromBasis(basis: number[], beta: number[]): number {
  let s = 0;
  const n = Math.min(basis.length, beta.length);
  for (let i = 0; i < n; i += 1) s += basis[i]! * beta[i]!;
  return s;
}

import { FEATURE_NAMES, type BasisKind } from "./types";

/**
 * Build a feature basis for ridge regression.
 *
 * - `affine`: bias + linear features only
 * - `polynomial`: bias + linear + iris squares + selected crosses
 */
export function expandBasis(
  vector: number[],
  kind: BasisKind = "polynomial",
): { values: number[]; names: string[] } {
  if (vector.length !== FEATURE_NAMES.length) {
    throw new Error(`Expected ${FEATURE_NAMES.length} features`);
  }
  const names: string[] = ["bias"];
  const values: number[] = [1];

  for (let i = 0; i < vector.length; i += 1) {
    names.push(FEATURE_NAMES[i]!);
    values.push(vector[i]!);
  }

  if (kind === "affine") {
    return { values, names };
  }

  for (let i = 0; i < 6; i += 1) {
    names.push(`${FEATURE_NAMES[i]}^2`);
    values.push(vector[i]! * vector[i]!);
  }

  const crosses: Array<[number, number]> = [
    [0, 6],
    [2, 6],
    [4, 9],
    [5, 10],
    [4, 7],
    [5, 8],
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

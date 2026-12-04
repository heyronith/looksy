/** Small dense linear algebra helpers for CPU ridge regression (no ML frameworks). */

export function zeros(n: number): number[] {
  return Array.from({ length: n }, () => 0);
}

export function matVec(a: number[][], x: number[]): number[] {
  return a.map((row) => row.reduce((s, v, j) => s + v * (x[j] ?? 0), 0));
}

/** Solve A x = b for symmetric positive-definite A via Gaussian elimination with partial pivot. */
export function solveLinearSystem(aIn: number[][], bIn: number[]): number[] {
  const n = bIn.length;
  const a = aIn.map((row) => row.slice());
  const b = bIn.slice();

  for (let col = 0; col < n; col += 1) {
    let pivot = col;
    for (let r = col + 1; r < n; r += 1) {
      if (Math.abs(a[r]![col]!) > Math.abs(a[pivot]![col]!)) pivot = r;
    }
    if (Math.abs(a[pivot]![col]!) < 1e-12) {
      throw new Error("Singular system while fitting calibration");
    }
    if (pivot !== col) {
      [a[col], a[pivot]] = [a[pivot]!, a[col]!];
      [b[col], b[pivot]] = [b[pivot]!, b[col]!];
    }
    const diag = a[col]![col]!;
    for (let r = col + 1; r < n; r += 1) {
      const f = a[r]![col]! / diag;
      for (let c = col; c < n; c += 1) {
        a[r]![c]! -= f * a[col]![c]!;
      }
      b[r]! -= f * b[col]!;
    }
  }

  const x = zeros(n);
  for (let i = n - 1; i >= 0; i -= 1) {
    let s = b[i]!;
    for (let j = i + 1; j < n; j += 1) s -= a[i]![j]! * x[j]!;
    x[i] = s / a[i]![i]!;
  }
  return x;
}

/** Ridge: argmin ||Φβ − y||² + λ ||β||² with bias column unpenalized (index 0). */
export function ridgeRegression(
  phi: number[][],
  y: number[],
  lambda: number,
): number[] {
  const n = phi.length;
  if (n === 0) throw new Error("No samples for ridge regression");
  const p = phi[0]!.length;
  const ata: number[][] = Array.from({ length: p }, () => zeros(p));
  const aty = zeros(p);

  for (let i = 0; i < n; i += 1) {
    const row = phi[i]!;
    const yi = y[i]!;
    for (let j = 0; j < p; j += 1) {
      aty[j]! += row[j]! * yi;
      for (let k = 0; k < p; k += 1) {
        ata[j]![k]! += row[j]! * row[k]!;
      }
    }
  }

  for (let j = 1; j < p; j += 1) {
    ata[j]![j]! += lambda;
  }

  return solveLinearSystem(ata, aty);
}

export function median(values: number[]): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 0 ? (s[mid - 1]! + s[mid]!) / 2 : s[mid]!;
}

export function percentile(values: number[], p: number): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const idx = Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1));
  return s[idx]!;
}

export function rmse(residuals: number[]): number {
  if (!residuals.length) return 0;
  const m = residuals.reduce((s, r) => s + r * r, 0) / residuals.length;
  return Math.sqrt(m);
}

/**
 * Jacobi eigenvalue decomposition for a small dense symmetric matrix.
 * Returns eigenvalues sorted descending.
 */
export function symmetricEigenvaluesDescending(matrix: number[][]): number[] {
  const n = matrix.length;
  if (n === 0) return [];
  const a = matrix.map((row, i) => {
    if (row.length !== n) throw new Error("symmetricEigenvalues: non-square");
    return row.map((v, j) => (i === j ? v : (v + matrix[j]![i]!) / 2));
  });
  const maxIter = 64 * n * n;
  for (let iter = 0; iter < maxIter; iter += 1) {
    let p = 0;
    let q = 1;
    let maxAbs = 0;
    for (let i = 0; i < n; i += 1) {
      for (let j = i + 1; j < n; j += 1) {
        const v = Math.abs(a[i]![j]!);
        if (v > maxAbs) {
          maxAbs = v;
          p = i;
          q = j;
        }
      }
    }
    if (maxAbs < 1e-14) break;
    const app = a[p]![p]!;
    const aqq = a[q]![q]!;
    const apq = a[p]![q]!;
    const tau = (aqq - app) / (2 * apq);
    const t =
      Math.abs(tau) > 1e12
        ? 1 / (2 * tau)
        : Math.sign(tau || 1) / (Math.abs(tau) + Math.sqrt(1 + tau * tau));
    const c = 1 / Math.sqrt(1 + t * t);
    const s = t * c;
    a[p]![p] = app - t * apq;
    a[q]![q] = aqq + t * apq;
    a[p]![q] = 0;
    a[q]![p] = 0;
    for (let k = 0; k < n; k += 1) {
      if (k === p || k === q) continue;
      const aik = a[k]![p]!;
      const aiq = a[k]![q]!;
      a[k]![p] = c * aik - s * aiq;
      a[p]![k] = a[k]![p]!;
      a[k]![q] = s * aik + c * aiq;
      a[q]![k] = a[k]![q]!;
    }
  }
  return a.map((_, i) => a[i]![i]!).sort((x, y) => y - x);
}

/**
 * Singular values of a column-standardized design (unregularized).
 * Columns with near-zero variance are left as zeros after standardization,
 * which correctly drives rank/condition failure for degenerate features.
 */
export function standardizedDesignSingularValues(
  rows: number[][],
): number[] {
  const n = rows.length;
  if (!n) return [];
  const p = rows[0]!.length;
  if (!p || rows.some((r) => r.length !== p)) {
    throw new Error("standardizedDesignSingularValues: ragged rows");
  }
  const mean = zeros(p);
  for (const row of rows) {
    for (let j = 0; j < p; j += 1) mean[j]! += row[j]!;
  }
  for (let j = 0; j < p; j += 1) mean[j]! /= n;
  const std = zeros(p);
  if (n > 1) {
    for (const row of rows) {
      for (let j = 0; j < p; j += 1) {
        const d = row[j]! - mean[j]!;
        std[j]! += d * d;
      }
    }
    for (let j = 0; j < p; j += 1) {
      std[j] = Math.sqrt(std[j]! / (n - 1));
    }
  }
  const z: number[][] = rows.map((row) =>
    row.map((v, j) => {
      const s = std[j]!;
      return s < 1e-12 ? 0 : (v - mean[j]!) / s;
    }),
  );
  // Gram G = ZᵀZ (eigenvalues = squared singular values of Z).
  const gram: number[][] = Array.from({ length: p }, () => zeros(p));
  for (const row of z) {
    for (let j = 0; j < p; j += 1) {
      for (let k = 0; k < p; k += 1) {
        gram[j]![k]! += row[j]! * row[k]!;
      }
    }
  }
  return symmetricEigenvaluesDescending(gram).map((ev) =>
    Math.sqrt(Math.max(0, ev)),
  );
}

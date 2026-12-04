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

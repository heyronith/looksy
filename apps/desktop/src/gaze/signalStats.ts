import { median } from "./linalg";

/** Pearson correlation; null if undefined (constant / too few points). */
export function pearson(xs: number[], ys: number[]): number | null {
  const n = Math.min(xs.length, ys.length);
  if (n < 3) return null;
  let sx = 0;
  let sy = 0;
  for (let i = 0; i < n; i += 1) {
    sx += xs[i]!;
    sy += ys[i]!;
  }
  const mx = sx / n;
  const my = sy / n;
  let num = 0;
  let dx2 = 0;
  let dy2 = 0;
  for (let i = 0; i < n; i += 1) {
    const dx = xs[i]! - mx;
    const dy = ys[i]! - my;
    num += dx * dy;
    dx2 += dx * dx;
    dy2 += dy * dy;
  }
  if (dx2 < 1e-18 || dy2 < 1e-18) return null;
  return num / Math.sqrt(dx2 * dy2);
}

export type AxisErrorSummary = {
  medianAbsDxPx: number | null;
  medianAbsDyPx: number | null;
  signedBiasDxPx: number | null;
  signedBiasDyPx: number | null;
  medianPx: number | null;
  p90Px: number | null;
  n: number;
};

export function axisErrorsFromPredictions(
  rows: Array<{ dxPx: number; dyPx: number }>,
): AxisErrorSummary {
  if (!rows.length) {
    return {
      medianAbsDxPx: null,
      medianAbsDyPx: null,
      signedBiasDxPx: null,
      signedBiasDyPx: null,
      medianPx: null,
      p90Px: null,
      n: 0,
    };
  }
  const absDx = rows.map((r) => Math.abs(r.dxPx));
  const absDy = rows.map((r) => Math.abs(r.dyPx));
  const hyp = rows.map((r) => Math.hypot(r.dxPx, r.dyPx));
  const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
  const sorted = [...hyp].sort((a, b) => a - b);
  const p90 = sorted[Math.min(sorted.length - 1, Math.floor(0.9 * (sorted.length - 1)))];
  return {
    medianAbsDxPx: median(absDx),
    medianAbsDyPx: median(absDy),
    signedBiasDxPx: mean(rows.map((r) => r.dxPx)),
    signedBiasDyPx: mean(rows.map((r) => r.dyPx)),
    medianPx: median(hyp),
    p90Px: p90 ?? null,
    n: rows.length,
  };
}

/** Group frame-level (feature, target) into per-fixation means. */
export function perFixationMeans(
  frames: Array<{ targetId: string; feature: number; targetAxis: number }>,
): Array<{ targetId: string; feature: number; targetAxis: number }> {
  const by = new Map<string, { fs: number[]; ts: number[] }>();
  for (const f of frames) {
    const g = by.get(f.targetId) ?? { fs: [], ts: [] };
    g.fs.push(f.feature);
    g.ts.push(f.targetAxis);
    by.set(f.targetId, g);
  }
  const out: Array<{ targetId: string; feature: number; targetAxis: number }> =
    [];
  for (const [targetId, g] of by) {
    const feature = g.fs.reduce((a, b) => a + b, 0) / g.fs.length;
    const targetAxis = g.ts.reduce((a, b) => a + b, 0) / g.ts.length;
    out.push({ targetId, feature, targetAxis });
  }
  return out;
}

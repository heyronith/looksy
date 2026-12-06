/**
 * Aggregate glance-lab statistics (Task 05.5).
 */

import type { ArrivalBin } from "./glanceLabArrival";
import { median } from "./glanceLabDistance";
import { keysWithinOneStep } from "./glanceLabLayout";
import { GLANCE_LAB_LAYOUT } from "./glanceLabLayout";
import type { GlanceLabWidthMode } from "./glanceLabLayout";
import type { GlanceLabBlock } from "./glanceLabWindows";

/** Robust scale: σ = 1.4826 × MAD. */
export const MAD_TO_SIGMA = 1.4826;

export type GlanceRecord = {
  targetKey: string;
  dxDeg: number;
  dyDeg: number;
  nearestKey: string;
  distanceMm: number | null;
  block: GlanceLabBlock;
  widthMode: GlanceLabWidthMode;
  word?: string;
  letterIndex?: number;
  /** Typing only: per-bin median errors (opt-in export). */
  arrivalBins?: ArrivalBin[];
};

export type GlanceBlockStats = {
  n: number;
  biasDxDeg: number | null;
  biasDyDeg: number | null;
  sigmaXDeg: number | null;
  sigmaYDeg: number | null;
  pctExactKey: number | null;
  pctWithinOneKey: number | null;
  biasByRow: Record<string, { n: number; dx: number | null; dy: number | null }>;
  biasByThird: Record<string, { n: number; dx: number | null; dy: number | null }>;
};

function mad(values: readonly number[], center: number): number | null {
  if (!values.length) return null;
  return median(values.map((v) => Math.abs(v - center)));
}

function robustSigma(values: readonly number[], bias: number): number | null {
  const m = mad(values, bias);
  return m == null ? null : MAD_TO_SIGMA * m;
}

function rowOf(keyId: string): string {
  const rows = GLANCE_LAB_LAYOUT.letterRows;
  for (let r = 0; r < rows.length; r += 1) {
    if (rows[r]!.includes(keyId as never)) {
      return r === 0 ? "top" : r === 1 ? "middle" : "bottom";
    }
  }
  return "unknown";
}

function thirdOf(keyId: string): string {
  const rows = GLANCE_LAB_LAYOUT.letterRows;
  for (const row of rows) {
    const c = row.indexOf(keyId as never);
    if (c < 0) continue;
    const t = c / Math.max(1, row.length - 1);
    if (t < 1 / 3) return "left";
    if (t < 2 / 3) return "centre";
    return "right";
  }
  return "unknown";
}

function biasGroup(
  records: readonly GlanceRecord[],
  keyFn: (r: GlanceRecord) => string,
): Record<string, { n: number; dx: number | null; dy: number | null }> {
  const groups = new Map<string, GlanceRecord[]>();
  for (const r of records) {
    const k = keyFn(r);
    const arr = groups.get(k) ?? [];
    arr.push(r);
    groups.set(k, arr);
  }
  const out: Record<string, { n: number; dx: number | null; dy: number | null }> =
    {};
  for (const [k, arr] of groups) {
    out[k] = {
      n: arr.length,
      dx: median(arr.map((r) => r.dxDeg)),
      dy: median(arr.map((r) => r.dyDeg)),
    };
  }
  return out;
}

export function computeGlanceBlockStats(
  records: readonly GlanceRecord[],
): GlanceBlockStats {
  if (!records.length) {
    return {
      n: 0,
      biasDxDeg: null,
      biasDyDeg: null,
      sigmaXDeg: null,
      sigmaYDeg: null,
      pctExactKey: null,
      pctWithinOneKey: null,
      biasByRow: {},
      biasByThird: {},
    };
  }
  const dxs = records.map((r) => r.dxDeg);
  const dys = records.map((r) => r.dyDeg);
  const biasDx = median(dxs)!;
  const biasDy = median(dys)!;
  let exact = 0;
  let within = 0;
  for (const r of records) {
    if (r.nearestKey === r.targetKey) exact += 1;
    if (keysWithinOneStep(r.targetKey).has(r.nearestKey)) within += 1;
  }
  return {
    n: records.length,
    biasDxDeg: biasDx,
    biasDyDeg: biasDy,
    sigmaXDeg: robustSigma(dxs, biasDx),
    sigmaYDeg: robustSigma(dys, biasDy),
    pctExactKey: exact / records.length,
    pctWithinOneKey: within / records.length,
    biasByRow: biasGroup(records, (r) => rowOf(r.targetKey)),
    biasByThird: biasGroup(records, (r) => thirdOf(r.targetKey)),
  };
}

export function distanceStats(values: readonly number[]): {
  n: number;
  medianMm: number | null;
  iqrMm: number | null;
} {
  if (!values.length) return { n: 0, medianMm: null, iqrMm: null };
  const s = [...values].sort((a, b) => a - b);
  const med = median(s);
  const q1 = s[Math.max(0, Math.ceil(0.25 * s.length) - 1)]!;
  const q3 = s[Math.max(0, Math.ceil(0.75 * s.length) - 1)]!;
  return { n: s.length, medianMm: med, iqrMm: q3 - q1 };
}

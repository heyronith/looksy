/**
 * Viewing distance from iris diameter (Task 05.5).
 *
 * At calibration: record iris_px_cal while distance = d_cal (configured mm).
 * Afterwards: d = d_cal × iris_px_cal / iris_px.
 */

import type { FaceFeaturesV1, LandmarkPoint } from "../tracking/types";

/** Horizontal extent of an iris ring in normalized image coords [0,1]. */
export function irisDiameterNorm(iris: readonly LandmarkPoint[]): number | null {
  if (iris.length < 2) return null;
  let minX = Infinity;
  let maxX = -Infinity;
  for (const p of iris) {
    if (!(Number.isFinite(p.x) && Number.isFinite(p.y))) continue;
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
  }
  if (!(maxX > minX)) return null;
  return maxX - minX;
}

/**
 * Mean horizontal iris diameter in pixels of the processed frame.
 * `frameWidthPx` must be the actual width of the frame that produced the
 * landmarks (e.g. `video.videoWidth`) — never a cached constant.
 */
export function irisDiameterPx(
  features: FaceFeaturesV1 | null | undefined,
  frameWidthPx: number,
): number | null {
  if (!features || !(frameWidthPx > 0)) return null;
  const left = irisDiameterNorm(features.left_iris);
  const right = irisDiameterNorm(features.right_iris);
  const norms: number[] = [];
  if (left != null && left > 0) norms.push(left);
  if (right != null && right > 0) norms.push(right);
  if (!norms.length) return null;
  const mean = norms.reduce((s, n) => s + n, 0) / norms.length;
  return mean * frameWidthPx;
}

/**
 * Distance sanity: live median must be within ±tol of d_cal.
 * Returns null when ok; otherwise both values for logging/UI.
 */
export function distanceSanityCheck(options: {
  dCalMm: number;
  liveMedianMm: number;
  tol?: number;
}): { ok: true } | { ok: false; dCalMm: number; liveMedianMm: number } {
  const tol = options.tol ?? 0.1;
  if (!(options.dCalMm > 0) || !(options.liveMedianMm > 0)) {
    return {
      ok: false,
      dCalMm: options.dCalMm,
      liveMedianMm: options.liveMedianMm,
    };
  }
  const ratio = options.liveMedianMm / options.dCalMm;
  if (ratio >= 1 - tol && ratio <= 1 + tol) return { ok: true };
  return {
    ok: false,
    dCalMm: options.dCalMm,
    liveMedianMm: options.liveMedianMm,
  };
}

/** Pure distance update: d = d_cal × iris_px_cal / iris_px. */
export function distanceFromIrisPx(options: {
  dCalMm: number;
  irisPxCal: number;
  irisPx: number;
}): number | null {
  const { dCalMm, irisPxCal, irisPx } = options;
  if (!(dCalMm > 0) || !(irisPxCal > 0) || !(irisPx > 0)) return null;
  return (dCalMm * irisPxCal) / irisPx;
}

export type IrisDistanceSnapshot = {
  dCalMm: number;
  irisPxCal: number | null;
  calibrated: boolean;
  lastIrisPx: number | null;
  lastDistanceMm: number | null;
  samples: number[];
};

/**
 * Tracks iris-px samples and live distance after a calibration scale is set.
 */
export class IrisDistanceTracker {
  private readonly dCalMm: number;
  private irisPxCal: number | null = null;
  private lastIrisPx: number | null = null;
  private lastDistanceMm: number | null = null;
  private readonly samples: number[] = [];

  constructor(dCalMm: number) {
    this.dCalMm = dCalMm;
  }

  get calibrated(): boolean {
    return this.irisPxCal != null && this.irisPxCal > 0;
  }

  /**
   * Set the calibration scale so the current iris size equals d_cal.
   * Pass a median iris px gathered during / right after calibration.
   */
  setCalibrationIrisPx(irisPxCal: number): void {
    if (!(irisPxCal > 0)) return;
    this.irisPxCal = irisPxCal;
  }

  /** Push one frame's iris measurement; returns live distance when calibrated. */
  pushIrisPx(irisPx: number | null): number | null {
    if (irisPx == null || !(irisPx > 0)) {
      this.lastIrisPx = null;
      this.lastDistanceMm = this.calibrated
        ? this.lastDistanceMm
        : null;
      return this.lastDistanceMm;
    }
    this.lastIrisPx = irisPx;
    this.samples.push(irisPx);
    if (this.samples.length > 600) this.samples.shift();
    if (!this.calibrated) {
      this.lastDistanceMm = null;
      return null;
    }
    this.lastDistanceMm = distanceFromIrisPx({
      dCalMm: this.dCalMm,
      irisPxCal: this.irisPxCal!,
      irisPx,
    });
    return this.lastDistanceMm;
  }

  getSnapshot(): IrisDistanceSnapshot {
    return {
      dCalMm: this.dCalMm,
      irisPxCal: this.irisPxCal,
      calibrated: this.calibrated,
      lastIrisPx: this.lastIrisPx,
      lastDistanceMm: this.lastDistanceMm,
      samples: [...this.samples],
    };
  }

  /** Median of recorded iris-px samples (for setting the calib scale). */
  medianIrisPx(): number | null {
    return median(this.samples);
  }
}

export function median(values: readonly number[]): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 === 1 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

export function percentile(values: readonly number[], p: number): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const idx = Math.min(
    s.length - 1,
    Math.max(0, Math.ceil((p / 100) * s.length) - 1),
  );
  return s[idx]!;
}

export function iqr(values: readonly number[]): number | null {
  const q1 = percentile(values, 25);
  const q3 = percentile(values, 75);
  if (q1 == null || q3 == null) return null;
  return q3 - q1;
}

/**
 * 5-dot calibration refresh (Task 05.3i): corners inset 15% + centre.
 * Auto-advance 1.2 s; last 600 ms recorded. Updates affine translation only.
 */

import { applyAffine2x3Flat } from "./webEyeTrackSpikeRefit";
import { median } from "../keyboard/metrics";
import type { AngularGeometryContext } from "./physicalDisplayGeometry";
import type { PlaneBounds } from "./types";
import { planeNormToDegrees } from "../keyboard/pxToDegrees";

export const REFRESH_DOT_DURATION_MS = 1200;
export const REFRESH_RECORD_MS = 600;
export const REFRESH_INSET = 0.15;
/** Prompt recalibrate when post-update median error exceeds this. */
export const REFRESH_FAIL_MEDIAN_DEG = 3;

export type RefreshDot = {
  id: string;
  /** Plane-normalized target. */
  x: number;
  y: number;
};

export type RefreshDotResult = {
  id: string;
  dxNorm: number;
  dyNorm: number;
  errDeg: number;
};

export type CalibrationRefreshSnapshot = {
  phase: "running" | "done";
  dotIndex: number;
  dots: RefreshDot[];
  current: RefreshDot | null;
  /** 0→1 progress through the current 1.2 s window (shrink ring). */
  progress: number;
  results: RefreshDotResult[];
  /** Median error after translation update (degrees). */
  medianErrDeg: number | null;
  updatedMatrix: number[] | null;
  needsRecalibratePrompt: boolean;
};

export function buildRefreshDots(inset = REFRESH_INSET): RefreshDot[] {
  const i = Math.min(0.45, Math.max(0, inset));
  return [
    { id: "tl", x: i, y: i },
    { id: "tr", x: 1 - i, y: i },
    { id: "bl", x: i, y: 1 - i },
    { id: "br", x: 1 - i, y: 1 - i },
    { id: "c", x: 0.5, y: 0.5 },
  ];
}

/** Add median residual to translation terms a02 / a12. */
export function updateAffineTranslationOnly(
  matrix: number[],
  residuals: Array<{ dx: number; dy: number }>,
): number[] {
  if (matrix.length !== 6) throw new Error("affine must be 6 numbers");
  const dx = median(residuals.map((r) => r.dx)) ?? 0;
  const dy = median(residuals.map((r) => r.dy)) ?? 0;
  return [
    matrix[0]!,
    matrix[1]!,
    matrix[2]! + dx,
    matrix[3]!,
    matrix[4]!,
    matrix[5]! + dy,
  ];
}

function residualDeg(
  targetNorm: { x: number; y: number },
  predNorm: { x: number; y: number },
  plane: PlaneBounds,
  ctx: AngularGeometryContext,
): number {
  const t = planeNormToDegrees(targetNorm, plane, ctx);
  const p = planeNormToDegrees(predNorm, plane, ctx);
  return Math.hypot(p.x_deg - t.x_deg, p.y_deg - t.y_deg);
}

/**
 * State machine for the 5-dot refresh. Feed pre-refit planeNorm samples via
 * {@link pushSample}; call {@link tick} with the monotonic clock.
 */
export class CalibrationRefreshSession {
  private readonly dots: RefreshDot[];
  private readonly matrix: number[];
  private readonly plane: PlaneBounds;
  private readonly ctx: AngularGeometryContext;
  private dotIndex = 0;
  private dotStartedAtMs: number | null = null;
  private samples: Array<{ x: number; y: number }> = [];
  private results: RefreshDotResult[] = [];
  private updatedMatrix: number[] | null = null;
  private medianErrDeg: number | null = null;
  private phase: "running" | "done" = "running";
  private lastTMs = 0;

  constructor(options: {
    matrix: number[];
    plane: PlaneBounds;
    ctx: AngularGeometryContext;
    dots?: RefreshDot[];
  }) {
    this.dots = options.dots ?? buildRefreshDots();
    this.matrix = [...options.matrix];
    this.plane = options.plane;
    this.ctx = options.ctx;
  }

  getSnapshot(): CalibrationRefreshSnapshot {
    const current = this.dots[this.dotIndex] ?? null;
    let progress = 0;
    if (this.dotStartedAtMs != null && current) {
      progress = Math.min(
        1,
        (this.lastTMs - this.dotStartedAtMs) / REFRESH_DOT_DURATION_MS,
      );
    }
    return {
      phase: this.phase,
      dotIndex: this.dotIndex,
      dots: this.dots,
      current: this.phase === "running" ? current : null,
      progress,
      results: [...this.results],
      medianErrDeg: this.medianErrDeg,
      updatedMatrix: this.updatedMatrix ? [...this.updatedMatrix] : null,
      needsRecalibratePrompt:
        this.phase === "done" &&
        this.medianErrDeg != null &&
        this.medianErrDeg > REFRESH_FAIL_MEDIAN_DEG,
    };
  }

  /** Start (or restart) the current dot clock. */
  ensureStarted(tMs: number): void {
    if (this.phase !== "running") return;
    if (this.dotStartedAtMs == null) {
      this.dotStartedAtMs = tMs;
      this.samples = [];
    }
    this.lastTMs = tMs;
  }

  /**
   * Push a pre-refit plane-norm sample. Recording window = last
   * {@link REFRESH_RECORD_MS} of the {@link REFRESH_DOT_DURATION_MS} dwell.
   */
  pushSample(options: {
    tMs: number;
    planeNorm: { x: number; y: number };
  }): CalibrationRefreshSnapshot {
    if (this.phase !== "running") return this.getSnapshot();
    this.ensureStarted(options.tMs);
    const started = this.dotStartedAtMs!;
    const elapsed = options.tMs - started;
    const recordStart = REFRESH_DOT_DURATION_MS - REFRESH_RECORD_MS;
    if (elapsed >= recordStart && elapsed <= REFRESH_DOT_DURATION_MS) {
      this.samples.push({ ...options.planeNorm });
    }
    if (elapsed >= REFRESH_DOT_DURATION_MS) {
      this.finishDot();
    }
    return this.getSnapshot();
  }

  /** Advance time without a new sample (e.g. face lost). */
  tick(tMs: number): CalibrationRefreshSnapshot {
    if (this.phase !== "running") return this.getSnapshot();
    this.ensureStarted(tMs);
    if (tMs - this.dotStartedAtMs! >= REFRESH_DOT_DURATION_MS) {
      this.finishDot();
    }
    return this.getSnapshot();
  }

  private finishDot(): void {
    const target = this.dots[this.dotIndex];
    if (!target) {
      this.finalize();
      return;
    }
    const preds = this.samples.map((s) => applyAffine2x3Flat(this.matrix, s));
    const mx =
      preds.length > 0
        ? preds.reduce((a, p) => a + p.x, 0) / preds.length
        : target.x;
    const my =
      preds.length > 0
        ? preds.reduce((a, p) => a + p.y, 0) / preds.length
        : target.y;
    const dxNorm = target.x - mx;
    const dyNorm = target.y - my;
    const errDeg = residualDeg(
      { x: target.x, y: target.y },
      { x: mx, y: my },
      this.plane,
      this.ctx,
    );
    this.results.push({
      id: target.id,
      dxNorm,
      dyNorm,
      errDeg,
    });
    this.dotIndex += 1;
    this.dotStartedAtMs = null;
    this.samples = [];
    if (this.dotIndex >= this.dots.length) {
      this.finalize();
    }
  }

  private finalize(): void {
    const residuals = this.results.map((r) => ({
      dx: r.dxNorm,
      dy: r.dyNorm,
    }));
    this.updatedMatrix = updateAffineTranslationOnly(this.matrix, residuals);
    const tx = this.updatedMatrix[2]! - this.matrix[2]!;
    const ty = this.updatedMatrix[5]! - this.matrix[5]!;
    // Old pred = target − residual; new pred = old pred + translation delta.
    const errs = this.results.map((r) => {
      const target = this.dots.find((d) => d.id === r.id)!;
      const predOld = { x: target.x - r.dxNorm, y: target.y - r.dyNorm };
      const predNew = { x: predOld.x + tx, y: predOld.y + ty };
      return residualDeg(target, predNew, this.plane, this.ctx);
    });
    this.medianErrDeg = median(errs);
    this.phase = "done";
  }
}

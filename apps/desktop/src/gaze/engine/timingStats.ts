import type { RollingStageStats, StageTimingMs } from "./types";

const MAX_SAMPLES = 600;

export function percentile(sorted: number[], p: number): number | null {
  if (!sorted.length) return null;
  const idx = Math.min(sorted.length - 1, Math.ceil(sorted.length * p) - 1);
  return sorted[Math.max(0, idx)]!;
}

export function medianOf(values: number[]): number | null {
  if (!values.length) return null;
  const a = [...values].sort((x, y) => x - y);
  const mid = Math.floor(a.length / 2);
  return a.length % 2 ? a[mid]! : (a[mid - 1]! + a[mid]!) / 2;
}

export function toRollingStats(values: number[]): RollingStageStats {
  if (!values.length) return { medianMs: null, p95Ms: null, n: 0 };
  const a = [...values].sort((x, y) => x - y);
  return {
    medianMs: medianOf(a),
    p95Ms: percentile(a, 0.95),
    n: a.length,
  };
}

/** Ring buffer of per-stage samples + emit timestamps for effective fps. */
export class StageTimingAccumulator {
  private readonly frameGrab: number[] = [];
  private readonly mediapipe: number[] = [];
  private readonly wet: number[] = [];
  private readonly refit: number[] = [];
  private readonly endToEnd: number[] = [];
  private readonly emitAts: number[] = [];
  droppedFrames = 0;
  droppedBusy = 0;
  droppedDuplicate = 0;
  uniqueCameraFrames = 0;
  longTasksOver50ms = 0;
  private readonly uniqueFrameAts: number[] = [];

  push(sample: StageTimingMs, emittedAtMs: number): void {
    this.pushOne(this.frameGrab, sample.frameGrab);
    this.pushOne(this.mediapipe, sample.mediapipe);
    this.pushOne(this.wet, sample.wet);
    this.pushOne(this.refit, sample.refit);
    this.pushOne(this.endToEnd, sample.endToEnd);
    this.emitAts.push(emittedAtMs);
    if (this.emitAts.length > MAX_SAMPLES) this.emitAts.shift();
    if (sample.endToEnd > 50) this.longTasksOver50ms += 1;
  }

  private pushOne(buf: number[], v: number): void {
    buf.push(v);
    if (buf.length > MAX_SAMPLES) buf.shift();
  }

  noteDrop(): void {
    this.droppedFrames += 1;
  }

  noteBusyDrop(): void {
    this.droppedBusy += 1;
    this.droppedFrames += 1;
  }

  /** Same camera frame identity seen again — not processed, not busy. */
  noteDuplicateDrop(): void {
    this.droppedDuplicate += 1;
  }

  /** First time this camera frame identity was observed. */
  noteUniqueCameraFrame(atMs: number): void {
    this.uniqueCameraFrames += 1;
    this.uniqueFrameAts.push(atMs);
    if (this.uniqueFrameAts.length > MAX_SAMPLES) this.uniqueFrameAts.shift();
  }

  reset(): void {
    this.frameGrab.length = 0;
    this.mediapipe.length = 0;
    this.wet.length = 0;
    this.refit.length = 0;
    this.endToEnd.length = 0;
    this.emitAts.length = 0;
    this.uniqueFrameAts.length = 0;
    this.droppedFrames = 0;
    this.droppedBusy = 0;
    this.droppedDuplicate = 0;
    this.uniqueCameraFrames = 0;
    this.longTasksOver50ms = 0;
  }

  snapshot(nowMs: number): {
    frameGrab: RollingStageStats;
    mediapipe: RollingStageStats;
    wet: RollingStageStats;
    refit: RollingStageStats;
    endToEnd: RollingStageStats;
    effectiveOutputFps: number;
    droppedFrames: number;
    droppedBusy: number;
    droppedDuplicate: number;
    uniqueCameraFrames: number;
    cameraFps: number;
    longTasksOver50ms: number;
  } {
    const cutoff = nowMs - 1000;
    const recent = this.emitAts.filter((t) => t >= cutoff);
    const recentUnique = this.uniqueFrameAts.filter((t) => t >= cutoff);
    return {
      frameGrab: toRollingStats(this.frameGrab),
      mediapipe: toRollingStats(this.mediapipe),
      wet: toRollingStats(this.wet),
      refit: toRollingStats(this.refit),
      endToEnd: toRollingStats(this.endToEnd),
      effectiveOutputFps: recent.length,
      droppedFrames: this.droppedFrames,
      droppedBusy: this.droppedBusy,
      droppedDuplicate: this.droppedDuplicate,
      uniqueCameraFrames: this.uniqueCameraFrames,
      cameraFps: recentUnique.length,
      longTasksOver50ms: this.longTasksOver50ms,
    };
  }
}

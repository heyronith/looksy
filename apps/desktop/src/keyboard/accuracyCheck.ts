/**
 * In-keyboard accuracy check (Task 05.3g): G → Q → M, Space-to-confirm.
 * 300 ms settle, then 1 s record — same protocol as calibration validation.
 */

import {
  SPIKE_VALIDATION_RECORD_MS,
  SPIKE_VALIDATION_SETTLE_MS,
} from "../gaze/webEyeTrackSpikeTargets";
import { median } from "./metrics";

export const ACCURACY_TARGET_KEYS = ["g", "q", "m"] as const;
export type AccuracyTargetKeyId = (typeof ACCURACY_TARGET_KEYS)[number];

export type AccuracyTargetResult = {
  keyId: AccuracyTargetKeyId;
  dxDeg: number;
  dyDeg: number;
  errDeg: number;
};

export type AccuracyCheckPhase =
  | "idle"
  | "waiting_space"
  | "settling"
  | "recording"
  | "done";

export type AccuracyCheckSnapshot = {
  phase: AccuracyCheckPhase;
  targetIndex: number;
  targetKeyId: AccuracyTargetKeyId | null;
  targetPx: { x: number; y: number } | null;
  settleRemainingMs: number;
  recordRemainingMs: number;
  results: AccuracyTargetResult[];
  medianErrDeg: number | null;
  instruction: string;
};

type Sample = { xDeg: number; yDeg: number };

/**
 * State machine for the three-target keyboard accuracy check.
 * Call {@link confirmSpace} on Space; feed gaze degrees via {@link pushSample}.
 */
export class KeyboardAccuracyCheck {
  private phase: AccuracyCheckPhase = "idle";
  private targetIndex = 0;
  private confirmedAtMs: number | null = null;
  private samples: Sample[] = [];
  private results: AccuracyTargetResult[] = [];
  private targets: Array<{
    keyId: AccuracyTargetKeyId;
    xPx: number;
    yPx: number;
    xDeg: number;
    yDeg: number;
  }> = [];
  private lastTMs = 0;

  start(
    targets: Array<{
      keyId: AccuracyTargetKeyId;
      xPx: number;
      yPx: number;
      xDeg: number;
      yDeg: number;
    }>,
  ): void {
    this.targets = targets.slice(0, ACCURACY_TARGET_KEYS.length);
    this.targetIndex = 0;
    this.results = [];
    this.samples = [];
    this.confirmedAtMs = null;
    this.phase = this.targets.length ? "waiting_space" : "done";
  }

  getSnapshot(): AccuracyCheckSnapshot {
    const t = this.targets[this.targetIndex] ?? null;
    let settleRemainingMs = 0;
    let recordRemainingMs = 0;
    if (this.confirmedAtMs != null && this.phase === "settling") {
      settleRemainingMs = Math.max(
        0,
        SPIKE_VALIDATION_SETTLE_MS - (this.lastTMs - this.confirmedAtMs),
      );
    }
    if (this.confirmedAtMs != null && this.phase === "recording") {
      const elapsed =
        this.lastTMs - this.confirmedAtMs - SPIKE_VALIDATION_SETTLE_MS;
      recordRemainingMs = Math.max(0, SPIKE_VALIDATION_RECORD_MS - elapsed);
    }
    const errs = this.results.map((r) => r.errDeg);
    return {
      phase: this.phase,
      targetIndex: this.targetIndex,
      targetKeyId: t?.keyId ?? null,
      targetPx: t ? { x: t.xPx, y: t.yPx } : null,
      settleRemainingMs,
      recordRemainingMs,
      results: [...this.results],
      medianErrDeg: median(errs),
      instruction: this.instruction(),
    };
  }

  private instruction(): string {
    if (this.phase === "done") {
      return "Accuracy check complete.";
    }
    if (this.phase === "waiting_space") {
      const id = this.targets[this.targetIndex]?.keyId?.toUpperCase() ?? "?";
      return `Look at ${id}, then press Space.`;
    }
    if (this.phase === "settling") return "Hold still…";
    if (this.phase === "recording") return "Recording…";
    return "";
  }

  confirmSpace(tMs: number): void {
    if (this.phase !== "waiting_space") return;
    this.confirmedAtMs = tMs;
    this.lastTMs = tMs;
    this.samples = [];
    this.phase = "settling";
  }

  pushSample(options: {
    tMs: number;
    xDeg: number;
    yDeg: number;
  }): AccuracyCheckSnapshot {
    this.lastTMs = options.tMs;
    if (this.phase === "idle" || this.phase === "done") {
      return this.getSnapshot();
    }
    if (this.confirmedAtMs == null) return this.getSnapshot();

    const since = options.tMs - this.confirmedAtMs;
    if (this.phase === "settling") {
      if (since >= SPIKE_VALIDATION_SETTLE_MS) {
        this.phase = "recording";
        this.samples = [];
      }
      return this.getSnapshot();
    }

    if (this.phase === "recording") {
      this.samples.push({ xDeg: options.xDeg, yDeg: options.yDeg });
      if (since >= SPIKE_VALIDATION_SETTLE_MS + SPIKE_VALIDATION_RECORD_MS) {
        this.finishTarget();
      }
    }
    return this.getSnapshot();
  }

  private finishTarget(): void {
    const t = this.targets[this.targetIndex];
    if (!t) {
      this.phase = "done";
      return;
    }
    const mx =
      this.samples.length > 0
        ? this.samples.reduce((s, p) => s + p.xDeg, 0) / this.samples.length
        : t.xDeg;
    const my =
      this.samples.length > 0
        ? this.samples.reduce((s, p) => s + p.yDeg, 0) / this.samples.length
        : t.yDeg;
    const dxDeg = mx - t.xDeg;
    const dyDeg = my - t.yDeg;
    this.results.push({
      keyId: t.keyId,
      dxDeg,
      dyDeg,
      errDeg: Math.hypot(dxDeg, dyDeg),
    });
    this.targetIndex += 1;
    this.samples = [];
    this.confirmedAtMs = null;
    if (this.targetIndex >= this.targets.length) {
      this.phase = "done";
    } else {
      this.phase = "waiting_space";
    }
  }
}

/** Pure helper for tests: mean gaze − target → offset. */
export function computeAccuracyOffset(options: {
  targetDeg: { xDeg: number; yDeg: number };
  samplesDeg: Array<{ xDeg: number; yDeg: number }>;
}): { dxDeg: number; dyDeg: number; errDeg: number } {
  const n = options.samplesDeg.length;
  const mx =
    n > 0
      ? options.samplesDeg.reduce((s, p) => s + p.xDeg, 0) / n
      : options.targetDeg.xDeg;
  const my =
    n > 0
      ? options.samplesDeg.reduce((s, p) => s + p.yDeg, 0) / n
      : options.targetDeg.yDeg;
  const dxDeg = mx - options.targetDeg.xDeg;
  const dyDeg = my - options.targetDeg.yDeg;
  return {
    dxDeg,
    dyDeg,
    errDeg: Math.hypot(dxDeg, dyDeg),
  };
}

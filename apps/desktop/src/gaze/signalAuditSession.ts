import { signalAuditPlan } from "./auditTargets";
import { monotonicNow } from "./clock";
import { extractGazeFeatures, isUsableForCalibration } from "./extractFeatures";
import type { FrameSize } from "./frameGeometry";
import { isUsableFrameSize } from "./frameGeometry";
import {
  analyzeSignalAudit,
  type PointRejectTally,
  type RawAuditObservation,
} from "./signalAudit";
import type { SignalAuditBundle } from "./signalAuditTypes";
import type {
  CalibrationTarget,
  FaceFeaturesV1,
  PlaneBounds,
} from "./types";

export type AuditSessionPhase =
  | "idle"
  | "settling"
  | "point_collecting"
  | "point_failed"
  | "analyzing"
  | "complete"
  | "cancelled";

export type AuditSessionSnapshot = {
  phase: AuditSessionPhase;
  mode: "signal_audit";
  targets: CalibrationTarget[];
  index: number;
  current: CalibrationTarget | null;
  collected: number;
  needed: number;
  rejectedForPoint: number;
  settleRemainingMs: number;
  awaitingDisplay: boolean;
  message: string | null;
  audit: SignalAuditBundle | null;
  progress: number;
  frozenPlane: PlaneBounds | null;
  frozenCameraFrame: FrameSize | null;
  auditSeed: number;
  rawObservationCount: number;
};

export type SignalAuditSessionOptions = {
  samplesPerPoint?: number;
  maxRejectsPerPoint?: number;
  settleMs?: number;
  minSampleSpacingMs?: number;
  maxIrisMotion?: number;
  planeMoveTolerancePx?: number;
  nowMs?: () => number;
  auditSeed?: number;
  meanKeyWidthPx?: number | null;
};

function planesDiffer(a: PlaneBounds, b: PlaneBounds, tol: number): boolean {
  return (
    Math.abs(a.left - b.left) > tol ||
    Math.abs(a.top - b.top) > tol ||
    Math.abs(a.width - b.width) > tol ||
    Math.abs(a.height - b.height) > tol
  );
}

function framesDiffer(a: FrameSize, b: FrameSize, tol = 1): boolean {
  return (
    Math.abs(a.widthPx - b.widthPx) > tol ||
    Math.abs(a.heightPx - b.heightPx) > tol
  );
}

/**
 * Task 03.7 signal-audit collector.
 * Stores raw FaceFeatures only in volatile memory; clears after analyze/cancel/fail.
 */
export class SignalAuditSession {
  private readonly samplesPerPoint: number;
  private readonly maxRejects: number;
  private readonly settleMs: number;
  private readonly minSampleSpacingMs: number;
  private readonly maxIrisMotion: number;
  private readonly planeMoveTolerancePx: number;
  private readonly nowMs: () => number;
  private readonly auditSeed: number;

  private targets: CalibrationTarget[] = [];
  private index = 0;
  private phase: AuditSessionPhase = "idle";
  private pointSamples: RawAuditObservation[] = [];
  private allRaw: RawAuditObservation[] = [];
  private rejectTallies: PointRejectTally[] = [];
  private rejectedForPoint = 0;
  private pointRejectReasons: Record<string, number> = {};
  private message: string | null = null;
  private audit: SignalAuditBundle | null = null;
  private plane: PlaneBounds = { left: 0, top: 0, width: 800, height: 450 };
  private frozenPlane: PlaneBounds | null = null;
  private liveCameraFrame: FrameSize | null = null;
  private frozenCameraFrame: FrameSize | null = null;
  private meanKeyWidthPx: number | null = null;
  private pointShownAtMs: number | null = null;
  private lastAcceptedFeatureTs: number | null = null;
  private lastAcceptedIrisFeatures: number[] | null = null;

  constructor(options: SignalAuditSessionOptions = {}) {
    this.samplesPerPoint = options.samplesPerPoint ?? 8;
    this.maxRejects = options.maxRejectsPerPoint ?? 60;
    this.settleMs = options.settleMs ?? 600;
    this.minSampleSpacingMs = options.minSampleSpacingMs ?? 80;
    this.maxIrisMotion = options.maxIrisMotion ?? 0.1;
    this.planeMoveTolerancePx = options.planeMoveTolerancePx ?? 2;
    this.nowMs = options.nowMs ?? monotonicNow;
    this.auditSeed = options.auditSeed ?? 307;
    this.meanKeyWidthPx = options.meanKeyWidthPx ?? null;
  }

  clock(): () => number {
    return this.nowMs;
  }

  setPlane(plane: PlaneBounds): void {
    this.plane = plane;
    if (
      this.frozenPlane &&
      (this.phase === "settling" ||
        this.phase === "point_collecting" ||
        this.phase === "analyzing")
    ) {
      if (planesDiffer(this.frozenPlane, plane, this.planeMoveTolerancePx)) {
        this.failSession("Calibration plane moved during audit — session invalidated.");
      }
    }
  }

  setCameraFrame(frame: FrameSize | null): void {
    this.liveCameraFrame = isUsableFrameSize(frame) ? { ...frame! } : null;
    if (
      this.frozenCameraFrame &&
      this.liveCameraFrame &&
      (this.phase === "settling" || this.phase === "point_collecting")
    ) {
      if (framesDiffer(this.frozenCameraFrame, this.liveCameraFrame)) {
        this.failSession(
          "Camera frame size changed during audit — geometry freeze violated.",
        );
      }
    }
  }

  setMeanKeyWidthPx(px: number | null): void {
    this.meanKeyWidthPx = px;
  }

  getSnapshot(): AuditSessionSnapshot {
    const current = this.targets[this.index] ?? null;
    const now = this.nowMs();
    let settleRemainingMs = 0;
    let phase = this.phase;
    if (
      (this.phase === "settling" || this.phase === "point_collecting") &&
      this.pointShownAtMs != null
    ) {
      const elapsed = now - this.pointShownAtMs;
      if (elapsed < this.settleMs) {
        settleRemainingMs = Math.max(0, this.settleMs - elapsed);
        phase = "settling";
      } else if (this.phase === "settling") {
        phase = "point_collecting";
      }
    } else if (
      (this.phase === "settling" || this.phase === "point_collecting") &&
      this.pointShownAtMs == null
    ) {
      phase = "settling";
    }
    return {
      phase,
      mode: "signal_audit",
      targets: [...this.targets],
      index: this.index,
      current,
      collected: this.pointSamples.length,
      needed: this.samplesPerPoint,
      rejectedForPoint: this.rejectedForPoint,
      settleRemainingMs,
      awaitingDisplay:
        (this.phase === "settling" || this.phase === "point_collecting") &&
        this.pointShownAtMs == null,
      message: this.message,
      audit: this.audit,
      progress: this.targets.length ? this.index / this.targets.length : 0,
      frozenPlane: this.frozenPlane ? { ...this.frozenPlane } : null,
      frozenCameraFrame: this.frozenCameraFrame
        ? { ...this.frozenCameraFrame }
        : null,
      auditSeed: this.auditSeed,
      rawObservationCount: this.allRaw.length,
    };
  }

  start(): void {
    this.clearRaw();
    this.targets = signalAuditPlan({ seed: this.auditSeed });
    this.index = 0;
    this.pointSamples = [];
    this.allRaw = [];
    this.rejectTallies = [];
    this.rejectedForPoint = 0;
    this.pointRejectReasons = {};
    this.message = null;
    this.audit = null;
    this.frozenPlane = { ...this.plane };
    if (!isUsableFrameSize(this.liveCameraFrame)) {
      this.phase = "point_failed";
      this.message =
        "Signal audit requires a known camera frame size. Start tracking first.";
      return;
    }
    this.frozenCameraFrame = { ...this.liveCameraFrame! };
    this.beginPoint();
  }

  cancel(): void {
    this.clearRaw();
    this.phase = "cancelled";
    this.message = "Signal audit cancelled";
    this.pointSamples = [];
    this.pointShownAtMs = null;
    this.lastAcceptedFeatureTs = null;
    this.lastAcceptedIrisFeatures = null;
    this.frozenPlane = null;
    this.frozenCameraFrame = null;
    this.audit = null;
  }

  retryPoint(): void {
    if (
      this.phase !== "point_failed" &&
      this.phase !== "point_collecting" &&
      this.phase !== "settling"
    ) {
      return;
    }
    if (this.message?.includes("invalidated") || this.message?.includes("freeze")) {
      this.message = "Restart signal audit after keeping plane and camera still.";
      return;
    }
    this.pointSamples = [];
    this.rejectedForPoint = 0;
    this.pointRejectReasons = {};
    this.message = null;
    this.lastAcceptedFeatureTs = null;
    this.lastAcceptedIrisFeatures = null;
    this.pointShownAtMs = null;
    this.phase = "settling";
  }

  notifyTargetDisplayed(atMs?: number): void {
    if (this.phase !== "settling" && this.phase !== "point_collecting") return;
    this.pointShownAtMs = atMs ?? this.nowMs();
    this.phase = "settling";
    this.message = null;
  }

  ingestFeatures(features: FaceFeaturesV1 | null, wallNowMs?: number): AuditSessionSnapshot {
    if (this.phase !== "point_collecting" && this.phase !== "settling") {
      return this.getSnapshot();
    }
    const target = this.targets[this.index];
    if (!target) return this.getSnapshot();

    const now = wallNowMs ?? this.nowMs();
    if (this.pointShownAtMs == null) {
      this.phase = "settling";
      return this.getSnapshot();
    }

    const settleEndsAt = this.pointShownAtMs + this.settleMs;
    if (now < settleEndsAt) {
      this.phase = "settling";
      return this.getSnapshot();
    }
    this.phase = "point_collecting";

    const extracted = extractGazeFeatures(features, {
      frame: this.frozenCameraFrame,
    });
    if (!isUsableForCalibration(extracted) || !extracted.vector || !features) {
      this.recordReject(extracted.validity);
      if (this.rejectedForPoint >= this.maxRejects) {
        this.failPoint(target, extracted.validity);
      }
      return this.getSnapshot();
    }

    const featureTs = extracted.timestamp_ms;
    if (featureTs < settleEndsAt) {
      this.recordReject("pre_settle_frame");
      if (this.rejectedForPoint >= this.maxRejects) {
        this.failPoint(target, "pre_settle_frame");
      }
      return this.getSnapshot();
    }
    if (
      this.lastAcceptedFeatureTs != null &&
      featureTs <= this.lastAcceptedFeatureTs
    ) {
      this.recordReject("stale_frame");
      if (this.rejectedForPoint >= this.maxRejects) {
        this.failPoint(target, "stale_frame");
      }
      return this.getSnapshot();
    }
    if (
      this.lastAcceptedFeatureTs != null &&
      featureTs - this.lastAcceptedFeatureTs < this.minSampleSpacingMs
    ) {
      return this.getSnapshot();
    }

    const irisFeatures = extracted.vector.slice(0, 6);
    if (this.lastAcceptedIrisFeatures) {
      let motion = 0;
      for (let i = 0; i < irisFeatures.length; i += 1) {
        const d = irisFeatures[i]! - this.lastAcceptedIrisFeatures[i]!;
        motion += d * d;
      }
      motion = Math.sqrt(motion);
      if (motion > this.maxIrisMotion) {
        this.recordReject("unstable_fixation");
        if (this.rejectedForPoint >= this.maxRejects) {
          this.failPoint(target, "unstable_fixation");
        }
        return this.getSnapshot();
      }
    }

    // Deep-ish copy landmarks so later frames cannot mutate stored obs.
    const faceCopy: FaceFeaturesV1 = {
      ...features,
      face_landmarks: features.face_landmarks.map((p) => ({ ...p })),
      left_eye: features.left_eye.map((p) => ({ ...p })),
      right_eye: features.right_eye.map((p) => ({ ...p })),
      left_iris: features.left_iris.map((p) => ({ ...p })),
      right_iris: features.right_iris.map((p) => ({ ...p })),
      head_pose: features.head_pose ? { ...features.head_pose } : null,
    };

    this.pointSamples.push({
      targetId: target.id,
      target: { x: target.x, y: target.y },
      revisitOf: target.revisitOf ?? null,
      displayedAtMs: this.pointShownAtMs,
      acceptedAtMs: now,
      featureTimestampMs: featureTs,
      face: faceCopy,
    });
    this.lastAcceptedFeatureTs = featureTs;
    this.lastAcceptedIrisFeatures = irisFeatures;

    if (this.pointSamples.length >= this.samplesPerPoint) {
      this.flushPointRejects(target.id);
      this.allRaw.push(...this.pointSamples);
      this.index += 1;
      if (this.index >= this.targets.length) {
        this.finish();
      } else {
        this.beginPoint();
      }
    }
    return this.getSnapshot();
  }

  /** Test helper: whether volatile raw buffer is empty. */
  hasRawObservations(): boolean {
    return this.allRaw.length > 0 || this.pointSamples.length > 0;
  }

  private beginPoint(): void {
    this.pointSamples = [];
    this.rejectedForPoint = 0;
    this.pointRejectReasons = {};
    this.lastAcceptedFeatureTs = null;
    this.lastAcceptedIrisFeatures = null;
    this.pointShownAtMs = null;
    this.phase = "settling";
    this.message = null;
  }

  private recordReject(reason: string): void {
    this.rejectedForPoint += 1;
    this.pointRejectReasons[reason] =
      (this.pointRejectReasons[reason] ?? 0) + 1;
  }

  private flushPointRejects(targetId: string): void {
    this.rejectTallies.push({
      targetId,
      reasons: { ...this.pointRejectReasons },
      rejectCount: this.rejectedForPoint,
    });
  }

  private failPoint(target: CalibrationTarget, reason: string): void {
    this.flushPointRejects(target.id);
    this.phase = "point_failed";
    this.message = `Audit point ${target.id} failed (${reason}). Retry when fixation is stable.`;
  }

  private failSession(message: string): void {
    this.clearRaw();
    this.phase = "point_failed";
    this.pointShownAtMs = null;
    this.pointSamples = [];
    this.message = message;
  }

  private finish(): void {
    this.phase = "analyzing";
    try {
      this.audit = analyzeSignalAudit({
        raw: this.allRaw,
        targets: this.targets,
        frozenPlane: this.frozenPlane ?? this.plane,
        frozenCameraFrame: this.frozenCameraFrame,
        rejectTallies: this.rejectTallies,
        auditSeed: this.auditSeed,
        meanKeyWidthPx: this.meanKeyWidthPx,
        dataSource: "session_held_out",
      });
      this.phase = "complete";
      this.message =
        "Signal audit complete. Export aggregate JSON for research-lead review. Raw frames cleared.";
    } catch (err) {
      this.message = err instanceof Error ? err.message : String(err);
      this.phase = "point_failed";
    } finally {
      this.clearRaw();
    }
  }

  private clearRaw(): void {
    this.allRaw = [];
    this.pointSamples = [];
  }
}

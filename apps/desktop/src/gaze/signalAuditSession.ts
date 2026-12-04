import {
  auditCollectionGate,
  irisCentersMotion,
} from "./auditCollectionGate";
import { freshAuditSeed, signalAuditPlan } from "./auditTargets";
import { monotonicNow } from "./clock";
import type { FrameSize } from "./frameGeometry";
import { isUsableFrameSize } from "./frameGeometry";
import {
  analyzeSignalAudit,
  type PointRejectTally,
  type RawAuditObservation,
} from "./signalAudit";
import type {
  SignalAuditBundle,
  TargetRenderMeasurement,
} from "./signalAuditTypes";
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
  | "cancelled"
  /** Terminal geometry/protocol failure — requires full restart. */
  | "invalidated";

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
  /** True when session requires Start signal audit again. */
  requiresRestart: boolean;
};

export type SignalAuditSessionOptions = {
  samplesPerPoint?: number;
  maxRejectsPerPoint?: number;
  settleMs?: number;
  minSampleSpacingMs?: number;
  maxIrisMotion?: number;
  planeMoveTolerancePx?: number;
  nowMs?: () => number;
  /** Injected seed for tests; production uses freshAuditSeed(). */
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

function mergeTally(
  into: PointRejectTally,
  add: { reasons: Record<string, number>; rejectCount: number },
): PointRejectTally {
  const reasons = { ...into.reasons };
  for (const [r, c] of Object.entries(add.reasons)) {
    reasons[r] = (reasons[r] ?? 0) + c;
  }
  return {
    targetId: into.targetId,
    reasons,
    rejectCount: into.rejectCount + add.rejectCount,
  };
}

/**
 * Task 03.7 signal-audit collector.
 * Raw FaceFeatures stay volatile; cleared after analyze / cancel / invalidate.
 */
export class SignalAuditSession {
  private readonly samplesPerPoint: number;
  private readonly maxRejects: number;
  private readonly settleMs: number;
  private readonly minSampleSpacingMs: number;
  private readonly maxIrisMotion: number;
  private readonly planeMoveTolerancePx: number;
  private readonly nowMs: () => number;
  private readonly seedOverride: number | null;

  private auditSeed = 0;
  private targets: CalibrationTarget[] = [];
  private index = 0;
  private phase: AuditSessionPhase = "idle";
  private pointSamples: RawAuditObservation[] = [];
  private allRaw: RawAuditObservation[] = [];
  /** Cumulative rejects per target across retries. */
  private rejectByTarget = new Map<string, PointRejectTally>();
  private rejectedForPoint = 0;
  private pointRejectReasons: Record<string, number> = {};
  private message: string | null = null;
  private audit: SignalAuditBundle | null = null;
  private plane: PlaneBounds = { left: 0, top: 0, width: 800, height: 450 };
  private keyboardPlane: PlaneBounds | null = null;
  private frozenPlane: PlaneBounds | null = null;
  private frozenKeyboardPlane: PlaneBounds | null = null;
  private liveCameraFrame: FrameSize | null = null;
  private frozenCameraFrame: FrameSize | null = null;
  private meanKeyWidthPx: number | null = null;
  private pointShownAtMs: number | null = null;
  private pointRender: TargetRenderMeasurement | null = null;
  private lastAcceptedFeatureTs: number | null = null;
  private lastAcceptedFace: FaceFeaturesV1 | null = null;

  constructor(options: SignalAuditSessionOptions = {}) {
    this.samplesPerPoint = options.samplesPerPoint ?? 8;
    this.maxRejects = options.maxRejectsPerPoint ?? 60;
    this.settleMs = options.settleMs ?? 600;
    this.minSampleSpacingMs = options.minSampleSpacingMs ?? 80;
    this.maxIrisMotion = options.maxIrisMotion ?? 0.1;
    this.planeMoveTolerancePx = options.planeMoveTolerancePx ?? 2;
    this.nowMs = options.nowMs ?? monotonicNow;
    this.seedOverride =
      options.auditSeed != null ? options.auditSeed >>> 0 : null;
    this.meanKeyWidthPx = options.meanKeyWidthPx ?? null;
  }

  clock(): () => number {
    return this.nowMs;
  }

  setPlane(plane: PlaneBounds): AuditSessionSnapshot {
    this.plane = plane;
    if (this.frozenPlane && this.geometryGuardActive()) {
      if (planesDiffer(this.frozenPlane, plane, this.planeMoveTolerancePx)) {
        return this.invalidate(
          "Calibration plane moved during audit — session invalidated. Restart required.",
        );
      }
    }
    return this.getSnapshot();
  }

  setKeyboardPlane(plane: PlaneBounds | null): void {
    this.keyboardPlane = plane ? { ...plane } : null;
  }

  setCameraFrame(frame: FrameSize | null): AuditSessionSnapshot {
    const usable = isUsableFrameSize(frame) ? { ...frame! } : null;
    this.liveCameraFrame = usable;
    if (this.frozenCameraFrame && this.geometryGuardActive()) {
      if (!usable) {
        return this.invalidate(
          "Camera frame lost during audit — session invalidated. Restart required.",
        );
      }
      if (framesDiffer(this.frozenCameraFrame, usable)) {
        return this.invalidate(
          "Camera frame size changed during audit — geometry freeze violated. Restart required.",
        );
      }
    }
    return this.getSnapshot();
  }

  setMeanKeyWidthPx(px: number | null): void {
    this.meanKeyWidthPx = px;
  }

  /** Cancel + clear when tracking stops or the panel unmounts. */
  dispose(): AuditSessionSnapshot {
    this.clearRaw();
    if (
      this.phase === "settling" ||
      this.phase === "point_collecting" ||
      this.phase === "point_failed" ||
      this.phase === "analyzing"
    ) {
      this.phase = "cancelled";
      this.message = "Signal audit cancelled (tracking stopped or panel closed).";
    }
    this.pointShownAtMs = null;
    this.pointRender = null;
    this.lastAcceptedFeatureTs = null;
    this.lastAcceptedFace = null;
    this.frozenPlane = null;
    this.frozenCameraFrame = null;
    this.frozenKeyboardPlane = null;
    return this.getSnapshot();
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
      requiresRestart: this.phase === "invalidated",
    };
  }

  start(): AuditSessionSnapshot {
    this.clearRaw();
    this.clearFrozenGeometry();
    this.auditSeed =
      this.seedOverride != null
        ? this.seedOverride
        : freshAuditSeed(this.nowMs());
    this.targets = signalAuditPlan({ seed: this.auditSeed });
    this.index = 0;
    this.rejectByTarget = new Map();
    this.rejectedForPoint = 0;
    this.pointRejectReasons = {};
    this.message = null;
    this.audit = null;
    this.pointRender = null;
    this.pointShownAtMs = null;
    if (!isUsableFrameSize(this.liveCameraFrame)) {
      // Not retryable: retryPoint must not collect under unknown geometry.
      this.phase = "idle";
      this.message =
        "Signal audit requires a known camera frame size. Start tracking first.";
      return this.getSnapshot();
    }
    this.frozenPlane = { ...this.plane };
    this.frozenKeyboardPlane = this.keyboardPlane
      ? { ...this.keyboardPlane }
      : null;
    this.frozenCameraFrame = { ...this.liveCameraFrame! };
    this.beginPoint();
    return this.getSnapshot();
  }

  cancel(): AuditSessionSnapshot {
    this.clearRaw();
    this.phase = "cancelled";
    this.message = "Signal audit cancelled";
    this.pointSamples = [];
    this.pointShownAtMs = null;
    this.pointRender = null;
    this.lastAcceptedFeatureTs = null;
    this.lastAcceptedFace = null;
    this.frozenPlane = null;
    this.frozenCameraFrame = null;
    this.frozenKeyboardPlane = null;
    this.audit = null;
    return this.getSnapshot();
  }

  /**
   * Recoverable point failure only. Geometry invalidation is terminal.
   * Requires known frozen + live camera dimensions before collecting again.
   */
  retryPoint(): AuditSessionSnapshot {
    if (this.phase === "invalidated") {
      this.message =
        "Session invalidated — start a new signal audit (full restart).";
      return this.getSnapshot();
    }
    if (this.phase !== "point_failed") {
      return this.getSnapshot();
    }
    if (
      !this.frozenPlane ||
      !isUsableFrameSize(this.frozenCameraFrame) ||
      !isUsableFrameSize(this.liveCameraFrame)
    ) {
      return this.invalidate(
        "Camera or plane geometry unknown during retry — session invalidated. Restart required.",
      );
    }
    if (framesDiffer(this.frozenCameraFrame!, this.liveCameraFrame!)) {
      return this.invalidate(
        "Camera frame size changed before retry — geometry freeze violated. Restart required.",
      );
    }
    // Keep cumulative rejectByTarget + completed allRaw; discard attempt state.
    this.discardInProgressPointObservations();
    this.rejectedForPoint = 0;
    this.pointRejectReasons = {};
    this.message = null;
    this.pointShownAtMs = null;
    this.pointRender = null;
    this.phase = "settling";
    return this.getSnapshot();
  }

  /**
   * rAF acknowledgement of painted target + optional DOM measurement vs frozen plane.
   * This is not physical photon presentation time.
   */
  notifyTargetDisplayed(
    atMs?: number,
    measurement?: TargetRenderMeasurement | null,
  ): AuditSessionSnapshot {
    if (this.phase === "invalidated") return this.getSnapshot();
    if (this.phase !== "settling" && this.phase !== "point_collecting") {
      return this.getSnapshot();
    }
    this.pointShownAtMs = atMs ?? this.nowMs();
    this.pointRender = measurement ?? null;
    this.phase = "settling";
    this.message = null;
    return this.getSnapshot();
  }

  ingestFeatures(
    features: FaceFeaturesV1 | null,
    wallNowMs?: number,
  ): AuditSessionSnapshot {
    if (this.phase === "invalidated") return this.getSnapshot();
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

    const gate = auditCollectionGate(features);
    if (!gate.ok || !features) {
      this.recordReject(gate.ok ? "null_frame" : gate.reason);
      if (this.rejectedForPoint >= this.maxRejects) {
        this.failPoint(target, gate.ok ? "null_frame" : gate.reason);
      }
      return this.getSnapshot();
    }

    const featureTs = features.timestamp_ms;
    if (featureTs < settleEndsAt) {
      this.recordReject("pre_settle_frame");
      if (this.rejectedForPoint >= this.maxRejects) {
        this.failPoint(target, "pre_settle_frame");
      }
      return this.getSnapshot();
    }
    // Future / non-monotonic feature clocks relative to session accept time.
    if (featureTs > now + 250) {
      this.recordReject("future_frame");
      if (this.rejectedForPoint >= this.maxRejects) {
        this.failPoint(target, "future_frame");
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

    if (this.lastAcceptedFace) {
      const motion = irisCentersMotion(this.lastAcceptedFace, features);
      if (motion != null && motion > this.maxIrisMotion) {
        this.recordReject("unstable_fixation");
        if (this.rejectedForPoint >= this.maxRejects) {
          this.failPoint(target, "unstable_fixation");
        }
        return this.getSnapshot();
      }
    }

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
      settleEndsAtMs: settleEndsAt,
      acceptedAtMs: now,
      featureTimestampMs: featureTs,
      render: this.pointRender,
      face: faceCopy,
    });
    this.lastAcceptedFeatureTs = featureTs;
    this.lastAcceptedFace = faceCopy;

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

  hasRawObservations(): boolean {
    return (
      this.allRaw.length > 0 ||
      this.pointSamples.length > 0 ||
      this.lastAcceptedFace != null
    );
  }

  /** Geometry must stay frozen across collection, recoverable failure, and analyze. */
  private geometryGuardActive(): boolean {
    return (
      this.phase === "settling" ||
      this.phase === "point_collecting" ||
      this.phase === "point_failed" ||
      this.phase === "analyzing"
    );
  }

  private beginPoint(): void {
    this.discardInProgressPointObservations();
    this.rejectedForPoint = 0;
    this.pointRejectReasons = {};
    this.pointShownAtMs = null;
    this.pointRender = null;
    this.phase = "settling";
    this.message = null;
  }

  private recordReject(reason: string): void {
    this.rejectedForPoint += 1;
    this.pointRejectReasons[reason] =
      (this.pointRejectReasons[reason] ?? 0) + 1;
  }

  private flushPointRejects(targetId: string): void {
    const add = {
      reasons: { ...this.pointRejectReasons },
      rejectCount: this.rejectedForPoint,
    };
    const prev = this.rejectByTarget.get(targetId) ?? {
      targetId,
      reasons: {},
      rejectCount: 0,
    };
    this.rejectByTarget.set(targetId, mergeTally(prev, add));
  }

  private failPoint(target: CalibrationTarget, reason: string): void {
    this.flushPointRejects(target.id);
    // Discard incomplete attempt observations; keep completed allRaw for retry.
    this.discardInProgressPointObservations();
    this.phase = "point_failed";
    this.message = `Audit point ${target.id} failed (${reason}). Retry when fixation is stable.`;
  }

  private invalidate(message: string): AuditSessionSnapshot {
    this.clearRaw();
    this.phase = "invalidated";
    this.pointShownAtMs = null;
    this.pointRender = null;
    this.message = message;
    return this.getSnapshot();
  }

  private finish(): void {
    this.phase = "analyzing";
    try {
      this.audit = analyzeSignalAudit({
        raw: this.allRaw,
        targets: this.targets,
        frozenPlane: this.frozenPlane ?? this.plane,
        frozenKeyboardPlane: this.frozenKeyboardPlane,
        frozenCameraFrame: this.frozenCameraFrame,
        rejectTallies: [...this.rejectByTarget.values()],
        auditSeed: this.auditSeed,
        meanKeyWidthPx: this.meanKeyWidthPx,
        settleMs: this.settleMs,
        dataSource: "session_held_out",
      });
      this.phase = "complete";
      this.message =
        "Signal audit complete. Export aggregate JSON for research-lead review. Raw frames cleared.";
    } catch (err) {
      this.clearRaw();
      this.phase = "invalidated";
      this.message = `${
        err instanceof Error ? err.message : String(err)
      } — analysis failed; restart required.`;
    } finally {
      this.clearRaw();
    }
  }

  /** Drop incomplete per-point samples + last accepted face; keep completed allRaw. */
  private discardInProgressPointObservations(): void {
    this.pointSamples = [];
    this.lastAcceptedFeatureTs = null;
    this.lastAcceptedFace = null;
  }

  private clearFrozenGeometry(): void {
    this.frozenPlane = null;
    this.frozenCameraFrame = null;
    this.frozenKeyboardPlane = null;
  }

  private clearRaw(): void {
    this.allRaw = [];
    this.pointSamples = [];
    this.lastAcceptedFeatureTs = null;
    this.lastAcceptedFace = null;
  }
}

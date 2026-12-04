import {
  auditCollectionGate,
  irisCentersMotion,
} from "./auditCollectionGate";
import { monotonicNow } from "./clock";
import type { FrameSize } from "./frameGeometry";
import { isUsableFrameSize } from "./frameGeometry";
import {
  analyzeFullScreenFeasibility,
  type RawHeadPoseObservation,
} from "./fullScreenFeasibility";
import {
  expectedPoseForBlock,
  freshAuditSeed,
  fullScreenFeasibilityPlan,
  isJitterBlockId,
  JITTER_FIXATION_MS,
} from "./fullScreenFeasibilityTargets";
import type {
  FrozenDisplayGeometry,
  FullScreenFeasibilityBundle,
  PhysicalDisplayConfig,
} from "./fullScreenFeasibilityTypes";
import type { PointRejectTally } from "./signalAudit";
import type { TargetRenderMeasurement } from "./signalAuditTypes";
import type {
  CalibrationTarget,
  FaceFeaturesV1,
  PlaneBounds,
} from "./types";
import type { WindowGeometrySnapshot } from "../lib/windowGeometry";

export type FullscreenSessionPhase =
  | "idle"
  | "settling"
  | "point_collecting"
  | "point_failed"
  | "analyzing"
  | "complete"
  | "cancelled"
  | "invalidated";

export type FullscreenSessionSnapshot = {
  phase: FullscreenSessionPhase;
  mode: "fullscreen_feasibility";
  targets: CalibrationTarget[];
  index: number;
  current: CalibrationTarget | null;
  collected: number;
  needed: number;
  rejectedForPoint: number;
  settleRemainingMs: number;
  awaitingDisplay: boolean;
  message: string | null;
  bundle: FullScreenFeasibilityBundle | null;
  progress: number;
  frozenPlane: PlaneBounds | null;
  frozenCameraFrame: FrameSize | null;
  frozenWindow: WindowGeometrySnapshot | null;
  experimentSeed: number;
  rawObservationCount: number;
  requiresRestart: boolean;
  poseVerifyRejectCount: number;
};

export type FullscreenSessionOptions = {
  samplesPerPoint?: number;
  maxRejectsPerPoint?: number;
  settleMs?: number;
  minSampleSpacingMs?: number;
  maxIrisMotion?: number;
  planeMoveTolerancePx?: number;
  nowMs?: () => number;
  experimentSeed?: number;
  meanKeyWidthPx?: number | null;
  physicalDisplay?: PhysicalDisplayConfig;
  /** Min |Δ| vs neutral for controlled-pose acceptance (degrees). */
  poseVerifyMinAbsDeltaDeg?: number;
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
 * Task 03.11 fullscreen gaze feasibility collector.
 * Freezes window + plane + camera + DPR; verifies controlled poses; clears raw after analyze.
 */
export class FullScreenFeasibilitySession {
  private readonly samplesPerPoint: number;
  private readonly maxRejects: number;
  private readonly settleMs: number;
  private readonly minSampleSpacingMs: number;
  private readonly maxIrisMotion: number;
  private readonly planeMoveTolerancePx: number;
  private readonly nowMs: () => number;
  private readonly seedOverride: number | null;
  private readonly poseVerifyMinAbsDeltaDeg: number;

  private experimentSeed = 0;
  private targets: CalibrationTarget[] = [];
  private index = 0;
  private phase: FullscreenSessionPhase = "idle";
  private pointSamples: RawHeadPoseObservation[] = [];
  private allRaw: RawHeadPoseObservation[] = [];
  private rejectByTarget = new Map<string, PointRejectTally>();
  private rejectedForPoint = 0;
  private pointRejectReasons: Record<string, number> = {};
  private message: string | null = null;
  private bundle: FullScreenFeasibilityBundle | null = null;
  private plane: PlaneBounds = { left: 0, top: 0, width: 800, height: 450 };
  private frozenPlane: PlaneBounds | null = null;
  private liveCameraFrame: FrameSize | null = null;
  private frozenCameraFrame: FrameSize | null = null;
  private frozenWindow: WindowGeometrySnapshot | null = null;
  private frozenDpr = 1;
  private meanKeyWidthPx: number | null = null;
  private physicalDisplay: PhysicalDisplayConfig = {
    widthMm: 300,
    heightMm: 200,
    viewingDistanceMm: 550,
  };
  private pointShownAtMs: number | null = null;
  private pointRender: TargetRenderMeasurement | null = null;
  private lastAcceptedFeatureTs: number | null = null;
  private lastAcceptedFace: FaceFeaturesV1 | null = null;
  private poseVerifyRejectCount = 0;
  private neutralYawBaseline: number | null = null;
  private neutralPitchBaseline: number | null = null;

  constructor(options: FullscreenSessionOptions = {}) {
    this.samplesPerPoint = options.samplesPerPoint ?? 8;
    this.maxRejects = options.maxRejectsPerPoint ?? 80;
    this.settleMs = options.settleMs ?? 600;
    this.minSampleSpacingMs = options.minSampleSpacingMs ?? 80;
    this.maxIrisMotion = options.maxIrisMotion ?? 0.1;
    this.planeMoveTolerancePx = options.planeMoveTolerancePx ?? 2;
    this.nowMs = options.nowMs ?? monotonicNow;
    this.seedOverride =
      options.experimentSeed != null ? options.experimentSeed >>> 0 : null;
    this.meanKeyWidthPx = options.meanKeyWidthPx ?? null;
    this.poseVerifyMinAbsDeltaDeg = options.poseVerifyMinAbsDeltaDeg ?? 6;
    if (options.physicalDisplay) {
      this.physicalDisplay = { ...options.physicalDisplay };
    }
  }

  clock(): () => number {
    return this.nowMs;
  }

  setPhysicalDisplay(cfg: PhysicalDisplayConfig): void {
    this.physicalDisplay = { ...cfg };
  }

  setPlane(plane: PlaneBounds): FullscreenSessionSnapshot {
    this.plane = plane;
    if (this.frozenPlane && this.geometryGuardActive()) {
      if (planesDiffer(this.frozenPlane, plane, this.planeMoveTolerancePx)) {
        return this.invalidate(
          "Fullscreen plane moved during feasibility — session invalidated. Restart required.",
        );
      }
    }
    return this.getSnapshot();
  }

  setKeyboardPlane(plane: PlaneBounds | null): void {
    void plane;
  }

  setCameraFrame(frame: FrameSize | null): FullscreenSessionSnapshot {
    const usable = isUsableFrameSize(frame) ? { ...frame! } : null;
    this.liveCameraFrame = usable;
    if (this.frozenCameraFrame && this.geometryGuardActive()) {
      if (!usable) {
        return this.invalidate(
          "Camera frame lost during feasibility — session invalidated. Restart required.",
        );
      }
      if (framesDiffer(this.frozenCameraFrame, usable)) {
        return this.invalidate(
          "Camera frame size changed during feasibility — geometry freeze violated. Restart required.",
        );
      }
    }
    return this.getSnapshot();
  }

  setMeanKeyWidthPx(px: number | null): void {
    this.meanKeyWidthPx = px;
  }

  /** Call when window geometry or DPR changes during an active run. */
  notifyWindowGeometry(
    live: WindowGeometrySnapshot,
    devicePixelRatio: number,
  ): FullscreenSessionSnapshot {
    if (!this.geometryGuardActive() || !this.frozenWindow) {
      return this.getSnapshot();
    }
    const posTol = 2;
    const sizeTol = 2;
    const scaleTol = 0.01;
    const w = this.frozenWindow;
    if (
      Math.abs(live.outerX - w.outerX) > posTol ||
      Math.abs(live.outerY - w.outerY) > posTol ||
      Math.abs(live.outerWidth - w.outerWidth) > sizeTol ||
      Math.abs(live.outerHeight - w.outerHeight) > sizeTol ||
      Math.abs(live.scaleFactor - w.scaleFactor) > scaleTol ||
      live.fullscreen !== w.fullscreen ||
      Math.abs(devicePixelRatio - this.frozenDpr) > scaleTol
    ) {
      return this.invalidate(
        "Window position/size/DPR/fullscreen changed — geometry freeze violated. Restart required.",
      );
    }
    return this.getSnapshot();
  }

  dispose(): FullscreenSessionSnapshot {
    this.clearRaw();
    if (
      this.phase === "settling" ||
      this.phase === "point_collecting" ||
      this.phase === "point_failed" ||
      this.phase === "analyzing"
    ) {
      this.phase = "cancelled";
      this.message =
        "Fullscreen feasibility cancelled (tracking stopped or panel closed).";
    }
    this.pointShownAtMs = null;
    this.pointRender = null;
    this.lastAcceptedFeatureTs = null;
    this.lastAcceptedFace = null;
    this.frozenPlane = null;
    this.frozenCameraFrame = null;
    this.frozenWindow = null;
    return this.getSnapshot();
  }

  getSnapshot(): FullscreenSessionSnapshot {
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
    const needed = current && isJitterBlockId(current.blockId)
      ? Math.max(
          this.samplesPerPoint,
          Math.ceil(JITTER_FIXATION_MS / Math.max(16, this.minSampleSpacingMs)),
        )
      : this.samplesPerPoint;
    return {
      phase,
      mode: "fullscreen_feasibility",
      targets: [...this.targets],
      index: this.index,
      current,
      collected: this.pointSamples.length,
      needed,
      rejectedForPoint: this.rejectedForPoint,
      settleRemainingMs,
      awaitingDisplay:
        (this.phase === "settling" || this.phase === "point_collecting") &&
        this.pointShownAtMs == null,
      message: this.message,
      bundle: this.bundle,
      progress: this.targets.length ? this.index / this.targets.length : 0,
      frozenPlane: this.frozenPlane ? { ...this.frozenPlane } : null,
      frozenCameraFrame: this.frozenCameraFrame
        ? { ...this.frozenCameraFrame }
        : null,
      frozenWindow: this.frozenWindow ? { ...this.frozenWindow } : null,
      experimentSeed: this.experimentSeed,
      rawObservationCount: this.allRaw.length,
      requiresRestart: this.phase === "invalidated",
      poseVerifyRejectCount: this.poseVerifyRejectCount,
    };
  }

  start(options: {
    frozenWindow: WindowGeometrySnapshot;
    devicePixelRatio: number;
  }): FullscreenSessionSnapshot {
    this.clearRaw();
    this.clearFrozenGeometry();
    this.experimentSeed =
      this.seedOverride != null
        ? this.seedOverride
        : freshAuditSeed(this.nowMs());
    this.targets = fullScreenFeasibilityPlan({ seed: this.experimentSeed });
    this.index = 0;
    this.rejectByTarget = new Map();
    this.rejectedForPoint = 0;
    this.pointRejectReasons = {};
    this.message = null;
    this.bundle = null;
    this.pointRender = null;
    this.pointShownAtMs = null;
    this.poseVerifyRejectCount = 0;
    this.neutralYawBaseline = null;
    this.neutralPitchBaseline = null;
    if (!isUsableFrameSize(this.liveCameraFrame)) {
      this.phase = "idle";
      this.message =
        "Fullscreen feasibility requires a known camera frame size. Start tracking first.";
      return this.getSnapshot();
    }
    if (
      !(this.physicalDisplay.widthMm > 0) ||
      !(this.physicalDisplay.heightMm > 0) ||
      !(this.physicalDisplay.viewingDistanceMm > 0)
    ) {
      this.phase = "idle";
      this.message =
        "Enter positive display width/height mm and viewing distance before starting.";
      return this.getSnapshot();
    }
    this.frozenPlane = { ...this.plane };
    this.frozenCameraFrame = { ...this.liveCameraFrame! };
    this.frozenWindow = { ...options.frozenWindow };
    this.frozenDpr = options.devicePixelRatio;
    this.beginPoint();
    return this.getSnapshot();
  }

  cancel(): FullscreenSessionSnapshot {
    this.clearRaw();
    this.phase = "cancelled";
    this.message = "Fullscreen feasibility cancelled";
    this.pointSamples = [];
    this.pointShownAtMs = null;
    this.pointRender = null;
    this.lastAcceptedFeatureTs = null;
    this.lastAcceptedFace = null;
    this.frozenPlane = null;
    this.frozenCameraFrame = null;
    this.frozenWindow = null;
    this.bundle = null;
    return this.getSnapshot();
  }

  retryPoint(): FullscreenSessionSnapshot {
    if (this.phase === "invalidated") {
      this.message =
        "Session invalidated — start a new fullscreen feasibility (full restart).";
      return this.getSnapshot();
    }
    if (this.phase !== "point_failed") return this.getSnapshot();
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
    this.discardInProgressPointObservations();
    this.rejectedForPoint = 0;
    this.pointRejectReasons = {};
    this.message = null;
    this.pointShownAtMs = null;
    this.pointRender = null;
    this.phase = "settling";
    return this.getSnapshot();
  }

  notifyTargetDisplayed(
    atMs?: number,
    measurement?: TargetRenderMeasurement | null,
  ): FullscreenSessionSnapshot {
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
  ): FullscreenSessionSnapshot {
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
        // Jitter blocks intentionally measure motion — skip unstable gate there.
        if (!isJitterBlockId(target.blockId)) {
          this.recordReject("unstable_fixation");
          if (this.rejectedForPoint >= this.maxRejects) {
            this.failPoint(target, "unstable_fixation");
          }
          return this.getSnapshot();
        }
      }
    }

    if (!this.acceptPose(target, features)) {
      this.poseVerifyRejectCount += 1;
      this.recordReject("pose_not_achieved");
      if (this.rejectedForPoint >= this.maxRejects) {
        this.failPoint(target, "pose_not_achieved");
      }
      return this.getSnapshot();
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
      blockId: target.blockId ?? null,
      headCue: target.headCue ?? null,
      displayedAtMs: this.pointShownAtMs,
      settleEndsAtMs: settleEndsAt,
      acceptedAtMs: now,
      featureTimestampMs: featureTs,
      render: this.pointRender,
      face: faceCopy,
    });
    this.lastAcceptedFeatureTs = featureTs;
    this.lastAcceptedFace = faceCopy;

    if (target.blockId === "neutral_train" && faceCopy.head_pose) {
      // Running mean baseline for later pose verification.
      const y = faceCopy.head_pose.yaw;
      const p = faceCopy.head_pose.pitch;
      this.neutralYawBaseline =
        this.neutralYawBaseline == null
          ? y
          : 0.9 * this.neutralYawBaseline + 0.1 * y;
      this.neutralPitchBaseline =
        this.neutralPitchBaseline == null
          ? p
          : 0.9 * this.neutralPitchBaseline + 0.1 * p;
    }

    const done = isJitterBlockId(target.blockId)
      ? now - settleEndsAt >= JITTER_FIXATION_MS &&
        this.pointSamples.length >= this.samplesPerPoint
      : this.pointSamples.length >= this.samplesPerPoint;

    if (done) {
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

  private acceptPose(
    target: CalibrationTarget,
    features: FaceFeaturesV1,
  ): boolean {
    const expected = expectedPoseForBlock(target.blockId);
    if (expected.primaryAxis === "none") return true;
    if (!features.head_pose) return false;
    const nYaw = this.neutralYawBaseline ?? 0;
    const nPitch = this.neutralPitchBaseline ?? 0;
    const dYaw = features.head_pose.yaw - nYaw;
    const dPitch = features.head_pose.pitch - nPitch;
    const min = Math.max(
      this.poseVerifyMinAbsDeltaDeg,
      expected.minAbsDeltaDeg,
    );
    if (expected.primaryAxis === "pitch") {
      return Math.abs(dPitch) >= min && Math.sign(dPitch) === expected.sign;
    }
    return Math.abs(dYaw) >= min && Math.sign(dYaw) === expected.sign;
  }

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
    this.discardInProgressPointObservations();
    this.phase = "point_failed";
    this.message = `Fullscreen point ${target.id} failed (${reason}). Retry when stable / pose achieved.`;
  }

  private invalidate(message: string): FullscreenSessionSnapshot {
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
      const frozenDisplay: FrozenDisplayGeometry = {
        window: this.frozenWindow!,
        plane: this.frozenPlane ?? this.plane,
        camera: this.frozenCameraFrame!,
        devicePixelRatio: this.frozenDpr,
      };
      this.bundle = analyzeFullScreenFeasibility({
        raw: this.allRaw,
        targets: this.targets,
        frozenDisplay,
        physicalDisplay: this.physicalDisplay,
        rejectTallies: [...this.rejectByTarget.values()],
        experimentSeed: this.experimentSeed,
        meanKeyWidthPx: this.meanKeyWidthPx,
        settleMs: this.settleMs,
        poseVerifyRejectCount: this.poseVerifyRejectCount,
        dataSource: "session_held_out",
      });
      this.phase = "complete";
      this.message =
        "Fullscreen feasibility complete. Export aggregate JSON. Raw frames cleared.";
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

  private discardInProgressPointObservations(): void {
    this.pointSamples = [];
    this.lastAcceptedFeatureTs = null;
    this.lastAcceptedFace = null;
  }

  private clearFrozenGeometry(): void {
    this.frozenPlane = null;
    this.frozenCameraFrame = null;
    this.frozenWindow = null;
  }

  private clearRaw(): void {
    this.allRaw = [];
    this.pointSamples = [];
    this.lastAcceptedFeatureTs = null;
    this.lastAcceptedFace = null;
  }
}

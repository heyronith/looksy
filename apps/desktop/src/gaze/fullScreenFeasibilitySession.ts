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
  locationKeyForTarget,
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
import {
  geometrySnapshotsDiffer,
  type WindowGeometrySnapshot,
} from "../lib/windowGeometry";

export type FullscreenSessionPhase =
  | "idle"
  | "preparing"
  | "settling"
  | "point_collecting"
  | "point_failed"
  | "analyzing"
  | "complete"
  | "cancelled"
  | "invalidated";

export type PoseLiveFeedback = {
  expectedKind: string;
  hasBaseline: boolean;
  deltaYaw: number | null;
  deltaPitch: number | null;
  deltaRoll: number | null;
  primaryOk: boolean | null;
  secondaryOk: boolean | null;
  message: string;
};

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
  poseVerifyAcceptedCount: number;
  poseFeedback: PoseLiveFeedback | null;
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
  /** Min |Δ| vs matched neutral for controlled-pose acceptance (degrees). */
  poseVerifyMinAbsDeltaDeg?: number;
};

type NeutralBaseline = {
  yaw: number;
  pitch: number;
  roll: number;
  n: number;
  locationKey: string;
  targetId: string;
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
 * Preparing → freeze after stable fullscreen DOM → verify matched-neutral poses.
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
  private physicalDisplay: PhysicalDisplayConfig = {
    widthMm: 300,
    heightMm: 200,
    viewingDistanceMm: 550,
    confirmed: false,
  };
  private pointShownAtMs: number | null = null;
  private pointRender: TargetRenderMeasurement | null = null;
  private lastAcceptedFeatureTs: number | null = null;
  private lastAcceptedFace: FaceFeaturesV1 | null = null;
  private poseVerifyRejectCount = 0;
  private poseVerifyAcceptedCount = 0;
  private poseFeedback: PoseLiveFeedback | null = null;
  /** Matched-location baselines from completed valid neutral_train visits only. */
  private neutralBaselines = new Map<string, NeutralBaseline>();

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
    void options.meanKeyWidthPx;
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
    // Fullscreen keys come from confirmed physical keyWidthMm in analysis —
    // ignore Settings-keyboard px to avoid a hidden coordinate mismatch.
    void px;
  }

  /** Call when window geometry or DPR changes during an active run. */
  notifyWindowGeometry(
    live: WindowGeometrySnapshot | null,
    devicePixelRatio: number,
  ): FullscreenSessionSnapshot {
    if (!this.geometryGuardActive() || !this.frozenWindow) {
      return this.getSnapshot();
    }
    if (!live) {
      return this.invalidate(
        "Window geometry read failed — fail-closed invalidate. Restart required.",
      );
    }
    if (
      geometrySnapshotsDiffer(this.frozenWindow, live) ||
      Math.abs(devicePixelRatio - this.frozenDpr) > 0.01
    ) {
      return this.invalidate(
        "Window position/size/inner/DPR/fullscreen/decorations changed — geometry freeze violated. Restart required.",
      );
    }
    return this.getSnapshot();
  }

  dispose(): FullscreenSessionSnapshot {
    this.clearRaw();
    if (
      this.phase === "preparing" ||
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
    this.poseFeedback = null;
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
    const needed =
      current && isJitterBlockId(current.blockId)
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
      poseVerifyAcceptedCount: this.poseVerifyAcceptedCount,
      poseFeedback: this.poseFeedback ? { ...this.poseFeedback } : null,
    };
  }

  /**
   * Enter preparing: plan targets, but do not freeze geometry yet.
   * Caller must await native fullscreen + stable plane, then commitStart.
   */
  beginPreparing(): FullscreenSessionSnapshot {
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
    this.message = "Preparing fullscreen — waiting for stable geometry…";
    this.bundle = null;
    this.pointRender = null;
    this.pointShownAtMs = null;
    this.poseVerifyRejectCount = 0;
    this.poseVerifyAcceptedCount = 0;
    this.poseFeedback = null;
    this.neutralBaselines = new Map();
    if (!isUsableFrameSize(this.liveCameraFrame)) {
      this.phase = "idle";
      this.message =
        "Fullscreen feasibility requires a known camera frame size. Start tracking first.";
      return this.getSnapshot();
    }
    if (
      !this.physicalDisplay.confirmed ||
      !(this.physicalDisplay.widthMm > 0) ||
      !(this.physicalDisplay.heightMm > 0) ||
      !(this.physicalDisplay.viewingDistanceMm > 0)
    ) {
      this.phase = "idle";
      this.message =
        "Confirm positive display width/height mm and viewing distance before starting.";
      return this.getSnapshot();
    }
    this.phase = "preparing";
    return this.getSnapshot();
  }

  /**
   * Freeze confirmed fullscreen window + committed plane and begin collecting.
   * Must not be called with a pre-fullscreen plane.
   */
  commitStart(options: {
    frozenWindow: WindowGeometrySnapshot;
    frozenPlane: PlaneBounds;
    devicePixelRatio: number;
  }): FullscreenSessionSnapshot {
    if (this.phase !== "preparing") {
      this.phase = "idle";
      this.message = "commitStart requires preparing phase.";
      return this.getSnapshot();
    }
    if (!options.frozenWindow.fullscreen || options.frozenWindow.decorations) {
      return this.invalidate(
        "commitStart rejected — window is not confirmed borderless fullscreen.",
      );
    }
    if (!isUsableFrameSize(this.liveCameraFrame)) {
      return this.invalidate(
        "Camera frame lost before freeze — restart required.",
      );
    }
    if (
      !(options.frozenPlane.width > 100) ||
      !(options.frozenPlane.height > 100)
    ) {
      return this.invalidate(
        "Fullscreen plane rect too small / unstable — restart required.",
      );
    }
    this.frozenPlane = { ...options.frozenPlane };
    this.plane = { ...options.frozenPlane };
    this.frozenCameraFrame = { ...this.liveCameraFrame! };
    this.frozenWindow = { ...options.frozenWindow };
    this.frozenDpr = options.devicePixelRatio;
    this.message = null;
    this.beginPoint();
    return this.getSnapshot();
  }

  /** @deprecated Prefer beginPreparing + commitStart. Kept for unit tests. */
  start(options: {
    frozenWindow: WindowGeometrySnapshot;
    devicePixelRatio: number;
  }): FullscreenSessionSnapshot {
    const prep = this.beginPreparing();
    if (prep.phase !== "preparing") return prep;
    return this.commitStart({
      frozenWindow: options.frozenWindow,
      frozenPlane: { ...this.plane },
      devicePixelRatio: options.devicePixelRatio,
    });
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
    this.poseFeedback = null;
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
    this.poseFeedback = null;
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
    if (this.phase === "invalidated" || this.phase === "preparing") {
      return this.getSnapshot();
    }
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
    this.poseVerifyAcceptedCount += 1;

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

    const done = isJitterBlockId(target.blockId)
      ? (() => {
          const times = this.pointSamples.map((s) => s.featureTimestampMs);
          const span =
            times.length >= 2
              ? Math.max(...times) - Math.min(...times)
              : 0;
          return (
            span >= JITTER_FIXATION_MS &&
            this.pointSamples.length >= this.samplesPerPoint
          );
        })()
      : this.pointSamples.length >= this.samplesPerPoint;

    if (done) {
      this.flushPointRejects(target.id);
      if (target.blockId === "neutral_train") {
        this.recordNeutralBaseline(target, this.pointSamples);
      }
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

  private recordNeutralBaseline(
    target: CalibrationTarget,
    samples: RawHeadPoseObservation[],
  ): void {
    const poses = samples
      .map((s) => s.face.head_pose)
      .filter(
        (p): p is NonNullable<typeof p> =>
          !!p &&
          Number.isFinite(p.yaw) &&
          Number.isFinite(p.pitch) &&
          Number.isFinite(p.roll),
      );
    if (!poses.length) return;
    const key = locationKeyForTarget(target);
    this.neutralBaselines.set(key, {
      yaw: poses.reduce((s, p) => s + p.yaw, 0) / poses.length,
      pitch: poses.reduce((s, p) => s + p.pitch, 0) / poses.length,
      roll: poses.reduce((s, p) => s + p.roll, 0) / poses.length,
      n: poses.length,
      locationKey: key,
      targetId: target.id,
    });
  }

  private matchedBaseline(target: CalibrationTarget): NeutralBaseline | null {
    if (target.revisitOf) {
      const src = this.targets.find((t) => t.id === target.revisitOf);
      if (src) {
        const byId = [...this.neutralBaselines.values()].find(
          (b) => b.targetId === src.id,
        );
        if (byId) return byId;
        return this.neutralBaselines.get(locationKeyForTarget(src)) ?? null;
      }
    }
    return this.neutralBaselines.get(locationKeyForTarget(target)) ?? null;
  }

  private acceptPose(
    target: CalibrationTarget,
    features: FaceFeaturesV1,
  ): boolean {
    const expected = expectedPoseForBlock(target.blockId);
    if (expected.primaryAxis === "none") {
      // Neutral / jitter: require finite pose when present; allow missing only
      // if extractor omitted pose (gate still records).
      if (features.head_pose) {
        const ok =
          Number.isFinite(features.head_pose.yaw) &&
          Number.isFinite(features.head_pose.pitch) &&
          Number.isFinite(features.head_pose.roll);
        this.poseFeedback = {
          expectedKind: expected.kind,
          hasBaseline: true,
          deltaYaw: 0,
          deltaPitch: 0,
          deltaRoll: 0,
          primaryOk: ok,
          secondaryOk: ok,
          message: ok ? "Neutral / no pose cue" : "Non-finite head pose",
        };
        return ok;
      }
      this.poseFeedback = {
        expectedKind: expected.kind,
        hasBaseline: true,
        deltaYaw: null,
        deltaPitch: null,
        deltaRoll: null,
        primaryOk: null,
        secondaryOk: null,
        message: "Neutral — head pose absent on frame",
      };
      return true;
    }
    if (
      !features.head_pose ||
      !Number.isFinite(features.head_pose.yaw) ||
      !Number.isFinite(features.head_pose.pitch) ||
      !Number.isFinite(features.head_pose.roll)
    ) {
      this.poseFeedback = {
        expectedKind: expected.kind,
        hasBaseline: false,
        deltaYaw: null,
        deltaPitch: null,
        deltaRoll: null,
        primaryOk: false,
        secondaryOk: false,
        message: "Missing/non-finite head pose",
      };
      return false;
    }
    const baseline = this.matchedBaseline(target);
    if (!baseline) {
      this.poseFeedback = {
        expectedKind: expected.kind,
        hasBaseline: false,
        deltaYaw: null,
        deltaPitch: null,
        deltaRoll: null,
        primaryOk: false,
        secondaryOk: false,
        message: "No matched-location neutral baseline yet",
      };
      return false;
    }
    const dYaw = features.head_pose.yaw - baseline.yaw;
    const dPitch = features.head_pose.pitch - baseline.pitch;
    const dRoll = features.head_pose.roll - baseline.roll;
    const min = Math.max(
      this.poseVerifyMinAbsDeltaDeg,
      expected.minAbsDeltaDeg,
    );
    const primary =
      expected.primaryAxis === "pitch" ? dPitch : dYaw;
    const secondary =
      expected.primaryAxis === "pitch" ? dYaw : dPitch;
    const primaryOk =
      Math.abs(primary) >= min && Math.sign(primary) === expected.sign;
    const secondaryOk =
      Math.abs(secondary) <= expected.maxSecondaryAbsDeg &&
      Math.abs(dRoll) <= expected.maxRollAbsDeg;
    const plainCue =
      expected.kind === "yaw_left"
        ? "turn left"
        : expected.kind === "yaw_right"
          ? "turn right"
          : expected.kind === "pitch_up"
            ? "chin up"
            : expected.kind === "pitch_down"
              ? "chin down"
              : expected.kind;
    let message: string;
    if (primaryOk && secondaryOk) {
      message = `Pose ok Δyaw ${dYaw.toFixed(1)} Δpitch ${dPitch.toFixed(1)}`;
    } else if (
      Math.sign(primary) !== expected.sign &&
      Math.abs(primary) >= 2
    ) {
      message = `Wrong direction — ${plainCue} (Δ${expected.primaryAxis} ${primary.toFixed(1)}°)`;
    } else if (
      Math.sign(primary) === expected.sign &&
      Math.abs(primary) < min
    ) {
      message = `Need ${(min - Math.abs(primary)).toFixed(1)}° more ${expected.primaryAxis}`;
    } else {
      message = `Need ${expected.kind}: |Δ${expected.primaryAxis}|≥${min} sign ${expected.sign} (got ${primary.toFixed(1)}); secondary/roll within tol`;
    }
    this.poseFeedback = {
      expectedKind: expected.kind,
      hasBaseline: true,
      deltaYaw: dYaw,
      deltaPitch: dPitch,
      deltaRoll: dRoll,
      primaryOk,
      secondaryOk,
      message,
    };
    return primaryOk && secondaryOk;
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
    this.poseFeedback = null;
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
    this.frozenPlane = null;
    this.frozenCameraFrame = null;
    this.frozenWindow = null;
    this.poseFeedback = null;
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
        meanKeyWidthPx: null,
        settleMs: this.settleMs,
        poseVerifyRejectCount: this.poseVerifyRejectCount,
        poseVerifyAcceptedCount: this.poseVerifyAcceptedCount,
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

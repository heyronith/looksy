import type { FaceLandmarkerResult } from "@mediapipe/tasks-vision";
import type { FrameSize } from "./frameGeometry";
import { isUsableFrameSize } from "./frameGeometry";
import { fitCalibrationModel, applyModel, type FitOptions } from "./fitCalibration";
import { extractGazeFeatures } from "./extractFeatures";
import {
  angularErrorDegrees,
  axisVisualAngleDegrees,
  signedAxisVisualAngleDegrees,
} from "./physicalDisplayGeometry";
import type {
  AngularGeometryContext,
  PhysicalDisplayConfig,
} from "./physicalDisplayGeometry";
import type { CalibrationTarget, FaceFeaturesV1, PlaneBounds } from "./types";
import type { WindowGeometrySnapshot } from "../lib/windowGeometry";
import type { GazeResult } from "../vendor/webeyetrack/types";
import { auditCollectionGate } from "./auditCollectionGate";
import {
  buildWebEyeTrackSpikeTargets,
  SPIKE_BREAK_MS,
  SPIKE_CALIB_ACCEPTED_FRAMES,
  SPIKE_CALIB_DOT_COUNT,
  SPIKE_CALIB_SETTLE_MS,
  SPIKE_CALIB_TIMEOUT_MS,
  SPIKE_MAX_POINTS,
  SPIKE_REFIT_DROP_FRACTION,
  SPIKE_REFIT_MAX_ITERATIONS,
  SPIKE_VALIDATION_DOT_COUNT,
  SPIKE_VALIDATION_MIN_ACCEPTED,
  SPIKE_VALIDATION_RECORD_MS,
  SPIKE_VALIDATION_SETTLE_MS,
  SPIKE_VALIDATION_TIMEOUT_MIN_SAMPLES,
  SPIKE_VALIDATION_TIMEOUT_MS,
} from "./webEyeTrackSpikeTargets";
import {
  applyAffine2x3Flat,
  fitTrimmedAffine2d,
} from "./webEyeTrackSpikeRefit";
import { truncateErrorMessage, WET_SPIKE_INSTRUCTION_TEXT } from "./webEyeTrackSpikeUi";

export type MethodId =
  | "wet_raw"
  | "wet_kalman"
  | "uv_affine_baseline"
  | "wet_refit";
type DotStatus = "ok" | "skipped_timeout";

type DotMethodStats = {
  errDeg: number | null;
  errHDeg: number | null;
  errVDeg: number | null;
  jitterDeg: number | null;
};

export type SpikeMedianPred = {
  wetModel: { x: number; y: number } | null;
  wetRaw: { x: number; y: number } | null;
  wetKalman: { x: number; y: number } | null;
  baseline: { x: number; y: number } | null;
  wetRefit: { x: number; y: number } | null;
};

export type SpikeSignedErr = {
  dxDeg: number | null;
  dyDeg: number | null;
};

export type SpikeDotAggregate = {
  targetId: string;
  targetNorm: { x: number; y: number };
  status: DotStatus;
  acceptedFrames: number;
  /** Time from dot shown to Space confirm; null if never confirmed. */
  msToConfirm: number | null;
  /** Present on calibration dots: whether frames were passed to WET adapt(). */
  usedForAdapt?: boolean;
  perMethod: Record<MethodId, DotMethodStats>;
  medianPred: SpikeMedianPred;
  signedErrDeg: {
    wetRaw: SpikeSignedErr;
    wetKalman: SpikeSignedErr;
    baseline: SpikeSignedErr;
    wetRefit: SpikeSignedErr;
  };
};

export type SpikeTfMemorySnap = {
  /** tf.memory().numTensors — renamed so export JSON avoids banned "tensor". */
  liveObjects: number;
  /** tf.memory().numBytes */
  liveBytes: number;
};

type StepSample = {
  wetModelNorm: { x: number; y: number };
  wetRawNorm: { x: number; y: number };
  wetKalmanNorm: { x: number; y: number };
  wetRefitNorm: { x: number; y: number } | null;
  baselineNorm: { x: number; y: number } | null;
  durationMs: number;
};

type CalibCacheSample = {
  eyePatch: ImageData;
  headVector: number[];
  faceOrigin3D: number[];
  targetNorm: number[];
  feature: FaceFeaturesV1;
  targetId: string;
  target: { x: number; y: number };
  wetModelNorm: { x: number; y: number };
  wetRawNorm: { x: number; y: number };
  wetKalmanNorm: { x: number; y: number };
};

export type SpikePassAggregate = {
  pass: 1 | 2;
  dots: SpikeDotAggregate[];
  summaryByMethod: Record<
    MethodId,
    {
      median: number | null;
      p90: number | null;
      medianH: number | null;
      medianV: number | null;
      medianJitter: number | null;
    }
  >;
};

export type WebEyeTrackSpikeBundle = {
  schemaVersion: 2;
  createdAtMs: number;
  appGitSha: string;
  upstreamCommit: string;
  modelSha256: { modelJson: string; group1Shard1of1: string };
  tfjsBackend: "webgl" | "cpu";
  protocol: {
    calibration: {
      settleMs: number;
      acceptedFrames: number;
      timeoutMs: number;
      dotCount: number;
    };
    validation: {
      settleMs: number;
      recordMs: number;
      timeoutMs: number;
      minAcceptedFrames: number;
      dotCount: number;
    };
    breakMs: number;
    maxPoints: number;
  };
  display: {
    windowPx: {
      width: number;
      height: number;
      scaleFactor: number;
    };
    plane: PlaneBounds;
    cameraPx: { width: number; height: number };
    dpr: number;
  };
  physicalDisplay: PhysicalDisplayConfig;
  counts: {
    noFace: number;
    closedEye: number;
    skippedDots: number;
    droppedBusy: number;
    engineErrors: number;
    calibDotsAdapted: number;
  };
  lastErrorMessage: string | null;
  /** Fitted WebEyeTrack 2×3 affine, row-major (6 numbers), or null. */
  wetAffineMatrix: number[] | null;
  /** Post-calib trimmed LS affine from medianPred.wetModel → target (6 numbers). */
  wetRefitMatrix: number[] | null;
  /** Calibration target IDs dropped by trimmed LS. */
  wetRefitDroppedIds: string[];
  memory: {
    afterCalib: SpikeTfMemorySnap | null;
    afterPass1: SpikeTfMemorySnap | null;
    afterPass2: SpikeTfMemorySnap | null;
  };
  timing: { medianStepMs: number | null; p90StepMs: number | null; effectiveFps: number | null };
  calibration: SpikeDotAggregate[];
  passes: SpikePassAggregate[];
};

export type WebEyeTrackSpikePhase =
  | "idle"
  | "preparing"
  | "instructions"
  | "calibration"
  | "validation_pass1"
  | "break"
  | "validation_pass2"
  | "analyzing"
  | "complete"
  | "cancelled"
  | "invalidated";

export type WebEyeTrackSpikeSnapshot = {
  mode: "webeyetrack_spike";
  phase: WebEyeTrackSpikePhase;
  message: string | null;
  progress: number;
  current: CalibrationTarget | null;
  targets: CalibrationTarget[];
  awaitingDisplay: boolean;
  /** Dot is shown; waiting for Space before settle/record. */
  awaitingConfirm: boolean;
  rejectedForPoint: number;
  frozenPlane: PlaneBounds | null;
  index: number;
  collected: number;
  needed: number;
  settleRemainingMs: number;
  breakRemainingMs: number;
  bundle: WebEyeTrackSpikeBundle | null;
  tfjsBackend: "webgl" | "cpu" | null;
  acceptedTotal: number;
  counts: {
    noFace: number;
    closedEye: number;
    skippedDots: number;
    droppedBusy: number;
    engineErrors: number;
    calibDotsAdapted: number;
  };
  lastErrorMessage: string | null;
};

/** Minimal engine surface used by the spike (real WebEyeTrack or test fake). */
export type WetEngine = {
  readonly maxPoints: number;
  readonly backend: "webgl" | "cpu";
  initialize(modelPath?: string): Promise<void>;
  stepWithLandmarks(
    frame: ImageData,
    result: FaceLandmarkerResult,
    timestampMs: number,
  ): Promise<GazeResult>;
  adapt(
    eyePatches: ImageData[],
    headVectors: number[][],
    faceOrigin3Ds: number[][],
    targets: number[][],
  ): Promise<void>;
  getAffineMatrixFlat?: () => number[] | null;
  dispose(): void;
};

export type WetEngineFactory = (maxPoints: number) => WetEngine | Promise<WetEngine>;

export type WebEyeTrackSpikeSessionOptions = {
  nowMs?: () => number;
  appGitSha?: string;
  createEngine?: WetEngineFactory;
};

const NULL_METHOD_STATS: DotMethodStats = {
  errDeg: null,
  errHDeg: null,
  errVDeg: null,
  jitterDeg: null,
};

const NULL_SIGNED: SpikeSignedErr = { dxDeg: null, dyDeg: null };

const NULL_MEDIAN_PRED: SpikeMedianPred = {
  wetModel: null,
  wetRaw: null,
  wetKalman: null,
  baseline: null,
  wetRefit: null,
};

async function defaultCreateEngine(maxPoints: number): Promise<WetEngine> {
  const mod = await import("../vendor/webeyetrack/WebEyeTrack");
  return new mod.default(maxPoints);
}

export function wetNormPogToPlaneNorm(normPog: number[]): { x: number; y: number } {
  return { x: normPog[0]! + 0.5, y: normPog[1]! + 0.5 };
}

export function median(nums: number[]): number | null {
  if (!nums.length) return null;
  const a = [...nums].sort((x, y) => x - y);
  const i = Math.floor(a.length / 2);
  return a.length % 2 ? a[i]! : (a[i - 1]! + a[i]!) / 2;
}

export function p90(nums: number[]): number | null {
  if (!nums.length) return null;
  const a = [...nums].sort((x, y) => x - y);
  return a[Math.min(a.length - 1, Math.ceil(a.length * 0.9) - 1)]!;
}

export function mad(values: number[]): number | null {
  const m = median(values);
  if (m == null) return null;
  return median(values.map((v) => Math.abs(v - m)));
}

function statsForMethod(passDots: SpikeDotAggregate[], method: MethodId) {
  const get = (k: keyof DotMethodStats) =>
    passDots
      .map((d) => d.perMethod[method][k])
      .filter((v): v is number => v != null && Number.isFinite(v));
  return {
    median: median(get("errDeg")),
    p90: p90(get("errDeg")),
    medianH: median(get("errHDeg")),
    medianV: median(get("errVDeg")),
    medianJitter: median(get("jitterDeg")),
  };
}

export class WebEyeTrackSpikeSession {
  private phase: WebEyeTrackSpikePhase = "idle";
  private message: string | null = null;
  private index = 0;
  private currentTargets: CalibrationTarget[] = [];
  private currentPass: 1 | 2 | null = null;
  private shownAtMs: number | null = null;
  private breakUntilMs: number | null = null;
  private pointSamples: StepSample[] = [];
  private calibCache: CalibCacheSample[] = [];
  private fitRows: Array<{
    targetId: string;
    target: { x: number; y: number };
    features: ReturnType<typeof extractGazeFeatures>;
  }> = [];
  private baselineFit: ReturnType<typeof fitCalibrationModel> | null = null;
  private calibDots: SpikeDotAggregate[] = [];
  private pass1Dots: SpikeDotAggregate[] = [];
  private pass2Dots: SpikeDotAggregate[] = [];
  private wetAffineMatrix: number[] | null = null;
  private wetRefitMatrix: number[] | null = null;
  private wetRefitDroppedIds: string[] = [];
  private confirmedAtMs: number | null = null;
  private pendingMsToConfirm: number | null = null;
  private memorySnaps: {
    afterCalib: SpikeTfMemorySnap | null;
    afterPass1: SpikeTfMemorySnap | null;
    afterPass2: SpikeTfMemorySnap | null;
  } = { afterCalib: null, afterPass1: null, afterPass2: null };
  private bundle: WebEyeTrackSpikeBundle | null = null;
  private wet: WetEngine | null = null;
  private backend: "webgl" | "cpu" | null = null;
  private frozenPlane: PlaneBounds | null = null;
  private frozenWindow: WindowGeometrySnapshot | null = null;
  private frozenCamera: FrameSize | null = null;
  private frozenDpr = 1;
  private angularCtx: AngularGeometryContext | null = null;
  private physicalDisplay: PhysicalDisplayConfig | null = null;
  private stepDurations: number[] = [];
  private acceptedStepTimestamps: number[] = [];
  private counts = {
    noFace: 0,
    closedEye: 0,
    skippedDots: 0,
    droppedBusy: 0,
    engineErrors: 0,
    calibDotsAdapted: 0,
  };
  private lastErrorMessage: string | null = null;
  private ingestInFlight = false;
  private readonly nowMs: () => number;
  private readonly appGitSha: string;
  private readonly createEngine: WetEngineFactory;

  constructor(options: WebEyeTrackSpikeSessionOptions = {}) {
    this.nowMs = options.nowMs ?? (() => Date.now());
    this.appGitSha = options.appGitSha ?? "unknown";
    this.createEngine = options.createEngine ?? defaultCreateEngine;
  }

  clock(): () => number {
    return this.nowMs;
  }

  /** Test helper: current baseline fit rows (targets only). */
  getFitRowTargets(): Array<{ targetId: string; target: { x: number; y: number } }> {
    return this.fitRows.map((r) => ({ targetId: r.targetId, target: { ...r.target } }));
  }

  /**
   * Synchronous pre-fullscreen marker. Must run before transition.runEntry() so
   * the plane is overlay-active and readPlane can match the window.
   */
  markPreparing(): WebEyeTrackSpikeSnapshot {
    this.disposeRuntimeOnly();
    this.phase = "preparing";
    this.message = "Preparing fullscreen…";
    this.index = 0;
    this.currentTargets = [];
    this.currentPass = null;
    this.bundle = null;
    this.calibDots = [];
    this.pass1Dots = [];
    this.pass2Dots = [];
    this.wetAffineMatrix = null;
    this.wetRefitMatrix = null;
    this.wetRefitDroppedIds = [];
    this.memorySnaps = { afterCalib: null, afterPass1: null, afterPass2: null };
    this.fitRows = [];
    this.baselineFit = null;
    this.stepDurations = [];
    this.acceptedStepTimestamps = [];
    this.counts = {
      noFace: 0,
      closedEye: 0,
      skippedDots: 0,
      droppedBusy: 0,
      engineErrors: 0,
      calibDotsAdapted: 0,
    };
    this.lastErrorMessage = null;
    this.ingestInFlight = false;
    this.backend = null;
    this.frozenPlane = null;
    this.frozenWindow = null;
    this.frozenCamera = null;
    this.frozenDpr = 1;
    this.physicalDisplay = null;
    this.angularCtx = null;
    this.shownAtMs = null;
    this.confirmedAtMs = null;
    this.pendingMsToConfirm = null;
    this.breakUntilMs = null;
    return this.getSnapshot();
  }

  /**
   * After a committed fullscreen entry: create/initialize the engine and enter calibration.
   */
  async loadAndStart(options: {
    seed: number;
    maxPoints: number;
    frozenPlane: PlaneBounds;
    frozenWindow: WindowGeometrySnapshot;
    frozenCamera: FrameSize;
    frozenDpr: number;
    physicalDisplay: PhysicalDisplayConfig;
    angularCtx: AngularGeometryContext;
  }): Promise<WebEyeTrackSpikeSnapshot> {
    if (this.phase !== "preparing") {
      this.message = "WebEyeTrack spike is not preparing — restart required.";
      return this.getSnapshot();
    }
    this.message = "Loading WebEyeTrack model offline…";
    this.frozenPlane = { ...options.frozenPlane };
    this.frozenWindow = { ...options.frozenWindow };
    this.frozenCamera = isUsableFrameSize(options.frozenCamera)
      ? { ...options.frozenCamera }
      : null;
    this.frozenDpr = options.frozenDpr;
    this.physicalDisplay = { ...options.physicalDisplay };
    this.angularCtx = options.angularCtx;
    try {
      this.wet = await Promise.resolve(this.createEngine(options.maxPoints));
      await this.wet.initialize("/models/blazegaze/model.json");
      this.backend = this.wet.backend;
    } catch (err) {
      this.recordEngineError(err);
      this.phase = "cancelled";
      this.message = `WebEyeTrack init failed: ${this.lastErrorMessage}`;
      this.disposeRuntimeOnly();
      return this.getSnapshot();
    }
    const targets = buildWebEyeTrackSpikeTargets(options.seed);
    this.currentTargets = targets.calibration;
    this.index = 0;
    this.shownAtMs = null;
    this.confirmedAtMs = null;
    this.pendingMsToConfirm = null;
    this.phase = "instructions";
    this.message = WET_SPIKE_INSTRUCTION_TEXT;
    return this.getSnapshot();
  }

  cancel(): WebEyeTrackSpikeSnapshot {
    this.phase = "cancelled";
    this.message = "WebEyeTrack spike cancelled.";
    this.disposeRuntimeOnly();
    return this.getSnapshot();
  }

  notifyTargetDisplayed(atMs?: number): WebEyeTrackSpikeSnapshot {
    if (
      this.phase !== "calibration" &&
      this.phase !== "validation_pass1" &&
      this.phase !== "validation_pass2"
    ) {
      return this.getSnapshot();
    }
    this.shownAtMs = atMs ?? this.nowMs();
    this.confirmedAtMs = null;
    this.pendingMsToConfirm = null;
    this.calibCache = [];
    this.pointSamples = [];
    return this.getSnapshot();
  }

  /**
   * Space: dismiss instructions, or confirm attention on the current dot.
   * Settle / timeout / recording clocks start only after this confirm.
   */
  confirmAttention(atMs?: number): WebEyeTrackSpikeSnapshot {
    const now = atMs ?? this.nowMs();
    if (this.phase === "instructions") {
      this.phase = "calibration";
      this.index = 0;
      this.shownAtMs = null;
      this.confirmedAtMs = null;
      this.pendingMsToConfirm = null;
      this.message = `Calibration: Space to confirm, then hold. · backend ${this.backend}`;
      return this.getSnapshot();
    }
    if (
      (this.phase === "calibration" ||
        this.phase === "validation_pass1" ||
        this.phase === "validation_pass2") &&
      this.shownAtMs != null &&
      this.confirmedAtMs == null
    ) {
      this.confirmedAtMs = now;
      this.pendingMsToConfirm = Math.max(0, now - this.shownAtMs);
    }
    return this.getSnapshot();
  }

  /**
   * Ingest one matched frame/landmark pair.
   * Returns null when dropped because a previous ingest is still in flight.
   */
  async ingest(options: {
    frame: ImageData;
    features: FaceFeaturesV1 | null;
    result: FaceLandmarkerResult | null;
    timestampMs: number;
  }): Promise<WebEyeTrackSpikeSnapshot | null> {
    if (this.ingestInFlight) {
      this.counts.droppedBusy += 1;
      return null;
    }
    this.ingestInFlight = true;
    try {
      return await this.ingestBody(options);
    } finally {
      this.ingestInFlight = false;
    }
  }

  private async ingestBody(options: {
    frame: ImageData;
    features: FaceFeaturesV1 | null;
    result: FaceLandmarkerResult | null;
    timestampMs: number;
  }): Promise<WebEyeTrackSpikeSnapshot> {
    if (!this.wet) return this.getSnapshot();
    if (
      this.phase !== "calibration" &&
      this.phase !== "validation_pass1" &&
      this.phase !== "validation_pass2"
    ) {
      return this.getSnapshot();
    }
    const current = this.currentTargets[this.index];
    if (!current || this.shownAtMs == null) return this.getSnapshot();
    // No samples / timeouts until Space confirms attention on this dot.
    if (this.confirmedAtMs == null) return this.getSnapshot();
    const now = this.nowMs();
    const settleMs =
      this.phase === "calibration" ? SPIKE_CALIB_SETTLE_MS : SPIKE_VALIDATION_SETTLE_MS;
    if (now < this.confirmedAtMs + settleMs) return this.getSnapshot();

    if (this.phase === "calibration" && now > this.confirmedAtMs + SPIKE_CALIB_TIMEOUT_MS) {
      this.pushSkippedCalibDot(current, this.calibCache.length);
      this.calibCache = [];
      this.counts.skippedDots += 1;
      await this.advanceDot();
      return this.getSnapshot();
    }

    if (this.isValidationPhase()) {
      const timeoutAt =
        this.confirmedAtMs + SPIKE_VALIDATION_SETTLE_MS + SPIKE_VALIDATION_TIMEOUT_MS;
      if (now >= timeoutAt) {
        await this.completeValidationDot(current, "skipped_timeout");
        return this.getSnapshot();
      }
    }

    const gate = auditCollectionGate(options.features);
    if (!gate.ok || !options.features || !options.result) {
      if (!gate.ok && (gate.reason === "no_face" || gate.reason === "null_frame")) {
        this.counts.noFace += 1;
      }
      return this.getSnapshot();
    }
    let wetResult: GazeResult;
    try {
      wetResult = await this.wet.stepWithLandmarks(
        options.frame,
        options.result,
        options.timestampMs,
      );
    } catch (err) {
      this.recordEngineError(err);
      return this.getSnapshot();
    }
    if (wetResult.gazeState !== "open") {
      this.counts.closedEye += 1;
      return this.getSnapshot();
    }
    this.stepDurations.push(wetResult.durations.total);
    this.acceptedStepTimestamps.push(options.timestampMs);
    if (this.phase === "calibration") {
      await this.collectCalibrationSample(current, options.features, wetResult);
    } else {
      this.collectValidationSample(current, options.features, wetResult);
      const recordAt =
        this.confirmedAtMs + SPIKE_VALIDATION_SETTLE_MS + SPIKE_VALIDATION_RECORD_MS;
      if (
        this.nowMs() >= recordAt &&
        this.pointSamples.length >= SPIKE_VALIDATION_MIN_ACCEPTED
      ) {
        await this.completeValidationDot(current, "ok");
      }
    }
    return this.getSnapshot();
  }

  private recordEngineError(err: unknown): void {
    this.counts.engineErrors += 1;
    this.lastErrorMessage = truncateErrorMessage(err);
    this.message = this.lastErrorMessage;
  }

  tick(): WebEyeTrackSpikeSnapshot {
    if (this.phase !== "break" || this.breakUntilMs == null) return this.getSnapshot();
    if (this.nowMs() >= this.breakUntilMs) {
      const targets = buildWebEyeTrackSpikeTargets(this.nowMs() >>> 0);
      this.phase = "validation_pass2";
      this.currentPass = 2;
      this.currentTargets = targets.pass2;
      this.index = 0;
      this.shownAtMs = null;
      this.confirmedAtMs = null;
      this.pendingMsToConfirm = null;
      this.message = "Validation pass 2 (no recalibration).";
    }
    return this.getSnapshot();
  }

  getSnapshot(): WebEyeTrackSpikeSnapshot {
    const now = this.nowMs();
    const onDotPhase =
      this.phase === "calibration" ||
      this.phase === "validation_pass1" ||
      this.phase === "validation_pass2";
    const current = onDotPhase ? (this.currentTargets[this.index] ?? null) : null;
    const settleMs =
      this.phase === "calibration" ? SPIKE_CALIB_SETTLE_MS : SPIKE_VALIDATION_SETTLE_MS;
    const settleRemainingMs =
      this.confirmedAtMs == null
        ? settleMs
        : Math.max(0, settleMs - Math.max(0, now - this.confirmedAtMs));
    const needed =
      this.phase === "calibration"
        ? SPIKE_CALIB_ACCEPTED_FRAMES
        : this.phase === "validation_pass1" || this.phase === "validation_pass2"
          ? SPIKE_VALIDATION_MIN_ACCEPTED
          : 0;
    const progressDen =
      SPIKE_CALIB_DOT_COUNT + SPIKE_VALIDATION_DOT_COUNT + SPIKE_VALIDATION_DOT_COUNT;
    const progressNum =
      this.phase === "validation_pass2"
        ? SPIKE_CALIB_DOT_COUNT + SPIKE_VALIDATION_DOT_COUNT + this.index
        : this.phase === "break" || this.phase === "analyzing" || this.phase === "complete"
          ? SPIKE_CALIB_DOT_COUNT + SPIKE_VALIDATION_DOT_COUNT
          : this.phase === "validation_pass1"
            ? SPIKE_CALIB_DOT_COUNT + this.index
            : this.phase === "calibration"
              ? this.index
              : 0;
    return {
      mode: "webeyetrack_spike",
      phase: this.phase,
      message: this.message,
      progress: Math.min(1, Math.max(0, progressNum / progressDen)),
      current,
      targets: onDotPhase ? [...this.currentTargets] : [],
      awaitingDisplay: onDotPhase && current != null && this.shownAtMs == null,
      awaitingConfirm: onDotPhase && this.shownAtMs != null && this.confirmedAtMs == null,
      rejectedForPoint: 0,
      frozenPlane: this.frozenPlane ? { ...this.frozenPlane } : null,
      index: this.index,
      collected: this.pointSamples.length,
      needed,
      settleRemainingMs,
      breakRemainingMs: this.breakUntilMs == null ? 0 : Math.max(0, this.breakUntilMs - now),
      bundle: this.bundle,
      tfjsBackend: this.backend,
      acceptedTotal: this.acceptedStepTimestamps.length,
      counts: { ...this.counts },
      lastErrorMessage: this.lastErrorMessage,
    };
  }

  private isValidationPhase(): boolean {
    return this.phase === "validation_pass1" || this.phase === "validation_pass2";
  }

  private async collectCalibrationSample(
    current: CalibrationTarget,
    feature: FaceFeaturesV1,
    wet: GazeResult,
  ): Promise<void> {
    const usedForAdapt = current.usedForAdapt === true;
    this.calibCache.push({
      eyePatch: wet.eyePatch,
      headVector: wet.headVector,
      faceOrigin3D: wet.faceOrigin3D,
      targetNorm: [current.x - 0.5, current.y - 0.5],
      feature,
      targetId: current.id,
      target: { x: current.x, y: current.y },
      wetModelNorm: wetNormPogToPlaneNorm(wet.normPogModel ?? wet.normPogRaw),
      wetRawNorm: wetNormPogToPlaneNorm(wet.normPogRaw),
      wetKalmanNorm: wetNormPogToPlaneNorm(wet.normPog),
    });
    if (this.calibCache.length < SPIKE_CALIB_ACCEPTED_FRAMES) return;

    if (usedForAdapt) {
      try {
        await this.wet!.adapt(
          this.calibCache.map((s) => s.eyePatch),
          this.calibCache.map((s) => s.headVector),
          this.calibCache.map((s) => s.faceOrigin3D),
          this.calibCache.map((s) => s.targetNorm),
        );
      } catch (err) {
        this.recordEngineError(err);
        this.pushSkippedCalibDot(current, this.calibCache.length, true);
        this.calibCache = [];
        this.counts.skippedDots += 1;
        await this.advanceDot();
        return;
      }
      this.counts.calibDotsAdapted += 1;
      this.wetAffineMatrix = this.wet?.getAffineMatrixFlat?.() ?? this.wetAffineMatrix;
    }

    // Landmark baseline uses every calibration dot (adapt + record-only).
    for (const s of this.calibCache) {
      const extracted = extractGazeFeatures(s.feature, { frame: this.frozenCamera! });
      this.fitRows.push({
        targetId: s.targetId,
        target: { x: s.target.x, y: s.target.y },
        features: extracted,
      });
    }
    this.calibDots.push(
      this.summarizeDot(
        current,
        this.calibCache.map((s) => ({
          wetModelNorm: s.wetModelNorm,
          wetRawNorm: s.wetRawNorm,
          wetKalmanNorm: s.wetKalmanNorm,
          wetRefitNorm: null,
          baselineNorm: null,
          durationMs: 0,
        })),
        "ok",
        usedForAdapt,
      ),
    );
    this.calibCache = [];
    await this.advanceDot();
  }

  private async readTfMemory(): Promise<SpikeTfMemorySnap | null> {
    try {
      const tf = await import("@tensorflow/tfjs");
      const m = tf.memory();
      return { liveObjects: m.numTensors, liveBytes: m.numBytes };
    } catch {
      return null;
    }
  }

  private collectValidationSample(
    _current: CalibrationTarget,
    feature: FaceFeaturesV1,
    wet: GazeResult,
  ): void {
    const extracted = extractGazeFeatures(feature, { frame: this.frozenCamera! });
    const baselineNorm =
      extracted.validity === "valid" && extracted.vector && this.baselineFit
        ? applyModel(this.baselineFit, extracted.vector)
        : null;
    const wetModelNorm = wetNormPogToPlaneNorm(wet.normPogModel ?? wet.normPogRaw);
    const wetRefitNorm = this.wetRefitMatrix
      ? applyAffine2x3Flat(this.wetRefitMatrix, wetModelNorm)
      : null;
    this.pointSamples.push({
      wetModelNorm,
      wetRawNorm: wetNormPogToPlaneNorm(wet.normPogRaw),
      wetKalmanNorm: wetNormPogToPlaneNorm(wet.normPog),
      wetRefitNorm,
      baselineNorm,
      durationMs: wet.durations.total,
    });
  }

  private pushSkippedCalibDot(
    current: CalibrationTarget,
    acceptedFrames: number,
    usedForAdapt = current.usedForAdapt === true,
  ): void {
    this.calibDots.push({
      targetId: current.id,
      targetNorm: { x: current.x, y: current.y },
      status: "skipped_timeout",
      acceptedFrames,
      msToConfirm: this.pendingMsToConfirm,
      usedForAdapt,
      perMethod: {
        wet_raw: { ...NULL_METHOD_STATS },
        wet_kalman: { ...NULL_METHOD_STATS },
        uv_affine_baseline: { ...NULL_METHOD_STATS },
        wet_refit: { ...NULL_METHOD_STATS },
      },
      medianPred: { ...NULL_MEDIAN_PRED },
      signedErrDeg: {
        wetRaw: { ...NULL_SIGNED },
        wetKalman: { ...NULL_SIGNED },
        baseline: { ...NULL_SIGNED },
        wetRefit: { ...NULL_SIGNED },
      },
    });
  }

  private async completeValidationDot(
    current: CalibrationTarget,
    status: DotStatus,
  ): Promise<void> {
    const samples = this.pointSamples;
    let dot: SpikeDotAggregate;
    if (status === "skipped_timeout" && samples.length < SPIKE_VALIDATION_TIMEOUT_MIN_SAMPLES) {
      dot = {
        targetId: current.id,
        targetNorm: { x: current.x, y: current.y },
        status: "skipped_timeout",
        acceptedFrames: samples.length,
        msToConfirm: this.pendingMsToConfirm,
        perMethod: {
          wet_raw: { ...NULL_METHOD_STATS },
          wet_kalman: { ...NULL_METHOD_STATS },
          uv_affine_baseline: { ...NULL_METHOD_STATS },
          wet_refit: { ...NULL_METHOD_STATS },
        },
        medianPred: { ...NULL_MEDIAN_PRED },
        signedErrDeg: {
          wetRaw: { ...NULL_SIGNED },
          wetKalman: { ...NULL_SIGNED },
          baseline: { ...NULL_SIGNED },
          wetRefit: { ...NULL_SIGNED },
        },
      };
      this.counts.skippedDots += 1;
    } else if (status === "skipped_timeout") {
      dot = this.summarizeDot(current, samples, "skipped_timeout");
      this.counts.skippedDots += 1;
    } else {
      dot = this.summarizeDot(current, samples, "ok");
    }
    if (this.currentPass === 1) this.pass1Dots.push(dot);
    else this.pass2Dots.push(dot);
    this.pointSamples = [];
    await this.advanceDot();
  }

  private summarizeDot(
    target: CalibrationTarget,
    samples: StepSample[],
    status: DotStatus,
    usedForAdapt?: boolean,
  ): SpikeDotAggregate {
    const center = (pts: Array<{ x: number; y: number }>) => {
      if (!pts.length) return null;
      return {
        x: median(pts.map((p) => p.x)) ?? target.x,
        y: median(pts.map((p) => p.y)) ?? target.y,
      };
    };
    const modelCenter = center(samples.map((s) => s.wetModelNorm));
    const rawCenter = center(samples.map((s) => s.wetRawNorm));
    const kalmanCenter = center(samples.map((s) => s.wetKalmanNorm));
    const basePts = samples
      .map((s) => s.baselineNorm)
      .filter((s): s is { x: number; y: number } => !!s);
    const baseCenter = center(basePts);
    const refitPts = samples
      .map((s) => s.wetRefitNorm)
      .filter((s): s is { x: number; y: number } => !!s);
    const refitCenter = center(refitPts);
    const perMethod = {
      wet_raw: this.methodStats(
        target,
        rawCenter ?? { x: target.x, y: target.y },
        samples.map((s) => s.wetRawNorm),
      ),
      wet_kalman: this.methodStats(
        target,
        kalmanCenter ?? { x: target.x, y: target.y },
        samples.map((s) => s.wetKalmanNorm),
      ),
      uv_affine_baseline: this.methodStats(
        target,
        baseCenter ?? { x: target.x, y: target.y },
        basePts,
      ),
      wet_refit: this.methodStats(
        target,
        refitCenter ?? { x: target.x, y: target.y },
        refitPts,
      ),
    };
    return {
      targetId: target.id,
      targetNorm: { x: target.x, y: target.y },
      status,
      acceptedFrames: samples.length,
      msToConfirm: this.pendingMsToConfirm,
      ...(usedForAdapt != null ? { usedForAdapt } : {}),
      perMethod,
      medianPred: {
        wetModel: modelCenter,
        wetRaw: rawCenter,
        wetKalman: kalmanCenter,
        baseline: baseCenter,
        wetRefit: refitCenter,
      },
      signedErrDeg: {
        wetRaw: this.signedErr(target, rawCenter),
        wetKalman: this.signedErr(target, kalmanCenter),
        baseline: this.signedErr(target, baseCenter),
        wetRefit: this.signedErr(target, refitCenter),
      },
    };
  }

  private signedErr(
    target: CalibrationTarget,
    pred: { x: number; y: number } | null,
  ): SpikeSignedErr {
    if (!pred || !this.angularCtx || !this.frozenPlane) return { ...NULL_SIGNED };
    return {
      dxDeg: signedAxisVisualAngleDegrees({
        fromNorm: { x: target.x, y: target.y },
        toNorm: { x: pred.x, y: target.y },
        axis: "x",
        plane: this.frozenPlane,
        ctx: this.angularCtx,
      }),
      dyDeg: signedAxisVisualAngleDegrees({
        fromNorm: { x: target.x, y: target.y },
        toNorm: { x: target.x, y: pred.y },
        axis: "y",
        plane: this.frozenPlane,
        ctx: this.angularCtx,
      }),
    };
  }

  private backfillCalibBaseline(): void {
    if (!this.baselineFit || !this.frozenCamera) return;
    for (const dot of this.calibDots) {
      if (dot.status !== "ok") continue;
      const rows = this.fitRows.filter((r) => r.targetId === dot.targetId);
      const preds: Array<{ x: number; y: number }> = [];
      for (const r of rows) {
        if (r.features.validity !== "valid" || !r.features.vector) continue;
        const p = applyModel(this.baselineFit, r.features.vector);
        if (p) preds.push(p);
      }
      if (!preds.length) continue;
      const baseline = {
        x: median(preds.map((p) => p.x)) ?? dot.targetNorm.x,
        y: median(preds.map((p) => p.y)) ?? dot.targetNorm.y,
      };
      dot.medianPred.baseline = baseline;
      dot.signedErrDeg.baseline = this.signedErr(
        { id: dot.targetId, x: dot.targetNorm.x, y: dot.targetNorm.y },
        baseline,
      );
      dot.perMethod.uv_affine_baseline = this.methodStats(
        { id: dot.targetId, x: dot.targetNorm.x, y: dot.targetNorm.y },
        baseline,
        preds,
      );
    }
  }

  private methodStats(
    target: CalibrationTarget,
    center: { x: number; y: number },
    points: Array<{ x: number; y: number }>,
  ): DotMethodStats {
    if (!this.angularCtx || !this.frozenPlane || !points.length) {
      return { ...NULL_METHOD_STATS };
    }
    const errDeg = angularErrorDegrees({
      targetNorm: { x: target.x, y: target.y },
      predNorm: center,
      plane: this.frozenPlane,
      ctx: this.angularCtx,
    });
    const errHDeg = axisVisualAngleDegrees({
      fromNorm: { x: target.x, y: target.y },
      toNorm: { x: center.x, y: target.y },
      axis: "x",
      plane: this.frozenPlane,
      ctx: this.angularCtx,
    });
    const errVDeg = axisVisualAngleDegrees({
      fromNorm: { x: target.x, y: target.y },
      toNorm: { x: target.x, y: center.y },
      axis: "y",
      plane: this.frozenPlane,
      ctx: this.angularCtx,
    });
    const frameErrs = points
      .map((p) =>
        angularErrorDegrees({
          targetNorm: center,
          predNorm: p,
          plane: this.frozenPlane!,
          ctx: this.angularCtx!,
        }),
      )
      .filter((v): v is number => v != null && Number.isFinite(v));
    return {
      errDeg,
      errHDeg,
      errVDeg,
      jitterDeg: median(frameErrs),
    };
  }

  private async advanceDot(): Promise<void> {
    this.index += 1;
    this.shownAtMs = null;
    this.confirmedAtMs = null;
    this.pendingMsToConfirm = null;
    this.pointSamples = [];
    if (this.index < this.currentTargets.length) return;
    if (this.phase === "calibration") {
      const targets = buildWebEyeTrackSpikeTargets(this.nowMs() >>> 0);
      this.currentPass = 1;
      this.phase = "validation_pass1";
      this.currentTargets = targets.pass1;
      this.index = 0;
      this.message = "Validation pass 1: Space to confirm, then hold.";
      if (!this.baselineFit && this.fitRows.length >= 6) {
        const fitOpts: FitOptions = {
          basisKind: "affine",
          featureSubset: "iris",
          ridgeLambda: 0.08,
        };
        this.baselineFit = fitCalibrationModel(this.fitRows as never, fitOpts);
      }
      this.backfillCalibBaseline();
      this.fitWetRefitFromCalibration();
      this.backfillCalibWetRefit();
      this.wetAffineMatrix = this.wet?.getAffineMatrixFlat?.() ?? this.wetAffineMatrix;
      this.memorySnaps.afterCalib = await this.readTfMemory();
      return;
    }
    if (this.phase === "validation_pass1") {
      this.phase = "break";
      this.breakUntilMs = this.nowMs() + SPIKE_BREAK_MS;
      this.message = "Relax, look anywhere, stay seated normally.";
      this.memorySnaps.afterPass1 = await this.readTfMemory();
      return;
    }
    if (this.phase === "validation_pass2") {
      await this.finish();
    }
  }

  private fitWetRefitFromCalibration(): void {
    const points = this.calibDots
      .filter((d) => d.status === "ok" && d.medianPred.wetModel)
      .map((d) => ({
        id: d.targetId,
        src: { x: d.medianPred.wetModel!.x, y: d.medianPred.wetModel!.y },
        dst: { x: d.targetNorm.x, y: d.targetNorm.y },
      }));
    if (points.length < 3) {
      this.wetRefitMatrix = null;
      this.wetRefitDroppedIds = [];
      return;
    }
    try {
      const fit = fitTrimmedAffine2d({
        points,
        dropFraction: SPIKE_REFIT_DROP_FRACTION,
        maxIterations: SPIKE_REFIT_MAX_ITERATIONS,
      });
      this.wetRefitMatrix = fit.matrixFlat;
      this.wetRefitDroppedIds = fit.droppedIds;
    } catch {
      this.wetRefitMatrix = null;
      this.wetRefitDroppedIds = [];
    }
  }

  private backfillCalibWetRefit(): void {
    if (!this.wetRefitMatrix) return;
    for (const dot of this.calibDots) {
      if (dot.status !== "ok" || !dot.medianPred.wetModel) continue;
      const wetRefit = applyAffine2x3Flat(this.wetRefitMatrix, dot.medianPred.wetModel);
      dot.medianPred.wetRefit = wetRefit;
      const target = { id: dot.targetId, x: dot.targetNorm.x, y: dot.targetNorm.y };
      dot.signedErrDeg.wetRefit = this.signedErr(target, wetRefit);
      dot.perMethod.wet_refit = this.methodStats(target, wetRefit, [wetRefit]);
    }
  }

  private async finish(): Promise<void> {
    this.phase = "analyzing";
    this.memorySnaps.afterPass2 = await this.readTfMemory();
    const passes: SpikePassAggregate[] = [
      {
        pass: 1,
        dots: this.pass1Dots,
        summaryByMethod: {
          wet_raw: statsForMethod(this.pass1Dots, "wet_raw"),
          wet_kalman: statsForMethod(this.pass1Dots, "wet_kalman"),
          uv_affine_baseline: statsForMethod(this.pass1Dots, "uv_affine_baseline"),
          wet_refit: statsForMethod(this.pass1Dots, "wet_refit"),
        },
      },
      {
        pass: 2,
        dots: this.pass2Dots,
        summaryByMethod: {
          wet_raw: statsForMethod(this.pass2Dots, "wet_raw"),
          wet_kalman: statsForMethod(this.pass2Dots, "wet_kalman"),
          uv_affine_baseline: statsForMethod(this.pass2Dots, "uv_affine_baseline"),
          wet_refit: statsForMethod(this.pass2Dots, "wet_refit"),
        },
      },
    ];
    const elapsedMs =
      this.acceptedStepTimestamps.length > 1
        ? this.acceptedStepTimestamps[this.acceptedStepTimestamps.length - 1]! -
          this.acceptedStepTimestamps[0]!
        : 0;
    this.bundle = {
      schemaVersion: 2,
      createdAtMs: this.nowMs(),
      appGitSha: this.appGitSha,
      upstreamCommit: "75fbd2f5f784f2eb3a39675a8dcbf1b01c697f1c",
      modelSha256: {
        modelJson: "a214f074ccd4724cf4ebf008814a05485e7eaa5faf5aaeb85e66b24a1af55688",
        group1Shard1of1: "c030a762a2d21ac0f3c59700a723b2d8790f2003b3f8e72fbe31129fcb234e58",
      },
      tfjsBackend: this.backend ?? "cpu",
      protocol: {
        calibration: {
          settleMs: SPIKE_CALIB_SETTLE_MS,
          acceptedFrames: SPIKE_CALIB_ACCEPTED_FRAMES,
          timeoutMs: SPIKE_CALIB_TIMEOUT_MS,
          dotCount: SPIKE_CALIB_DOT_COUNT,
        },
        validation: {
          settleMs: SPIKE_VALIDATION_SETTLE_MS,
          recordMs: SPIKE_VALIDATION_RECORD_MS,
          timeoutMs: SPIKE_VALIDATION_TIMEOUT_MS,
          minAcceptedFrames: SPIKE_VALIDATION_MIN_ACCEPTED,
          dotCount: SPIKE_VALIDATION_DOT_COUNT,
        },
        breakMs: SPIKE_BREAK_MS,
        maxPoints: this.wet?.maxPoints ?? SPIKE_MAX_POINTS,
      },
      display: {
        windowPx: {
          width: this.frozenWindow!.innerWidth,
          height: this.frozenWindow!.innerHeight,
          scaleFactor: this.frozenWindow!.scaleFactor,
        },
        plane: this.frozenPlane!,
        cameraPx: {
          width: this.frozenCamera!.widthPx,
          height: this.frozenCamera!.heightPx,
        },
        dpr: this.frozenDpr,
      },
      physicalDisplay: this.physicalDisplay!,
      counts: { ...this.counts },
      lastErrorMessage: this.lastErrorMessage,
      wetAffineMatrix: this.wetAffineMatrix,
      wetRefitMatrix: this.wetRefitMatrix,
      wetRefitDroppedIds: [...this.wetRefitDroppedIds],
      memory: { ...this.memorySnaps },
      timing: {
        medianStepMs: median(this.stepDurations),
        p90StepMs: p90(this.stepDurations),
        effectiveFps:
          elapsedMs > 0 ? (this.acceptedStepTimestamps.length * 1000) / elapsedMs : null,
      },
      calibration: this.calibDots,
      passes,
    };
    this.phase = "complete";
    this.message = "WebEyeTrack spike complete. Export aggregate JSON.";
    this.disposeRuntimeOnly();
  }

  private disposeRuntimeOnly() {
    this.wet?.dispose();
    this.wet = null;
    this.calibCache = [];
    this.pointSamples = [];
    this.ingestInFlight = false;
  }
}

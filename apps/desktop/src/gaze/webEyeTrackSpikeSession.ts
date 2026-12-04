import type { FaceLandmarkerResult } from "@mediapipe/tasks-vision";
import type { FrameSize } from "./frameGeometry";
import { isUsableFrameSize } from "./frameGeometry";
import { fitCalibrationModel, applyModel, type FitOptions } from "./fitCalibration";
import { extractGazeFeatures } from "./extractFeatures";
import { angularErrorDegrees, axisVisualAngleDegrees } from "./physicalDisplayGeometry";
import type {
  AngularGeometryContext,
  PhysicalDisplayConfig,
} from "./physicalDisplayGeometry";
import type { CalibrationTarget, FaceFeaturesV1, PlaneBounds } from "./types";
import type { WindowGeometrySnapshot } from "../lib/windowGeometry";
import WebEyeTrack from "../vendor/webeyetrack/WebEyeTrack";
import type { GazeResult } from "../vendor/webeyetrack/types";
import { auditCollectionGate } from "./auditCollectionGate";
import {
  buildWebEyeTrackSpikeTargets,
  SPIKE_BREAK_MS,
  SPIKE_CALIB_ACCEPTED_FRAMES,
  SPIKE_CALIB_SETTLE_MS,
  SPIKE_CALIB_TIMEOUT_MS,
  SPIKE_VALIDATION_RECORD_MS,
  SPIKE_VALIDATION_SETTLE_MS,
} from "./webEyeTrackSpikeTargets";

type MethodId = "wet_raw" | "wet_kalman" | "uv_affine_baseline";
type DotStatus = "ok" | "skipped_timeout";

type DotMethodStats = {
  errDeg: number | null;
  errHDeg: number | null;
  errVDeg: number | null;
  jitterDeg: number | null;
};

export type SpikeDotAggregate = {
  targetId: string;
  targetNorm: { x: number; y: number };
  status: DotStatus;
  acceptedFrames: number;
  perMethod: Record<MethodId, DotMethodStats>;
};

type StepSample = {
  wetRawNorm: { x: number; y: number };
  wetKalmanNorm: { x: number; y: number };
  baselineNorm: { x: number; y: number } | null;
  durationMs: number;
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
  schemaVersion: 1;
  createdAtMs: number;
  appGitSha: string;
  upstreamCommit: string;
  modelSha256: { modelJson: string; group1Shard1of1: string };
  tfjsBackend: "webgl" | "cpu";
  protocol: {
    calibration: { settleMs: number; acceptedFrames: number; timeoutMs: number };
    validation: { settleMs: number; recordMs: number; dotCount: number };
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
  counts: { noFace: number; closedEye: number; skippedDots: number };
  timing: { medianStepMs: number | null; p90StepMs: number | null; effectiveFps: number | null };
  passes: SpikePassAggregate[];
};

export type WebEyeTrackSpikePhase =
  | "idle"
  | "preparing"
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
  rejectedForPoint: number;
  frozenPlane: PlaneBounds | null;
  index: number;
  collected: number;
  needed: number;
  settleRemainingMs: number;
  breakRemainingMs: number;
  bundle: WebEyeTrackSpikeBundle | null;
  tfjsBackend: "webgl" | "cpu" | null;
};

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
  private calibCache: Array<{ eyePatch: ImageData; headVector: number[]; faceOrigin3D: number[]; targetNorm: number[]; feature: FaceFeaturesV1 }> = [];
  private fitRows: Array<{ targetId: string; target: { x: number; y: number }; features: ReturnType<typeof extractGazeFeatures> }> = [];
  private baselineFit: ReturnType<typeof fitCalibrationModel> | null = null;
  private pass1Dots: SpikeDotAggregate[] = [];
  private pass2Dots: SpikeDotAggregate[] = [];
  private bundle: WebEyeTrackSpikeBundle | null = null;
  private wet: WebEyeTrack | null = null;
  private backend: "webgl" | "cpu" | null = null;
  private frozenPlane: PlaneBounds | null = null;
  private frozenWindow: WindowGeometrySnapshot | null = null;
  private frozenCamera: FrameSize | null = null;
  private frozenDpr = 1;
  private angularCtx: AngularGeometryContext | null = null;
  private physicalDisplay: PhysicalDisplayConfig | null = null;
  private stepDurations: number[] = [];
  private acceptedStepTimestamps: number[] = [];
  private counts = { noFace: 0, closedEye: 0, skippedDots: 0 };

  constructor(
    private readonly nowMs: () => number = () => Date.now(),
    private readonly appGitSha: string = "unknown",
  ) {}

  clock(): () => number {
    return this.nowMs;
  }

  async beginPreparing(options: {
    seed: number;
    maxPoints: number;
    frozenPlane: PlaneBounds;
    frozenWindow: WindowGeometrySnapshot;
    frozenCamera: FrameSize;
    frozenDpr: number;
    physicalDisplay: PhysicalDisplayConfig;
    angularCtx: AngularGeometryContext;
  }): Promise<WebEyeTrackSpikeSnapshot> {
    this.disposeRuntimeOnly();
    this.phase = "preparing";
    this.message = "Loading WebEyeTrack model offline…";
    this.index = 0;
    this.currentTargets = [];
    this.currentPass = null;
    this.bundle = null;
    this.pass1Dots = [];
    this.pass2Dots = [];
    this.fitRows = [];
    this.stepDurations = [];
    this.acceptedStepTimestamps = [];
    this.counts = { noFace: 0, closedEye: 0, skippedDots: 0 };
    this.frozenPlane = { ...options.frozenPlane };
    this.frozenWindow = { ...options.frozenWindow };
    this.frozenCamera = isUsableFrameSize(options.frozenCamera)
      ? { ...options.frozenCamera }
      : null;
    this.frozenDpr = options.frozenDpr;
    this.physicalDisplay = { ...options.physicalDisplay };
    this.angularCtx = options.angularCtx;
    this.wet = new WebEyeTrack(options.maxPoints);
    await this.wet.initialize("/models/blazegaze/model.json");
    this.backend = this.wet.backend;
    const targets = buildWebEyeTrackSpikeTargets(options.seed);
    this.currentTargets = targets.calibration;
    this.phase = "calibration";
    this.message = "Calibration: collect 5 accepted frames per dot.";
    return this.getSnapshot();
  }

  cancel(): WebEyeTrackSpikeSnapshot {
    this.phase = "cancelled";
    this.message = "WebEyeTrack spike cancelled.";
    this.disposeRuntimeOnly();
    return this.getSnapshot();
  }

  notifyTargetDisplayed(atMs?: number): WebEyeTrackSpikeSnapshot {
    this.shownAtMs = atMs ?? this.nowMs();
    return this.getSnapshot();
  }

  async ingest(options: {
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
    const now = this.nowMs();
    const settleMs =
      this.phase === "calibration" ? SPIKE_CALIB_SETTLE_MS : SPIKE_VALIDATION_SETTLE_MS;
    if (now < this.shownAtMs + settleMs) return this.getSnapshot();
    if (this.phase === "calibration" && now > this.shownAtMs + SPIKE_CALIB_TIMEOUT_MS) {
      this.counts.skippedDots += 1;
      this.advanceDot();
      return this.getSnapshot();
    }
    const gate = auditCollectionGate(options.features);
    if (!gate.ok || !options.features || !options.result) {
      if (!gate.ok && (gate.reason === "no_face" || gate.reason === "null_frame")) {
        this.counts.noFace += 1;
      }
      return this.getSnapshot();
    }
    const wetResult = await this.wet.stepWithLandmarks(
      options.frame,
      options.result,
      options.timestampMs,
    );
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
    }
    return this.getSnapshot();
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
      this.message = "Validation pass 2 (no recalibration).";
    }
    return this.getSnapshot();
  }

  getSnapshot(): WebEyeTrackSpikeSnapshot {
    const now = this.nowMs();
    const current = this.currentTargets[this.index] ?? null;
    const settleMs =
      this.phase === "calibration" ? SPIKE_CALIB_SETTLE_MS : SPIKE_VALIDATION_SETTLE_MS;
    const settleRemainingMs =
      this.shownAtMs == null
        ? settleMs
        : Math.max(0, settleMs - Math.max(0, now - this.shownAtMs));
    const needed =
      this.phase === "calibration"
        ? SPIKE_CALIB_ACCEPTED_FRAMES
        : this.phase === "validation_pass1" || this.phase === "validation_pass2"
          ? SPIKE_VALIDATION_RECORD_MS
          : 0;
    const progressDen = 9 + 16 + 16;
    const progressNum =
      (this.phase === "validation_pass2" ? 25 : this.phase === "break" ? 25 : this.phase === "validation_pass1" ? 9 : 0) +
      this.index;
    return {
      mode: "webeyetrack_spike",
      phase: this.phase,
      message: this.message,
      progress: Math.min(1, Math.max(0, progressNum / progressDen)),
      current,
      targets: [...this.currentTargets],
      awaitingDisplay: this.shownAtMs == null,
      rejectedForPoint: 0,
      frozenPlane: this.frozenPlane ? { ...this.frozenPlane } : null,
      index: this.index,
      collected: this.pointSamples.length,
      needed,
      settleRemainingMs,
      breakRemainingMs: this.breakUntilMs == null ? 0 : Math.max(0, this.breakUntilMs - now),
      bundle: this.bundle,
      tfjsBackend: this.backend,
    };
  }

  private async collectCalibrationSample(
    current: CalibrationTarget,
    feature: FaceFeaturesV1,
    wet: GazeResult,
  ): Promise<void> {
    this.calibCache.push({
      eyePatch: wet.eyePatch,
      headVector: wet.headVector,
      faceOrigin3D: wet.faceOrigin3D,
      targetNorm: [current.x - 0.5, current.y - 0.5],
      feature,
    });
    if (this.calibCache.length < SPIKE_CALIB_ACCEPTED_FRAMES) return;
    await this.wet!.adapt(
      this.calibCache.map((s) => s.eyePatch),
      this.calibCache.map((s) => s.headVector),
      this.calibCache.map((s) => s.faceOrigin3D),
      this.calibCache.map((s) => s.targetNorm),
    );
    for (const s of this.calibCache) {
      const extracted = extractGazeFeatures(s.feature, { frame: this.frozenCamera! });
      this.fitRows.push({ targetId: current.id, target: { x: current.x, y: current.y }, features: extracted });
    }
    this.calibCache = [];
    this.advanceDot();
    if (this.phase === "validation_pass1" && this.baselineFit == null) {
      const fitOpts: FitOptions = { basisKind: "affine", featureSubset: "iris", ridgeLambda: 0.08 };
      this.baselineFit = fitCalibrationModel(this.fitRows as never, fitOpts);
    }
  }

  private collectValidationSample(
    current: CalibrationTarget,
    feature: FaceFeaturesV1,
    wet: GazeResult,
  ): void {
    const extracted = extractGazeFeatures(feature, { frame: this.frozenCamera! });
    const baselineNorm =
      extracted.validity === "valid" && extracted.vector && this.baselineFit
        ? applyModel(this.baselineFit, extracted.vector)
        : null;
    this.pointSamples.push({
      wetRawNorm: wetNormPogToPlaneNorm(wet.normPogRaw),
      wetKalmanNorm: wetNormPogToPlaneNorm(wet.normPog),
      baselineNorm,
      durationMs: wet.durations.total,
    });
    const span =
      this.pointSamples.length > 1
        ? this.pointSamples[this.pointSamples.length - 1]!.durationMs *
          this.pointSamples.length
        : 0;
    if (span < SPIKE_VALIDATION_RECORD_MS) return;
    const dot = this.summarizeDot(current, this.pointSamples);
    if (this.currentPass === 1) this.pass1Dots.push(dot);
    else this.pass2Dots.push(dot);
    this.pointSamples = [];
    this.advanceDot();
  }

  private summarizeDot(target: CalibrationTarget, samples: StepSample[]): SpikeDotAggregate {
    const center = (pts: Array<{ x: number; y: number }>) => ({
      x: median(pts.map((p) => p.x)) ?? target.x,
      y: median(pts.map((p) => p.y)) ?? target.y,
    });
    const rawCenter = center(samples.map((s) => s.wetRawNorm));
    const kalmanCenter = center(samples.map((s) => s.wetKalmanNorm));
    const basePts = samples.map((s) => s.baselineNorm).filter((s): s is { x: number; y: number } => !!s);
    const baseCenter = center(basePts);
    const perMethod = {
      wet_raw: this.methodStats(target, rawCenter, samples.map((s) => s.wetRawNorm)),
      wet_kalman: this.methodStats(target, kalmanCenter, samples.map((s) => s.wetKalmanNorm)),
      uv_affine_baseline: this.methodStats(target, baseCenter, basePts),
    };
    return {
      targetId: target.id,
      targetNorm: { x: target.x, y: target.y },
      status: "ok",
      acceptedFrames: samples.length,
      perMethod,
    };
  }

  private methodStats(
    target: CalibrationTarget,
    center: { x: number; y: number },
    points: Array<{ x: number; y: number }>,
  ): DotMethodStats {
    if (!this.angularCtx || !this.frozenPlane || !points.length) {
      return { errDeg: null, errHDeg: null, errVDeg: null, jitterDeg: null };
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
      jitterDeg: mad(frameErrs),
    };
  }

  private advanceDot() {
    this.index += 1;
    this.shownAtMs = null;
    this.pointSamples = [];
    if (this.index < this.currentTargets.length) return;
    if (this.phase === "calibration") {
      const targets = buildWebEyeTrackSpikeTargets(this.nowMs() >>> 0);
      this.currentPass = 1;
      this.phase = "validation_pass1";
      this.currentTargets = targets.pass1;
      this.index = 0;
      this.message = "Validation pass 1: hold steady on each point.";
      if (!this.baselineFit) {
        const fitOpts: FitOptions = { basisKind: "affine", featureSubset: "iris", ridgeLambda: 0.08 };
        this.baselineFit = fitCalibrationModel(this.fitRows as never, fitOpts);
      }
      return;
    }
    if (this.phase === "validation_pass1") {
      this.phase = "break";
      this.breakUntilMs = this.nowMs() + SPIKE_BREAK_MS;
      this.message = "Relax, look anywhere, stay seated normally.";
      return;
    }
    if (this.phase === "validation_pass2") {
      this.finish();
    }
  }

  private finish() {
    this.phase = "analyzing";
    const passes: SpikePassAggregate[] = [
      {
        pass: 1,
        dots: this.pass1Dots,
        summaryByMethod: {
          wet_raw: statsForMethod(this.pass1Dots, "wet_raw"),
          wet_kalman: statsForMethod(this.pass1Dots, "wet_kalman"),
          uv_affine_baseline: statsForMethod(this.pass1Dots, "uv_affine_baseline"),
        },
      },
      {
        pass: 2,
        dots: this.pass2Dots,
        summaryByMethod: {
          wet_raw: statsForMethod(this.pass2Dots, "wet_raw"),
          wet_kalman: statsForMethod(this.pass2Dots, "wet_kalman"),
          uv_affine_baseline: statsForMethod(this.pass2Dots, "uv_affine_baseline"),
        },
      },
    ];
    const elapsedMs =
      this.acceptedStepTimestamps.length > 1
        ? this.acceptedStepTimestamps[this.acceptedStepTimestamps.length - 1]! -
          this.acceptedStepTimestamps[0]!
        : 0;
    this.bundle = {
      schemaVersion: 1,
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
        },
        validation: {
          settleMs: SPIKE_VALIDATION_SETTLE_MS,
          recordMs: SPIKE_VALIDATION_RECORD_MS,
          dotCount: 16,
        },
        breakMs: SPIKE_BREAK_MS,
        maxPoints: this.wet?.maxPoints ?? 9,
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
      timing: {
        medianStepMs: median(this.stepDurations),
        p90StepMs: p90(this.stepDurations),
        effectiveFps: elapsedMs > 0 ? (this.acceptedStepTimestamps.length * 1000) / elapsedMs : null,
      },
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
  }
}


import { buildDiagnosticBundle } from "./buildDiagnostics";
import { monotonicNow } from "./clock";
import { extractGazeFeatures, isUsableForCalibration } from "./extractFeatures";
import { buildAccuracyReport } from "./evaluateCalibration";
import {
  DEFAULT_FIT_CONFIG,
  type CalibrationFitConfig,
} from "./fitConfig";
import { fitCalibrationModel, withValidationQuality } from "./fitCalibration";
import type { FrameSize } from "./frameGeometry";
import { isUsableFrameSize } from "./frameGeometry";
import { defaultCalibrationPlan } from "./targets";
import type {
  AccuracyReport,
  CalibrationModelV1,
  CalibrationTarget,
  CollectedSample,
  DiagnosticBundle,
  FaceFeaturesV1,
  PlaneBounds,
} from "./types";

export type SessionPhase =
  | "idle"
  | "settling"
  | "point_collecting"
  | "point_failed"
  | "fitting"
  | "complete"
  | "cancelled";

export type SessionSnapshot = {
  phase: SessionPhase;
  targets: CalibrationTarget[];
  index: number;
  current: CalibrationTarget | null;
  collected: number;
  needed: number;
  rejectedForPoint: number;
  /** ms remaining in settle window (0 when collecting). */
  settleRemainingMs: number;
  /** True until notifyTargetDisplayed marks the target as painted. */
  awaitingDisplay: boolean;
  message: string | null;
  model: CalibrationModelV1 | null;
  report: AccuracyReport | null;
  diagnostics: DiagnosticBundle | null;
  /** Fit configuration that will be / was used for this session. */
  fitConfig: CalibrationFitConfig;
  progress: number;
  /** Plane frozen at session start; null when idle. */
  frozenPlane: PlaneBounds | null;
  /** True after fit if the live plane drifted from the frozen geometry. */
  planeDriftWarning: boolean;
};

export type CalibrationSessionOptions = {
  samplesPerPoint?: number;
  includeExtras?: boolean;
  maxRejectsPerPoint?: number;
  /** Wait after a target is shown before accepting samples (default 600ms). */
  settleMs?: number;
  /** Minimum gap between accepted observation timestamps (default 80ms). */
  minSampleSpacingMs?: number;
  /**
   * Max L2 motion across iris-geometry features vs previous accepted sample.
   * Larger jumps are treated as unstable fixation (default 0.1).
   */
  maxIrisMotion?: number;
  /** Max CSS-pixel drift of the frozen calibration plane before invalidation. */
  planeMoveTolerancePx?: number;
  /**
   * Injectable monotonic clock (ms). Must match the clock used for
   * notifyTargetDisplayed / ingestFeatures (default: monotonicNow / performance.now).
   */
  nowMs?: () => number;
  /** Ridge basis/λ for the actual session fit (default polynomial λ=0.08). */
  fitConfig?: CalibrationFitConfig;
};

type AccuracyExtras = {
  meanKeyWidthPx?: number | null;
  inferenceFps?: number | null;
  inferenceLatencyMs?: number | null;
};

function planesDiffer(
  a: PlaneBounds,
  b: PlaneBounds,
  tolerancePx: number,
): boolean {
  return (
    Math.abs(a.left - b.left) > tolerancePx ||
    Math.abs(a.top - b.top) > tolerancePx ||
    Math.abs(a.width - b.width) > tolerancePx ||
    Math.abs(a.height - b.height) > tolerancePx
  );
}

/**
 * Guided multi-point calibration collector with settling, spacing, uniqueness,
 * fixation-stability, and frozen-plane guards.
 *
 * All timing uses one monotonic clock domain (`nowMs` / `monotonicNow`).
 */
export class CalibrationSession {
  private readonly samplesPerPoint: number;
  private readonly maxRejects: number;
  private readonly settleMs: number;
  private readonly minSampleSpacingMs: number;
  private readonly maxIrisMotion: number;
  private readonly planeMoveTolerancePx: number;
  private readonly nowMs: () => number;

  private targets: CalibrationTarget[];
  private index = 0;
  private phase: SessionPhase = "idle";
  private pointSamples: CollectedSample[] = [];
  private allSamples: CollectedSample[] = [];
  private rejectedForPoint = 0;
  /** Frames rejected during fit-target collection (never stored in allSamples). */
  private rejectedTrainTotal = 0;
  /** Frames rejected during validation-target collection. */
  private rejectedValidationTotal = 0;
  private message: string | null = null;
  private model: CalibrationModelV1 | null = null;
  private report: AccuracyReport | null = null;
  private diagnostics: DiagnosticBundle | null = null;
  private fitConfig: CalibrationFitConfig = { ...DEFAULT_FIT_CONFIG };
  private plane: PlaneBounds = { left: 0, top: 0, width: 800, height: 450 };
  private frozenPlane: PlaneBounds | null = null;
  private planeDriftWarning = false;
  private accuracyExtras: AccuracyExtras = {};
  /** Camera frame size for isotropic eye geometry (matches live inference). */
  private cameraFrame: FrameSize | null = null;

  /** Monotonic time when the current target became visible (null until notified). */
  private pointShownAtMs: number | null = null;
  private lastAcceptedFeatureTs: number | null = null;
  private lastAcceptedIrisFeatures: number[] | null = null;

  constructor(options: CalibrationSessionOptions = {}) {
    this.samplesPerPoint = options.samplesPerPoint ?? 8;
    this.maxRejects = options.maxRejectsPerPoint ?? 60;
    this.settleMs = options.settleMs ?? 600;
    this.minSampleSpacingMs = options.minSampleSpacingMs ?? 80;
    this.maxIrisMotion = options.maxIrisMotion ?? 0.1;
    this.planeMoveTolerancePx = options.planeMoveTolerancePx ?? 2;
    this.nowMs = options.nowMs ?? monotonicNow;
    this.fitConfig = { ...(options.fitConfig ?? DEFAULT_FIT_CONFIG) };
    this.targets = defaultCalibrationPlan({
      includeExtras: options.includeExtras ?? false,
    });
  }

  /** Ridge basis/λ applied at finish(); default remains polynomial λ=0.08. */
  setFitConfig(config: CalibrationFitConfig): void {
    this.fitConfig = { ...config };
  }

  getFitConfig(): CalibrationFitConfig {
    return { ...this.fitConfig };
  }

  /** Current monotonic clock (same domain as settle/display). */
  clock(): () => number {
    return this.nowMs;
  }

  getSettleMs(): number {
    return this.settleMs;
  }

  /**
   * Update live plane bounds. During an active run, meaningful movement vs the
   * frozen plane fails the session. After complete, sets a drift warning only.
   */
  setPlane(plane: PlaneBounds): void {
    this.plane = plane;
    if (
      this.frozenPlane &&
      (this.phase === "settling" ||
        this.phase === "point_collecting" ||
        this.phase === "fitting")
    ) {
      if (planesDiffer(this.frozenPlane, plane, this.planeMoveTolerancePx)) {
        this.phase = "point_failed";
        this.pointShownAtMs = null;
        this.pointSamples = [];
        this.message =
          "Calibration plane moved or resized during collection — session invalidated. Keep the panel still and restart.";
      }
      return;
    }
    if (
      this.frozenPlane &&
      this.phase === "complete" &&
      planesDiffer(this.frozenPlane, plane, this.planeMoveTolerancePx)
    ) {
      this.planeDriftWarning = true;
      this.message =
        "Calibration plane moved after fitting. The saved mapping may no longer match physical screen positions — recalibrate.";
    }
  }

  setAccuracyExtras(extras: AccuracyExtras): void {
    this.accuracyExtras = extras;
  }

  /**
   * Propagate actual camera frame dimensions so collection uses the same
   * eye-geometry convention as live `estimateGaze`.
   */
  setCameraFrame(frame: FrameSize | null): void {
    this.cameraFrame = isUsableFrameSize(frame) ? { ...frame! } : null;
  }

  getCameraFrame(): FrameSize | null {
    return this.cameraFrame ? { ...this.cameraFrame } : null;
  }

  getSnapshot(): SessionSnapshot {
    const current = this.targets[this.index] ?? null;
    const donePoints = Math.min(this.index, this.targets.length);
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
      model: this.model,
      report: this.report,
      diagnostics: this.diagnostics,
      fitConfig: { ...this.fitConfig },
      progress: this.targets.length ? donePoints / this.targets.length : 0,
      frozenPlane: this.frozenPlane ? { ...this.frozenPlane } : null,
      planeDriftWarning: this.planeDriftWarning,
    };
  }

  start(options?: {
    includeExtras?: boolean;
    fitConfig?: CalibrationFitConfig;
  }): void {
    if (options?.includeExtras != null) {
      this.targets = defaultCalibrationPlan({ includeExtras: options.includeExtras });
    }
    if (options?.fitConfig) {
      this.fitConfig = { ...options.fitConfig };
    }
    this.index = 0;
    this.pointSamples = [];
    this.allSamples = [];
    this.rejectedForPoint = 0;
    this.rejectedTrainTotal = 0;
    this.rejectedValidationTotal = 0;
    this.message = null;
    this.model = null;
    this.report = null;
    this.diagnostics = null;
    this.planeDriftWarning = false;
    this.frozenPlane = { ...this.plane };
    this.beginPoint();
  }

  private recordReject(): void {
    this.rejectedForPoint += 1;
    const target = this.targets[this.index];
    if (target?.validationOnly || target?.id.startsWith("val-")) {
      this.rejectedValidationTotal += 1;
    } else {
      this.rejectedTrainTotal += 1;
    }
  }

  /**
   * Call when the current fixation target is actually painted on screen.
   * Settling time is measured from this instant on the session monotonic clock.
   */
  notifyTargetDisplayed(atMs?: number): void {
    if (this.phase !== "settling" && this.phase !== "point_collecting") return;
    this.pointShownAtMs = atMs ?? this.nowMs();
    this.phase = "settling";
    this.message = null;
  }

  cancel(): void {
    this.phase = "cancelled";
    this.message = "Calibration cancelled";
    this.pointSamples = [];
    this.pointShownAtMs = null;
    this.lastAcceptedFeatureTs = null;
    this.lastAcceptedIrisFeatures = null;
    this.frozenPlane = null;
    this.planeDriftWarning = false;
  }

  retryPoint(): void {
    if (
      this.phase !== "point_failed" &&
      this.phase !== "point_collecting" &&
      this.phase !== "settling"
    ) {
      return;
    }
    // Plane-move failures require a full restart (frozen geometry may be wrong).
    if (this.message?.includes("plane moved")) {
      this.message = "Restart calibration after keeping the plane still.";
      return;
    }
    this.pointSamples = [];
    this.rejectedForPoint = 0;
    this.message = null;
    this.lastAcceptedFeatureTs = null;
    this.lastAcceptedIrisFeatures = null;
    this.pointShownAtMs = null;
    this.phase = "settling";
  }

  /**
   * Ingest one tracking frame.
   * `wallNowMs` must be from the same monotonic clock as notifyTargetDisplayed.
   * Feature `timestamp_ms` is treated as the same domain when rejecting
   * frames captured before settle end.
   */
  ingestFeatures(features: FaceFeaturesV1 | null, wallNowMs?: number): SessionSnapshot {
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
      frame: this.cameraFrame,
    });
    if (!isUsableForCalibration(extracted) || !extracted.vector) {
      this.recordReject();
      if (this.rejectedForPoint >= this.maxRejects) {
        this.failPoint(target, extracted.validity);
      }
      return this.getSnapshot();
    }

    const featureTs = extracted.timestamp_ms;
    // Frame capture time predates settle end (shared monotonic domain).
    if (featureTs < settleEndsAt) {
      this.recordReject();
      if (this.rejectedForPoint >= this.maxRejects) {
        this.failPoint(target, "pre_settle_frame");
      }
      return this.getSnapshot();
    }

    if (
      this.lastAcceptedFeatureTs != null &&
      featureTs <= this.lastAcceptedFeatureTs
    ) {
      this.recordReject();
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
        this.recordReject();
        if (this.rejectedForPoint >= this.maxRejects) {
          this.failPoint(target, "unstable_fixation");
        }
        return this.getSnapshot();
      }
    }

    this.pointSamples.push({
      targetId: target.id,
      features: extracted,
      target: { x: target.x, y: target.y },
    });
    this.lastAcceptedFeatureTs = featureTs;
    this.lastAcceptedIrisFeatures = irisFeatures;

    if (this.pointSamples.length >= this.samplesPerPoint) {
      this.allSamples.push(...this.pointSamples);
      this.index += 1;
      if (this.index >= this.targets.length) {
        this.finish();
      } else {
        this.beginPoint();
      }
    }
    return this.getSnapshot();
  }

  private beginPoint(): void {
    this.pointSamples = [];
    this.rejectedForPoint = 0;
    this.lastAcceptedFeatureTs = null;
    this.lastAcceptedIrisFeatures = null;
    this.pointShownAtMs = null;
    this.phase = "settling";
    this.message = null;
  }

  private failPoint(target: CalibrationTarget, reason: string): void {
    this.phase = "point_failed";
    this.message = `Point ${target.id} failed (${reason}). Retry when fixation is stable.`;
  }

  private finish(): void {
    this.phase = "fitting";
    try {
      const trainSamples = this.allSamples.filter((s) => !s.targetId.startsWith("val-"));
      const validationSamples = this.allSamples.filter((s) =>
        s.targetId.startsWith("val-"),
      );
      const planeForReport = this.frozenPlane ?? this.plane;
      const fitConfig = { ...this.fitConfig };
      const sessionRejected = {
        train: this.rejectedTrainTotal,
        validation: this.rejectedValidationTotal,
      };
      let model = fitCalibrationModel(trainSamples, {
        basisKind: fitConfig.basisKind,
        ridgeLambda: fitConfig.ridgeLambda,
        featureSubset: fitConfig.featureSubset,
        rejectedSampleCount:
          sessionRejected.train + sessionRejected.validation,
      });
      const report = buildAccuracyReport({
        model,
        trainSamples,
        validationSamples,
        calibrationPlane: planeForReport,
        meanKeyWidthPx: this.accuracyExtras.meanKeyWidthPx ?? null,
        inferenceFps: this.accuracyExtras.inferenceFps,
        inferenceLatencyMs: this.accuracyExtras.inferenceLatencyMs,
        sessionRejected,
      });
      model = withValidationQuality(model, report.validation.medianNorm);
      this.model = model;
      this.report = report;
      this.diagnostics = buildDiagnosticBundle({
        model,
        trainSamples,
        validationSamples,
        calibrationPlane: planeForReport,
        meanKeyWidthPx: this.accuracyExtras.meanKeyWidthPx ?? null,
        dataSource: "session_held_out",
        fitConfig,
      });
      this.phase = "complete";
      this.pointShownAtMs = null;
      this.message =
        model.quality === "insufficient"
          ? "Calibration finished but validation error is high — treat gaze as research-quality only. Do not move the calibration plane without recalibrating."
          : "Calibration complete. Moving or resizing the calibration plane can invalidate physical gaze alignment — recalibrate after layout changes.";
    } catch (err) {
      this.phase = "point_failed";
      this.message = err instanceof Error ? err.message : String(err);
    }
  }
}

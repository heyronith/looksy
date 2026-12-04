import { extractGazeFeatures, isUsableForCalibration } from "./extractFeatures";
import { buildAccuracyReport } from "./evaluateCalibration";
import { fitCalibrationModel, withValidationQuality } from "./fitCalibration";
import { defaultCalibrationPlan } from "./targets";
import type {
  AccuracyReport,
  CalibrationModelV1,
  CalibrationTarget,
  CollectedSample,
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
  progress: number;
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
   * Max L2 motion in (mean_iris_u, mean_iris_v) vs previous accepted sample.
   * Larger jumps are treated as unstable fixation (default 0.1).
   */
  maxIrisMotion?: number;
  /** Injectable wall clock (ms) for tests. */
  nowMs?: () => number;
};

type AccuracyExtras = {
  meanKeyWidthPx?: number | null;
  inferenceFps?: number | null;
  inferenceLatencyMs?: number | null;
};

/**
 * Guided multi-point calibration collector with settling, spacing, uniqueness,
 * and fixation-stability guards (applied to fit and validation targets alike).
 */
export class CalibrationSession {
  private readonly samplesPerPoint: number;
  private readonly maxRejects: number;
  private readonly settleMs: number;
  private readonly minSampleSpacingMs: number;
  private readonly maxIrisMotion: number;
  private readonly nowMs: () => number;

  private targets: CalibrationTarget[];
  private index = 0;
  private phase: SessionPhase = "idle";
  private pointSamples: CollectedSample[] = [];
  private allSamples: CollectedSample[] = [];
  private rejectedForPoint = 0;
  private message: string | null = null;
  private model: CalibrationModelV1 | null = null;
  private report: AccuracyReport | null = null;
  private plane: PlaneBounds = { left: 0, top: 0, width: 800, height: 450 };
  private accuracyExtras: AccuracyExtras = {};

  /** Wall time when the current target became visible (null until notified). */
  private pointShownAtMs: number | null = null;
  private lastAcceptedFeatureTs: number | null = null;
  /** First six iris-geometry features for fixation stability. */
  private lastAcceptedIrisFeatures: number[] | null = null;

  constructor(options: CalibrationSessionOptions = {}) {
    this.samplesPerPoint = options.samplesPerPoint ?? 8;
    this.maxRejects = options.maxRejectsPerPoint ?? 60;
    this.settleMs = options.settleMs ?? 600;
    this.minSampleSpacingMs = options.minSampleSpacingMs ?? 80;
    this.maxIrisMotion = options.maxIrisMotion ?? 0.1;
    this.nowMs = options.nowMs ?? (() => Date.now());
    this.targets = defaultCalibrationPlan({
      includeExtras: options.includeExtras ?? false,
    });
  }

  setPlane(plane: PlaneBounds): void {
    this.plane = plane;
  }

  setAccuracyExtras(extras: AccuracyExtras): void {
    this.accuracyExtras = extras;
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
      progress: this.targets.length ? donePoints / this.targets.length : 0,
    };
  }

  start(options?: { includeExtras?: boolean }): void {
    if (options?.includeExtras != null) {
      this.targets = defaultCalibrationPlan({ includeExtras: options.includeExtras });
    }
    this.index = 0;
    this.pointSamples = [];
    this.allSamples = [];
    this.rejectedForPoint = 0;
    this.message = null;
    this.model = null;
    this.report = null;
    this.beginPoint();
  }

  /**
   * Call when the current fixation target is actually painted on screen.
   * Settling time is measured from this instant — not from the previous sample.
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
  }

  retryPoint(): void {
    if (this.phase !== "point_failed" && this.phase !== "point_collecting" && this.phase !== "settling") {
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

  /** Ingest one tracking frame while a point is active. */
  ingestFeatures(features: FaceFeaturesV1 | null, wallNowMs?: number): SessionSnapshot {
    if (
      this.phase !== "point_collecting" &&
      this.phase !== "settling"
    ) {
      return this.getSnapshot();
    }
    const target = this.targets[this.index];
    if (!target) return this.getSnapshot();

    const now = wallNowMs ?? this.nowMs();

    if (this.pointShownAtMs == null) {
      // Target not painted yet — do not accept or reject.
      this.phase = "settling";
      return this.getSnapshot();
    }

    const sinceShown = now - this.pointShownAtMs;
    if (sinceShown < this.settleMs) {
      this.phase = "settling";
      return this.getSnapshot();
    }
    this.phase = "point_collecting";

    const extracted = extractGazeFeatures(features);
    if (!isUsableForCalibration(extracted) || !extracted.vector) {
      this.rejectedForPoint += 1;
      if (this.rejectedForPoint >= this.maxRejects) {
        this.failPoint(target, extracted.validity);
      }
      return this.getSnapshot();
    }

    const featureTs = extracted.timestamp_ms;
    if (
      this.lastAcceptedFeatureTs != null &&
      featureTs <= this.lastAcceptedFeatureTs
    ) {
      this.rejectedForPoint += 1;
      if (this.rejectedForPoint >= this.maxRejects) {
        this.failPoint(target, "stale_frame");
      }
      return this.getSnapshot();
    }

    if (
      this.lastAcceptedFeatureTs != null &&
      featureTs - this.lastAcceptedFeatureTs < this.minSampleSpacingMs
    ) {
      // Too soon — wait without counting as a hard reject.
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
        this.rejectedForPoint += 1;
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
      let model = fitCalibrationModel(trainSamples);
      const report = buildAccuracyReport({
        model,
        trainSamples,
        validationSamples,
        calibrationPlane: this.plane,
        meanKeyWidthPx: this.accuracyExtras.meanKeyWidthPx ?? null,
        inferenceFps: this.accuracyExtras.inferenceFps,
        inferenceLatencyMs: this.accuracyExtras.inferenceLatencyMs,
      });
      model = withValidationQuality(model, report.validation.medianNorm);
      this.model = model;
      this.report = report;
      this.phase = "complete";
      this.pointShownAtMs = null;
      this.message =
        model.quality === "insufficient"
          ? "Calibration finished but validation error is high — treat gaze as research-quality only."
          : "Calibration complete. Validation metrics are shown below.";
    } catch (err) {
      this.phase = "point_failed";
      this.message = err instanceof Error ? err.message : String(err);
    }
  }
}

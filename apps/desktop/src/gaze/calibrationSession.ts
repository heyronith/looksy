import { isUsableForCalibration } from "./extractFeatures";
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
import { extractGazeFeatures } from "./extractFeatures";

export type SessionPhase =
  | "idle"
  | "running"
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
  message: string | null;
  model: CalibrationModelV1 | null;
  report: AccuracyReport | null;
  progress: number;
};

export type CalibrationSessionOptions = {
  samplesPerPoint?: number;
  includeExtras?: boolean;
  maxRejectsPerPoint?: number;
};

/**
 * Guided multi-point calibration collector.
 * Blink / missing-iris / no-face samples are rejected per point.
 */
export class CalibrationSession {
  private readonly samplesPerPoint: number;
  private readonly maxRejects: number;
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

  constructor(options: CalibrationSessionOptions = {}) {
    this.samplesPerPoint = options.samplesPerPoint ?? 8;
    this.maxRejects = options.maxRejectsPerPoint ?? 40;
    this.targets = defaultCalibrationPlan({
      includeExtras: options.includeExtras ?? false,
    });
  }

  setPlane(plane: PlaneBounds): void {
    this.plane = plane;
  }

  getSnapshot(): SessionSnapshot {
    const current = this.targets[this.index] ?? null;
    const donePoints = Math.min(this.index, this.targets.length);
    return {
      phase: this.phase,
      targets: [...this.targets],
      index: this.index,
      current,
      collected: this.pointSamples.length,
      needed: this.samplesPerPoint,
      rejectedForPoint: this.rejectedForPoint,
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
    this.phase = "point_collecting";
  }

  cancel(): void {
    this.phase = "cancelled";
    this.message = "Calibration cancelled";
    this.pointSamples = [];
  }

  retryPoint(): void {
    if (this.phase !== "point_failed" && this.phase !== "point_collecting") return;
    this.pointSamples = [];
    this.rejectedForPoint = 0;
    this.message = null;
    this.phase = "point_collecting";
  }

  /** Ingest one tracking frame while a point is active. */
  ingestFeatures(features: FaceFeaturesV1 | null): SessionSnapshot {
    if (this.phase !== "point_collecting") return this.getSnapshot();
    const target = this.targets[this.index];
    if (!target) return this.getSnapshot();

    const extracted = extractGazeFeatures(features);
    if (!isUsableForCalibration(extracted)) {
      this.rejectedForPoint += 1;
      if (this.rejectedForPoint >= this.maxRejects) {
        this.phase = "point_failed";
        this.message = `Point ${target.id} failed (${extracted.validity}). Retry when face/iris are stable.`;
      }
      return this.getSnapshot();
    }

    this.pointSamples.push({
      targetId: target.id,
      features: extracted,
      target: { x: target.x, y: target.y },
    });

    if (this.pointSamples.length >= this.samplesPerPoint) {
      this.allSamples.push(...this.pointSamples);
      this.pointSamples = [];
      this.rejectedForPoint = 0;
      this.index += 1;
      if (this.index >= this.targets.length) {
        this.finish();
      } else {
        this.phase = "point_collecting";
        this.message = null;
      }
    }
    return this.getSnapshot();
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
        plane: this.plane,
      });
      model = withValidationQuality(model, report.validation.medianNorm);
      this.model = model;
      this.report = report;
      this.phase = "complete";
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

/**
 * Glance-lab session (Task 05.5 / 05.5a / 05.5b): per-glance landing error with
 * paint-timed windows (step-id based), iris distance from per-frame width,
 * arrival curves, and a paint-fallback so repeated letters never stall.
 */

import type {
  AngularGeometryContext,
  PhysicalDisplayConfig,
} from "../gaze/physicalDisplayGeometry";
import type { PlaneBounds } from "../gaze/types";
import type { FaceFeaturesV1 } from "../tracking/types";
import { planeMatchesFullscreenViewport } from "../lib/windowGeometry";
import type { WindowGeometrySnapshot } from "../lib/windowGeometry";
import { MovingMedian2D } from "./gazeMedian";
import { planeNormToDegrees, type KeyCentreDegrees } from "./pxToDegrees";
import {
  aggregateArrivalCurve,
  computeGlanceArrivalBins,
  type ArrivalBin,
  type ArrivalCurveAggregate,
} from "./glanceLabArrival";
import {
  IrisDistanceTracker,
  distanceSanityCheck,
  irisDiameterPx,
  iqr,
  median,
} from "./glanceLabDistance";
import {
  buildGlanceLabCells,
  summarizeDistance,
  type GlanceLabBundle,
} from "./glanceLabExport";
import {
  computeGlanceLabGeometryPx,
  glanceLabKeyCentresDeg,
  nearestGlanceLabKey,
  type GlanceLabGeometryPx,
  type GlanceLabWidthMode,
} from "./glanceLabLayout";
import type { GlanceRecord } from "./glanceLabStats";
import {
  glanceLabStareLetters,
  glanceLabTypingWords,
} from "./glanceLabWords";
import {
  GLANCE_LAB_TIMING,
  highlightDurationMs,
  medianSmoothedGlance,
  type GlanceLabBlock,
  type GlanceSample,
} from "./glanceLabWindows";

export type GlanceLabPhase =
  | "fullscreen_blocked"
  | "distance_failed"
  | "running"
  | "complete";

export type GlanceLabUiState = {
  phase: GlanceLabPhase;
  widthMode: GlanceLabWidthMode;
  block: GlanceLabBlock;
  /** Monotonic trial id — changes every step even when the letter repeats. */
  stepIndex: number;
  highlightKey: string | null;
  /**
   * True when this step reuses the previous letter; Host blanks the ring for
   * one frame so the user sees a restart.
   */
  repeatLetter: boolean;
  promptWord: string | null;
  statusLine: string | null;
  progressLabel: string;
  geometry: GlanceLabGeometryPx;
  showGazeDot: boolean;
  gazePx: { x: number; y: number } | null;
  diagnostics: {
    samplesPerSecond: number;
    facePresent: boolean;
    distanceMm: number | null;
    distanceMedianMm: number | null;
    distanceIqrMm: number | null;
    cameraWidthPx: number;
    cameraHeightPx: number;
    glanceCount: number;
    medianRenderDelayMs: number | null;
    paintFallbacks: number;
    lastError: string | null;
  };
};

export type GlanceLabGazeIn = {
  tMs: number;
  planeNorm: { x: number; y: number };
  facePresent: boolean;
  features?: FaceFeaturesV1 | null;
  /** Actual width of the frame that produced the landmarks. */
  frameWidthPx?: number;
};

type Step = {
  kind: "letter";
  widthMode: GlanceLabWidthMode;
  block: GlanceLabBlock;
  key: string;
  word?: string;
  letterIndex?: number;
};

export function buildGlanceLabSchedule(options?: {
  typingWords?: readonly string[];
  stareLetters?: readonly string[];
  widthModes?: readonly GlanceLabWidthMode[];
}): Step[] {
  const words = options?.typingWords ?? glanceLabTypingWords();
  const stares = options?.stareLetters ?? glanceLabStareLetters();
  const widthModes = options?.widthModes ?? (["full", "pct60"] as const);
  const steps: Step[] = [];
  for (const widthMode of widthModes) {
    for (const word of words) {
      [...word].forEach((key, letterIndex) => {
        steps.push({
          kind: "letter",
          widthMode,
          block: "typing",
          key,
          word,
          letterIndex,
        });
      });
    }
    for (const key of stares) {
      steps.push({
        kind: "letter",
        widthMode,
        block: "stare",
        key,
      });
    }
  }
  return steps;
}

export function glanceLabFullscreenGate(
  plane: PlaneBounds,
  windowGeo: WindowGeometrySnapshot | null,
): { ok: boolean; reason: string | null } {
  if (!windowGeo) {
    return { ok: false, reason: "Glance lab needs fullscreen" };
  }
  if (!planeMatchesFullscreenViewport(plane, windowGeo)) {
    return { ok: false, reason: "Glance lab needs fullscreen" };
  }
  return { ok: true, reason: null };
}

export class GlanceLabSession {
  private readonly localPlane: PlaneBounds;
  private readonly physical: PhysicalDisplayConfig;
  private ctx: AngularGeometryContext;
  private readonly appGitSha: string;
  private readonly cameraWidthPx: number;
  private readonly cameraHeightPx: number;
  private readonly validationMedianDeg: number | null;
  private readonly distance: IrisDistanceTracker;
  private readonly schedule: Step[];
  private readonly fullscreenOk: boolean;

  private phase: GlanceLabPhase = "running";
  private stepIndex = 0;
  /** Gaze-clock time when the step was scheduled (highlight requested). */
  private stepScheduledAtMs: number | null = null;
  /** Gaze-clock time when the highlight first painted (RAF). */
  private stepOnsetMs: number | null = null;
  private awaitingPaint = false;
  private labStartedAtMs: number | null = null;
  private sanityChecked = false;
  private sanityOk: boolean | null = null;
  private sanityLiveMedianMm: number | null = null;
  private geo: GlanceLabGeometryPx;
  private keysDeg: Record<string, KeyCentreDegrees>;
  private sampleBuf: GlanceSample[] = [];
  private glances: GlanceRecord[] = [];
  private arrivalPerGlance: ArrivalBin[][] = [];
  private renderDelaysMs: number[] = [];
  private paintOnsetsMs: number[] = [];
  private paintFallbacks = 0;
  private repeatLetter = false;
  private distanceMmLog: number[] = [];
  private showGazeDot = false;
  private gazePx: { x: number; y: number } | null = null;
  private lastFacePresent = false;
  private lastError: string | null = null;
  private sampleTimesMs: number[] = [];
  private statusLine: string | null = null;
  private disposed = false;
  private uiDirtyCallback: (() => void) | null = null;
  private readonly hitMedian = new MovingMedian2D();
  private readonly skipDistanceSanity: boolean;

  constructor(options: {
    plane: PlaneBounds;
    ctx: AngularGeometryContext;
    physical: PhysicalDisplayConfig;
    appGitSha?: string;
    cameraWidthPx: number;
    cameraHeightPx: number;
    calibrationValidationMedianDeg?: number | null;
    /** Median iris px from the 25-dot calib (same frame-width convention). */
    irisPxCal?: number | null;
    windowGeo?: WindowGeometrySnapshot | null;
    skipFullscreenGate?: boolean;
    /** Test override: typing words / stare letters / width modes. */
    typingWords?: readonly string[];
    stareLetters?: readonly string[];
    widthModes?: readonly GlanceLabWidthMode[];
    skipDistanceSanity?: boolean;
  }) {
    this.localPlane = {
      left: 0,
      top: 0,
      width: options.plane.width,
      height: options.plane.height,
    };
    this.physical = options.physical;
    this.ctx = options.ctx;
    this.appGitSha = options.appGitSha ?? "unknown";
    this.cameraWidthPx = options.cameraWidthPx;
    this.cameraHeightPx = options.cameraHeightPx;
    this.validationMedianDeg = options.calibrationValidationMedianDeg ?? null;
    this.skipDistanceSanity = options.skipDistanceSanity === true;
    this.distance = new IrisDistanceTracker(options.physical.viewingDistanceMm);
    if (options.irisPxCal != null && options.irisPxCal > 0) {
      this.distance.setCalibrationIrisPx(options.irisPxCal);
    }
    this.schedule = buildGlanceLabSchedule({
      typingWords: options.typingWords,
      stareLetters: options.stareLetters,
      widthModes: options.widthModes,
    });
    this.geo = computeGlanceLabGeometryPx(
      this.localPlane.width,
      this.localPlane.height,
      "full",
    );
    this.keysDeg = this.recomputeKeys();

    const gate = options.skipFullscreenGate
      ? { ok: true, reason: null }
      : glanceLabFullscreenGate(options.plane, options.windowGeo ?? null);
    this.fullscreenOk = gate.ok;
    if (!gate.ok) {
      this.phase = "fullscreen_blocked";
      this.statusLine = gate.reason;
      return;
    }
    this.statusLine = "Look at each highlighted key";
  }

  private recomputeKeys() {
    return glanceLabKeyCentresDeg({
      geo: this.geo,
      plane: this.localPlane,
      ctx: this.ctx,
      physical: {
        ...this.physical,
        viewingDistanceMm:
          this.distance.getSnapshot().lastDistanceMm ??
          this.physical.viewingDistanceMm,
      },
    });
  }

  private applyLiveDistance(distanceMm: number | null): void {
    if (distanceMm == null || !(distanceMm > 0)) return;
    if (this.ctx.eyeMm) {
      this.ctx = {
        ...this.ctx,
        eyeMm: { ...this.ctx.eyeMm, z: distanceMm },
      };
    }
    this.keysDeg = this.recomputeKeys();
  }

  setUiDirtyCallback(cb: (() => void) | null): void {
    this.uiDirtyCallback = cb;
  }

  private markDirty(): void {
    this.uiDirtyCallback?.();
  }

  toggleGazeDot(): void {
    this.showGazeDot = !this.showGazeDot;
    this.markDirty();
  }

  /**
   * Host calls this on the first animation frame after a new stepIndex paints,
   * using the same gaze clock (`performance.now` / frameTimestampMs).
   */
  noteHighlightPainted(gazeClockMs: number): void {
    if (!this.awaitingPaint || this.stepScheduledAtMs == null) return;
    this.recordPaint(gazeClockMs, false);
  }

  private recordPaint(gazeClockMs: number, fallback: boolean): void {
    if (!this.awaitingPaint || this.stepScheduledAtMs == null) return;
    this.stepOnsetMs = gazeClockMs;
    this.awaitingPaint = false;
    this.renderDelaysMs.push(gazeClockMs - this.stepScheduledAtMs);
    this.paintOnsetsMs.push(gazeClockMs);
    if (fallback) this.paintFallbacks += 1;
    this.markDirty();
  }

  /** If RAF never arrives, use the scheduled time so the lab cannot stall. */
  private maybePaintFallback(tMs: number): void {
    if (!this.awaitingPaint || this.stepScheduledAtMs == null) return;
    if (this.stepOnsetMs != null) return;
    if (tMs - this.stepScheduledAtMs < GLANCE_LAB_TIMING.paintFallbackMs) {
      return;
    }
    this.recordPaint(this.stepScheduledAtMs, true);
  }

  pushGazePoint(point: GlanceLabGazeIn): void {
    if (this.disposed || !this.fullscreenOk) return;
    if (this.phase === "distance_failed" || this.phase === "complete") {
      this.markDirty();
      return;
    }
    if (this.phase !== "running") {
      this.markDirty();
      return;
    }

    if (this.labStartedAtMs == null) this.labStartedAtMs = point.tMs;

    this.sampleTimesMs.push(point.tMs);
    if (this.sampleTimesMs.length > 120) this.sampleTimesMs.shift();
    this.lastFacePresent = point.facePresent;

    const frameW =
      point.frameWidthPx != null && point.frameWidthPx > 0
        ? point.frameWidthPx
        : this.cameraWidthPx;
    const irisPx = irisDiameterPx(point.features, frameW);
    if (irisPx != null) {
      const d = this.distance.pushIrisPx(irisPx);
      if (d != null) {
        this.distanceMmLog.push(d);
        this.applyLiveDistance(d);
      }
    } else {
      this.distance.pushIrisPx(null);
    }

    this.maybeRunDistanceSanity(point.tMs);

    if (this.phase !== "running") {
      this.markDirty();
      return;
    }

    const deg = planeNormToDegrees(
      point.planeNorm,
      this.localPlane,
      this.ctx,
    );
    const sm = this.hitMedian.push(
      point.planeNorm.x * this.localPlane.width,
      point.planeNorm.y * this.localPlane.height,
    );
    this.gazePx = { x: sm.x, y: sm.y };

    if (point.facePresent) {
      this.sampleBuf.push({ tMs: point.tMs, xDeg: deg.x_deg, yDeg: deg.y_deg });
      if (this.sampleBuf.length > 600) this.sampleBuf.shift();
    }

    if (this.stepScheduledAtMs == null) {
      this.beginStep(point.tMs);
      this.markDirty();
      return;
    }

    // Wait until the highlight has painted (or fallback) before counting duration.
    if (this.stepOnsetMs == null) {
      this.maybePaintFallback(point.tMs);
    }
    if (this.stepOnsetMs == null) {
      this.markDirty();
      return;
    }

    const step = this.schedule[this.stepIndex];
    if (!step) {
      this.phase = "complete";
      this.statusLine = "Glance lab complete — export when ready.";
      this.markDirty();
      return;
    }

    const dur = highlightDurationMs(step.block);
    if (point.tMs - this.stepOnsetMs >= dur) {
      this.finishStep();
      this.stepIndex += 1;
      if (this.stepIndex >= this.schedule.length) {
        this.phase = "complete";
        this.statusLine = "Glance lab complete — export when ready.";
      } else {
        this.beginStep(point.tMs);
      }
    }
    this.markDirty();
  }

  private maybeRunDistanceSanity(tMs: number): void {
    if (this.skipDistanceSanity) return;
    if (this.sanityChecked || this.labStartedAtMs == null) return;
    if (tMs - this.labStartedAtMs < GLANCE_LAB_TIMING.distanceSanityMs) return;
    this.sanityChecked = true;
    const liveMed = median(this.distanceMmLog);
    this.sanityLiveMedianMm = liveMed;
    const check = distanceSanityCheck({
      dCalMm: this.physical.viewingDistanceMm,
      liveMedianMm: liveMed ?? NaN,
      tol: GLANCE_LAB_TIMING.distanceSanityTol,
    });
    this.sanityOk = check.ok;
    if (!check.ok) {
      this.phase = "distance_failed";
      this.statusLine = "distance check failed";
      this.lastError = `distance check failed: live ${check.liveMedianMm.toFixed(0)} mm vs configured ${check.dCalMm.toFixed(0)} mm`;
      console.warn("[glance-lab]", this.lastError);
    }
  }

  private beginStep(tMs: number): void {
    const step = this.schedule[this.stepIndex];
    if (!step) return;
    if (this.geo.widthMode !== step.widthMode) {
      this.geo = computeGlanceLabGeometryPx(
        this.localPlane.width,
        this.localPlane.height,
        step.widthMode,
      );
      this.keysDeg = this.recomputeKeys();
    }
    const prev =
      this.stepIndex > 0 ? this.schedule[this.stepIndex - 1] : null;
    this.repeatLetter = Boolean(prev && prev.key === step.key);
    this.stepScheduledAtMs = tMs;
    this.stepOnsetMs = null;
    this.awaitingPaint = true;
    this.sampleBuf = this.sampleBuf.filter((s) => s.tMs >= tMs - 200);
    this.statusLine =
      step.block === "typing"
        ? `Typing · ${step.word ?? ""}`
        : "Long stare";
  }

  private finishStep(): void {
    const step = this.schedule[this.stepIndex];
    if (!step || this.stepOnsetMs == null) return;
    const glance = medianSmoothedGlance({
      samples: this.sampleBuf,
      onsetMs: this.stepOnsetMs,
      block: step.block,
    });
    if (!glance) return;
    const key = this.keysDeg[step.key];
    if (!key) return;
    const nearest = nearestGlanceLabKey(glance.xDeg, glance.yDeg, this.keysDeg);
    const distSnap = this.distance.getSnapshot();

    let arrivalBins: ArrivalBin[] | undefined;
    if (step.block === "typing") {
      const prevKeyId =
        step.letterIndex != null && step.letterIndex > 0 && step.word
          ? step.word[step.letterIndex - 1]!
          : this.previousTypingKey();
      const prev = prevKeyId ? this.keysDeg[prevKeyId] : null;
      arrivalBins = computeGlanceArrivalBins({
        samples: this.sampleBuf,
        onsetMs: this.stepOnsetMs,
        current: { xDeg: key.x_deg, yDeg: key.y_deg },
        previous: prev
          ? { xDeg: prev.x_deg, yDeg: prev.y_deg }
          : null,
      });
      this.arrivalPerGlance.push(arrivalBins);
    }

    this.glances.push({
      targetKey: step.key,
      dxDeg: glance.xDeg - key.x_deg,
      dyDeg: glance.yDeg - key.y_deg,
      nearestKey: nearest?.id ?? step.key,
      distanceMm: distSnap.lastDistanceMm,
      block: step.block,
      widthMode: step.widthMode,
      word: step.word,
      letterIndex: step.letterIndex,
      arrivalBins,
    });
  }

  private previousTypingKey(): string | null {
    for (let i = this.stepIndex - 1; i >= 0; i -= 1) {
      const s = this.schedule[i]!;
      if (s.block === "typing") return s.key;
    }
    return null;
  }

  getUiState(): GlanceLabUiState {
    const step = this.schedule[this.stepIndex] ?? null;
    const distSnap = this.distance.getSnapshot();
    const distSamples = this.distanceMmLog;
    return {
      phase: this.phase,
      widthMode: step?.widthMode ?? this.geo.widthMode,
      block: step?.block ?? "typing",
      stepIndex: this.stepIndex,
      highlightKey:
        this.phase === "running" && step ? step.key : null,
      repeatLetter: this.repeatLetter,
      promptWord: step?.block === "typing" ? (step.word ?? null) : null,
      statusLine: this.statusLine,
      progressLabel: `${Math.min(this.stepIndex + 1, this.schedule.length)}/${this.schedule.length}`,
      geometry: this.geo,
      showGazeDot: this.showGazeDot,
      gazePx: this.gazePx,
      diagnostics: {
        samplesPerSecond: this.samplesPerSecond(),
        facePresent: this.lastFacePresent,
        distanceMm: distSnap.lastDistanceMm,
        distanceMedianMm: median(distSamples),
        distanceIqrMm: iqr(distSamples),
        cameraWidthPx: this.cameraWidthPx,
        cameraHeightPx: this.cameraHeightPx,
        glanceCount: this.glances.length,
        medianRenderDelayMs: median(this.renderDelaysMs),
        paintFallbacks: this.paintFallbacks,
        lastError: this.lastError,
      },
    };
  }

  buildBundle(): GlanceLabBundle {
    const distSnap = this.distance.getSnapshot();
    const distSummary = summarizeDistance(this.distanceMmLog);
    return {
      schemaVersion: 1,
      task: "05.5",
      createdAtMs: Date.now(),
      appGitSha: this.appGitSha,
      camera: {
        widthPx: this.cameraWidthPx,
        heightPx: this.cameraHeightPx,
      },
      calibrationValidationMedianDeg: this.validationMedianDeg,
      medianRenderDelayMs: median(this.renderDelaysMs),
      paintFallbacks: this.paintFallbacks,
      arrivalCurve: aggregateArrivalCurve(this.arrivalPerGlance),
      distance: {
        dCalMm: distSnap.dCalMm,
        irisPxCal: distSnap.irisPxCal,
        medianMm: distSummary.medianMm,
        iqrMm: distSummary.iqrMm,
        sanityOk: this.sanityOk,
        sanityLiveMedianMm: this.sanityLiveMedianMm,
      },
      cells: buildGlanceLabCells(this.glances),
      glances: structuredClone(this.glances),
    };
  }

  /** Test helper: expose aggregate arrival curve. */
  getArrivalCurve(): ArrivalCurveAggregate[] {
    return aggregateArrivalCurve(this.arrivalPerGlance);
  }

  /** Test helper: gaze-clock paint onsets (one per completed paint/fallback). */
  getPaintOnsetsMs(): readonly number[] {
    return this.paintOnsetsMs;
  }

  scheduleLength(): number {
    return this.schedule.length;
  }

  dispose(): void {
    this.disposed = true;
    this.uiDirtyCallback = null;
  }

  private samplesPerSecond(): number {
    const now = this.sampleTimesMs[this.sampleTimesMs.length - 1];
    if (now == null) return 0;
    const cutoff = now - 1000;
    let n = 0;
    for (let i = this.sampleTimesMs.length - 1; i >= 0; i -= 1) {
      if (this.sampleTimesMs[i]! < cutoff) break;
      n += 1;
    }
    return n;
  }
}

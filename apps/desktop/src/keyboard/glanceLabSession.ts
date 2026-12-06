/**
 * Glance-lab session (Task 05.5): measure per-glance landing error on a
 * Mac-style keyboard at typing pace and long stare, for two widths.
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
  IrisDistanceTracker,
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
  highlightDurationMs,
  medianSmoothedGlance,
  type GlanceLabBlock,
  type GlanceSample,
} from "./glanceLabWindows";

export type GlanceLabPhase =
  | "fullscreen_blocked"
  | "running"
  | "complete";

export type GlanceLabUiState = {
  phase: GlanceLabPhase;
  widthMode: GlanceLabWidthMode;
  block: GlanceLabBlock;
  highlightKey: string | null;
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
    lastError: string | null;
  };
};

export type GlanceLabGazeIn = {
  tMs: number;
  planeNorm: { x: number; y: number };
  facePresent: boolean;
  features?: FaceFeaturesV1 | null;
};

type Step =
  | {
      kind: "letter";
      widthMode: GlanceLabWidthMode;
      block: GlanceLabBlock;
      key: string;
      word?: string;
      letterIndex?: number;
    };

function buildSchedule(): Step[] {
  const words = glanceLabTypingWords();
  const stares = glanceLabStareLetters();
  const steps: Step[] = [];
  for (const widthMode of ["full", "pct60"] as const) {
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
  private stepOnsetMs: number | null = null;
  private geo: GlanceLabGeometryPx;
  private keysDeg: Record<string, KeyCentreDegrees>;
  private sampleBuf: GlanceSample[] = [];
  private glances: GlanceRecord[] = [];
  private distanceMmLog: number[] = [];
  private irisCalibSamples: number[] = [];
  private showGazeDot = false;
  private gazePx: { x: number; y: number } | null = null;
  private lastFacePresent = false;
  private lastError: string | null = null;
  private sampleTimesMs: number[] = [];
  private statusLine: string | null = null;
  private disposed = false;
  private uiDirtyCallback: (() => void) | null = null;
  private readonly hitMedian = new MovingMedian2D();

  constructor(options: {
    plane: PlaneBounds;
    ctx: AngularGeometryContext;
    physical: PhysicalDisplayConfig;
    appGitSha?: string;
    cameraWidthPx: number;
    cameraHeightPx: number;
    /** wet_refit / calib validation median when available. */
    calibrationValidationMedianDeg?: number | null;
    /** Pre-collected iris px from the 25-dot calib (optional). */
    irisPxCal?: number | null;
    windowGeo?: WindowGeometrySnapshot | null;
    skipFullscreenGate?: boolean;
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
    this.distance = new IrisDistanceTracker(options.physical.viewingDistanceMm);
    if (options.irisPxCal != null && options.irisPxCal > 0) {
      this.distance.setCalibrationIrisPx(options.irisPxCal);
    }
    this.schedule = buildSchedule();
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

  pushGazePoint(point: GlanceLabGazeIn): void {
    if (this.disposed || !this.fullscreenOk) return;
    if (this.phase !== "running") {
      this.markDirty();
      return;
    }

    this.sampleTimesMs.push(point.tMs);
    if (this.sampleTimesMs.length > 120) this.sampleTimesMs.shift();
    this.lastFacePresent = point.facePresent;

    const irisPx = irisDiameterPx(point.features, this.cameraWidthPx);
    if (irisPx != null) {
      if (!this.distance.calibrated) {
        this.irisCalibSamples.push(irisPx);
        if (this.irisCalibSamples.length >= 30) {
          const med = median(this.irisCalibSamples);
          if (med != null) this.distance.setCalibrationIrisPx(med);
        }
      }
      const d = this.distance.pushIrisPx(irisPx);
      if (d != null) {
        this.distanceMmLog.push(d);
        this.applyLiveDistance(d);
      }
    } else {
      this.distance.pushIrisPx(null);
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
      if (this.sampleBuf.length > 400) this.sampleBuf.shift();
    }

    if (this.stepOnsetMs == null) {
      this.beginStep(point.tMs);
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
    this.stepOnsetMs = tMs;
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
    });
  }

  getUiState(): GlanceLabUiState {
    const step = this.schedule[this.stepIndex] ?? null;
    const distSnap = this.distance.getSnapshot();
    const distSamples = this.distanceMmLog;
    return {
      phase: this.phase,
      widthMode: step?.widthMode ?? this.geo.widthMode,
      block: step?.block ?? "typing",
      highlightKey: this.phase === "running" ? (step?.key ?? null) : null,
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
      distance: {
        dCalMm: distSnap.dCalMm,
        irisPxCal: distSnap.irisPxCal,
        medianMm: distSummary.medianMm,
        iqrMm: distSummary.iqrMm,
      },
      cells: buildGlanceLabCells(this.glances),
      glances: structuredClone(this.glances),
    };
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

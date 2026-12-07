/**
 * Swipe lab v2 session (Task 05.6): Mac glance layout (60% or full width),
 * 12-letter glance gate, measured-noise dual decode, optional heat-map A/B.
 */

import { DecoderClient } from "../decoder/decoderClient";
import { detectFixationsFromTrace } from "../decoder/fixations";
import type { GazeTrace, KeyCentreMap } from "../decoder/types";
import { V2_30_PARAMS } from "../decoder/params";
import type { PlaneBounds } from "../gaze/types";
import type {
  AngularGeometryContext,
  PhysicalDisplayConfig,
} from "../gaze/physicalDisplayGeometry";
import type { FaceFeaturesV1 } from "../tracking/types";
import type { WindowGeometrySnapshot } from "../lib/windowGeometry";
import { IrisDistanceTracker, irisDiameterPx } from "./glanceLabDistance";
import {
  computeGlanceLabGeometryPx,
  glanceLabGeometryForSwipeRegions,
  glanceLabKeyCentresDeg,
  type GlanceLabGeometryPx,
  type GlanceLabWidthMode,
} from "./glanceLabLayout";
import {
  GLANCE_LAB_TIMING,
  medianSmoothedGlance,
  samplesInGlanceWindow,
} from "./glanceLabWindows";
import { INTERACTION } from "./interactionConstants";
import {
  planeNormToDegrees,
  planeNormToPx,
  resolveAngularCtx,
} from "./pxToDegrees";
import {
  applyGeometricRefit,
  estimateGeometricPlaneNorm,
} from "./geometricGaze";
import {
  decodeSwipeLabV2Dual,
  identitySelfcalBias,
  type SelfcalBiasState,
} from "./swipeLabV2Decode";
import {
  computeSwipeLabV2Totals,
  type SwipeLabV2Bundle,
  type SwipeLabV2InvalidReason,
  type SwipeLabV2TracePoint,
  type SwipeLabV2WordRow,
} from "./swipeLabV2Export";
import {
  glanceLabKeyPitchDeg,
  medianSampleIntervalMs,
  swipeLabV2DispersionDeg,
} from "./swipeLabV2Fixation";
import {
  HeatmapSmoother,
  heatMapScheduledOn,
  heatmapTargetOpacities,
  type HeatmapKeyGlow,
} from "./swipeLabV2Heatmap";
import {
  buildSessionQualityExport,
  computeSessionQualityDrift,
  evaluateSessionQualityWarnings,
  logSessionQualityThresholds,
  type SessionQualitySnapshot,
  type SessionQualityWarning,
} from "./sessionQuality";
import {
  computeGlanceCheckStats,
  type GateAttemptRecord,
  type GlanceCheckSample,
  type GlanceCheckStats,
} from "./swipeLabV2Noise";
import {
  SWIPE_LAB_V2_GLANCE_CHECK_LETTERS,
  SWIPE_LAB_V2_PRACTICE_COUNT,
  SWIPE_LAB_V2_SCORED_COUNT,
  swipeLabV2WordList,
  type SwipeLabV2Word,
} from "./swipeLabV2Words";
import {
  SwipeLabRegionMachine,
  type SwipeLabRegionSample,
} from "./swipeLabRegions";
import type { SwipeLabGeometryPx } from "./swipeLabLayout";
import { swipeLabFullscreenGate } from "./swipeLabSession";

export type SwipeLabV2GazeIn = {
  tMs: number;
  planeNorm: { x: number; y: number };
  facePresent: boolean;
  features?: FaceFeaturesV1 | null;
  frameWidthPx?: number;
  /** Unique camera frames in the last ~1 s (Task 05.6f). */
  cameraFps?: number | null;
  /** Aggregate-only lighting/pose snapshot (no crops). */
  quality?: SessionQualitySnapshot | null;
};

export type SwipeLabV2Phase =
  | "fullscreen_blocked"
  | "glance_check"
  | "gate"
  | "lab"
  | "feedback"
  | "complete";

export type SwipeLabV2UiState = {
  phase: SwipeLabV2Phase;
  promptWord: string | null;
  wordIndex: number;
  wordTotal: number;
  practice: boolean;
  feedback: { top1: string; correct: boolean } | null;
  statusLine: string | null;
  highlightKey: string | null;
  gateMessage: string | null;
  gateDetails: {
    medianErrDeg: number | null;
    sigmaXDeg: number;
    sigmaYDeg: number;
    biasDxDeg: number;
    biasDyDeg: number;
    distanceLiveMm: number | null;
    distanceBaselineMm: number;
    samplesPerLetter: number[];
    qualityWarning: string | null;
    geometricMedianErrDeg: number | null;
    geometricSigmaXDeg: number | null;
    geometricSigmaYDeg: number | null;
    geometricBiasDxDeg: number | null;
    geometricBiasDyDeg: number | null;
  } | null;
  heatMapOn: boolean;
  heatMapGlows: HeatmapKeyGlow[];
  gazePx: { x: number; y: number } | null;
  showGazeDot: boolean;
  geometry: GlanceLabGeometryPx;
  qualityWarning: SessionQualityWarning | null;
  diagnostics: {
    decoderReady: boolean;
    decodeInFlight: boolean;
    samplesPerSecond: number;
    cameraFps: number | null;
    facePresent: boolean;
    distanceMm: number | null;
    cameraWidthPx: number;
    cameraHeightPx: number;
    glanceCheck: GlanceCheckStats | null;
    glanceCheckGeometric: GlanceCheckStats | null;
    regionPhase: string;
    lastError: string | null;
    qualityWarning: string | null;
    eyeBrightness: number | null;
    eyeContrast: number | null;
    faceDriftFrac: number | null;
    yawDriftDeg: number | null;
    pitchDriftDeg: number | null;
  };
};

export class SwipeLabV2Session {
  private physical: PhysicalDisplayConfig;
  private ctx: AngularGeometryContext;
  private readonly localPlane: PlaneBounds;
  private geo: GlanceLabGeometryPx;
  private regionGeo: SwipeLabGeometryPx;
  private keysDeg: KeyCentreMap;
  private readonly words: SwipeLabV2Word[];
  private readonly regions = new SwipeLabRegionMachine();
  private readonly decoder = new DecoderClient();
  private readonly distance: IrisDistanceTracker;
  private readonly heatmap = new HeatmapSmoother();
  private readonly appGitSha: string;
  private readonly cameraWidthPx: number;
  private readonly cameraHeightPx: number;
  private readonly fullscreenOk: boolean;
  private readonly irisPxCal: number | null;
  private readonly cropReadback: boolean;
  private readonly cameraFrameRate: number | null;
  private readonly geometricRefitMatrix: number[] | null;
  /** Glance-lab width mode (Task 05.6g); default 60%. */
  private readonly keyboardWidthMode: GlanceLabWidthMode;
  private readonly qualityBaseline: SessionQualitySnapshot;
  private liveQuality: SessionQualitySnapshot | null = null;
  private qualityWarning: SessionQualityWarning | null = null;
  private lastCameraFps: number | null = null;

  private phase: SwipeLabV2Phase = "glance_check";
  private glanceCheckIndex = 0;
  private glanceCheckOnsetMs: number | null = null;
  private glanceSamples: GlanceCheckSample[] = [];
  private glanceGeoSamples: GlanceCheckSample[] = [];
  private glanceStats: GlanceCheckStats | null = null;
  private glanceStatsGeometric: GlanceCheckStats | null = null;
  private gateAttempts: GateAttemptRecord[] = [];
  private pendingGateFail: GlanceCheckStats | null = null;
  private wordIndex = 0;
  private retryingInvalid = false;
  private feedback: { top1: string; correct: boolean } | null = null;
  private feedbackUntilMs: number | null = null;
  private showGazeDot = false;
  /** null = follow A/B schedule; boolean = H-key override. */
  private heatMapOverride: boolean | null = null;
  private statusLine: string | null = null;
  /** Status without trailing cam/gaze rate suffix (Task 05.6f). */
  private statusCore: string | null = null;
  private gazePx: { x: number; y: number } | null = null;
  private heatMapGlows: HeatmapKeyGlow[] = [];
  private lastFacePresent = false;
  private lastError: string | null = null;
  private decoderReady = false;
  private decodeInFlight = false;
  private sampleTimesMs: number[] = [];
  /** All lab-phase sample timestamps for session median interval (05.6e). */
  private labSampleTimesMs: number[] = [];
  private lastAppliedDistanceMm: number | null = null;
  private selfcal: SelfcalBiasState = identitySelfcalBias();
  private wordRows: SwipeLabV2WordRow[] = [];
  private traces: Array<{ target: string; points: SwipeLabV2TracePoint[] }> =
    [];
  private buffer: SwipeLabRegionSample[] = [];
  private swipeEntryIndex = 0;
  private disposed = false;
  private queue: SwipeLabV2GazeIn[] = [];
  private draining = false;
  private uiDirtyCallback: (() => void) | null = null;

  private decodeImpl: (
    trace: GazeTrace,
    options?: {
      alignSigmaDeg?: number;
      fixationBiasDeg?: [number, number];
      dispersionDeg?: number;
    },
  ) => Promise<{
    candidates: import("../decoder/types").DecoderV2Candidate[];
    latencyMs: number;
  }> = (trace, options) =>
    this.decoder.decode(
      {
        t_ms: Array.from(trace.t_ms),
        x_deg: Array.from(trace.x_deg),
        y_deg: Array.from(trace.y_deg),
      },
      options,
    );

  private fixationDispersionDeg(): number {
    return swipeLabV2DispersionDeg(glanceLabKeyPitchDeg(this.keysDeg));
  }

  constructor(options: {
    plane: PlaneBounds;
    ctx: AngularGeometryContext;
    physical: PhysicalDisplayConfig;
    appGitSha?: string;
    cameraWidthPx: number;
    cameraHeightPx: number;
    irisPxCal?: number | null;
    qualityBaseline?: SessionQualitySnapshot | null;
    cropReadback?: boolean;
    cameraFrameRate?: number | null;
    geometricRefitMatrix?: number[] | null;
    /** Keyboard width: glance-lab `pct60` (default) or `full`. */
    keyboardWidthMode?: GlanceLabWidthMode;
    windowGeo?: WindowGeometrySnapshot | null;
    skipFullscreenGate?: boolean;
    skipGlanceCheck?: boolean;
  }) {
    this.localPlane = {
      left: 0,
      top: 0,
      width: options.plane.width,
      height: options.plane.height,
    };
    this.physical = options.physical;
    this.ctx = resolveAngularCtx(
      options.physical,
      this.localPlane,
      options.ctx,
    );
    this.appGitSha = options.appGitSha ?? "unknown";
    this.cameraWidthPx = options.cameraWidthPx;
    this.cameraHeightPx = options.cameraHeightPx;
    this.irisPxCal = options.irisPxCal ?? null;
    this.cropReadback = options.cropReadback ?? true;
    this.cameraFrameRate = options.cameraFrameRate ?? null;
    this.geometricRefitMatrix = options.geometricRefitMatrix ?? null;
    this.keyboardWidthMode = options.keyboardWidthMode ?? "pct60";
    if (this.cameraFrameRate != null) {
      console.info(
        `[swipe-lab-v2] camera track frameRate=${this.cameraFrameRate} · cropReadback=${this.cropReadback} · keyboardWidth=${this.keyboardWidthMode}`,
      );
    } else {
      console.info(
        `[swipe-lab-v2] camera track frameRate=(unreported) · cropReadback=${this.cropReadback} · keyboardWidth=${this.keyboardWidthMode}`,
      );
    }
    const qb = options.qualityBaseline;
    this.qualityBaseline = {
      faceCentreNormX: qb?.faceCentreNormX ?? null,
      faceCentreNormY: qb?.faceCentreNormY ?? null,
      distanceMm: qb?.distanceMm ?? options.physical.viewingDistanceMm,
      yawDeg: qb?.yawDeg ?? null,
      pitchDeg: qb?.pitchDeg ?? null,
      eyeBrightness: qb?.eyeBrightness ?? null,
      eyeContrast: qb?.eyeContrast ?? null,
    };
    logSessionQualityThresholds();
    this.distance = new IrisDistanceTracker(
      options.physical.viewingDistanceMm,
    );
    if (this.irisPxCal != null && this.irisPxCal > 0) {
      this.distance.setCalibrationIrisPx(this.irisPxCal);
    }
    this.geo = computeGlanceLabGeometryPx(
      this.localPlane.width,
      this.localPlane.height,
      this.keyboardWidthMode,
    );
    this.regionGeo = glanceLabGeometryForSwipeRegions(
      this.geo,
    ) as SwipeLabGeometryPx;
    this.keysDeg = this.recomputeKeys();
    this.words = swipeLabV2WordList();

    const gate = options.skipFullscreenGate
      ? { ok: true, reason: null }
      : swipeLabFullscreenGate(options.plane, options.windowGeo ?? null);
    this.fullscreenOk = gate.ok;
    if (!gate.ok) {
      this.phase = "fullscreen_blocked";
      this.statusLine = gate.reason;
      return;
    }
    if (options.skipGlanceCheck) {
      this.glanceStats = computeGlanceCheckStats([]);
      // Synthetic pass for tests that inject stats later.
      this.glanceStats = {
        ...this.glanceStats,
        gatePass: true,
        alignSigmaDeg: 1.5,
        sigmaXDeg: 1.5,
        sigmaYDeg: 1.5,
      };
      this.phase = "lab";
      this.armWord();
    } else {
      this.phase = "glance_check";
      this.statusLine = "Glance check — look at each highlighted key";
    }
  }

  private recomputeKeys(): KeyCentreMap {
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

  private applyLiveDistance(d: number | null): void {
    if (d == null || !(d > 0)) return;
    // Skip key-map rebuild for sub-1% distance jitter (Task 05.6e rate).
    if (
      this.lastAppliedDistanceMm != null &&
      Math.abs(d - this.lastAppliedDistanceMm) / this.lastAppliedDistanceMm <
        0.01
    ) {
      return;
    }
    this.lastAppliedDistanceMm = d;
    if (this.ctx.eyeMm) {
      this.ctx = {
        ...this.ctx,
        eyeMm: { ...this.ctx.eyeMm, z: d },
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

  /** H key: cycle schedule → force on → force off → schedule. */
  toggleHeatMap(): void {
    if (this.heatMapOverride == null) this.heatMapOverride = true;
    else if (this.heatMapOverride === true) this.heatMapOverride = false;
    else this.heatMapOverride = null;
    this.markDirty();
  }

  continueAnyway(): void {
    if (this.phase !== "gate") return;
    this.recordGateAttempt("fail_continue");
    this.phase = "lab";
    this.armWord();
    this.markDirty();
  }

  requestRecalibrate(): void {
    if (this.phase === "gate") {
      this.recordGateAttempt("fail_recalibrate");
    }
    this.statusLine = "recalibrate";
    this.markDirty();
  }

  private currentQualityExport(): ReturnType<
    typeof buildSessionQualityExport
  > | null {
    const live = this.liveQualityWithDistance();
    if (!live) return null;
    return buildSessionQualityExport(this.qualityBaseline, live);
  }

  private liveQualityWithDistance(): SessionQualitySnapshot | null {
    if (!this.liveQuality) return null;
    return {
      ...this.liveQuality,
      distanceMm:
        this.distance.getSnapshot().lastDistanceMm ??
        this.liveQuality.distanceMm,
    };
  }

  private refreshQualityWarning(): void {
    const live = this.liveQualityWithDistance();
    if (!live) {
      this.qualityWarning = null;
      return;
    }
    const drift = computeSessionQualityDrift(this.qualityBaseline, live);
    this.qualityWarning = evaluateSessionQualityWarnings(drift);
  }

  private recordGateAttempt(
    outcome: GateAttemptRecord["outcome"],
  ): void {
    const stats = this.glanceStats ?? this.pendingGateFail;
    if (!stats) return;
    this.refreshQualityWarning();
    this.gateAttempts.push({
      atMs: Date.now(),
      stats: structuredClone(stats),
      statsGeometric: this.glanceStatsGeometric
        ? structuredClone(this.glanceStatsGeometric)
        : null,
      distanceLiveMm: this.distance.getSnapshot().lastDistanceMm,
      distanceBaselineMm: this.physical.viewingDistanceMm,
      outcome,
      quality: this.currentQualityExport(),
    });
    this.pendingGateFail = null;
  }

  setGlanceStatsForTest(stats: GlanceCheckStats): void {
    this.glanceStats = stats;
  }

  setDecodeImpl(
    impl: (
      trace: GazeTrace,
      options?: {
        alignSigmaDeg?: number;
        fixationBiasDeg?: [number, number];
        dispersionDeg?: number;
      },
    ) => Promise<{
      candidates: import("../decoder/types").DecoderV2Candidate[];
      latencyMs: number;
    }>,
  ): void {
    this.decodeImpl = impl;
  }

  markDecoderReadyForTest(): void {
    this.decoderReady = true;
  }

  async initDecoder(timeoutMs = 15_000): Promise<void> {
    if (!this.fullscreenOk) return;
    const timed = new Promise<never>((_, reject) => {
      window.setTimeout(
        () => reject(new Error("decoder init timed out")),
        timeoutMs,
      );
    });
    try {
      await Promise.race([
        this.decoder.init({ keys: this.keysDeg }),
        timed,
      ]);
      this.decoderReady = true;
      this.lastError = null;
    } catch (err) {
      this.decoderReady = false;
      this.lastError =
        err instanceof Error
          ? `decoder error: ${err.message}`
          : "decoder error";
    }
    this.markDirty();
  }

  pushGazePoint(point: SwipeLabV2GazeIn): void {
    if (this.disposed || !this.fullscreenOk) return;
    this.queue.push(point);
    void this.drainQueue();
  }

  private async drainQueue(): Promise<void> {
    if (this.draining) return;
    this.draining = true;
    try {
      while (this.queue.length && !this.disposed) {
        this.processPoint(this.queue.shift()!);
      }
    } finally {
      this.draining = false;
    }
  }

  private processPoint(point: SwipeLabV2GazeIn): void {
    this.sampleTimesMs.push(point.tMs);
    if (this.sampleTimesMs.length > 120) this.sampleTimesMs.shift();
    this.lastFacePresent = point.facePresent;
    if (point.cameraFps != null && Number.isFinite(point.cameraFps)) {
      this.lastCameraFps = point.cameraFps;
    }

    const frameW =
      point.frameWidthPx != null && point.frameWidthPx > 0
        ? point.frameWidthPx
        : this.cameraWidthPx;
    const irisPx = irisDiameterPx(point.features, frameW);
    if (irisPx != null) {
      const d = this.distance.pushIrisPx(irisPx);
      this.applyLiveDistance(d);
    }

    if (point.quality) {
      // Keep prior lighting when this frame skipped the eye-crop scan.
      this.liveQuality = {
        ...point.quality,
        eyeBrightness:
          point.quality.eyeBrightness ??
          this.liveQuality?.eyeBrightness ??
          null,
        eyeContrast:
          point.quality.eyeContrast ?? this.liveQuality?.eyeContrast ?? null,
        distanceMm:
          this.distance.getSnapshot().lastDistanceMm ??
          point.quality.distanceMm,
      };
      this.refreshQualityWarning();
    }

    const localPx = planeNormToPx(point.planeNorm, {
      left: 0,
      top: 0,
      width: this.localPlane.width,
      height: this.localPlane.height,
    });
    this.gazePx = { x: localPx.x, y: localPx.y };
    const deg = planeNormToDegrees(
      point.planeNorm,
      this.localPlane,
      this.ctx,
    );

    if (this.phase === "glance_check") {
      this.processGlanceCheck(point.tMs, deg.x_deg, deg.y_deg, point);
      this.markDirty();
      return;
    }

    if (this.phase === "gate" || this.phase === "complete") {
      this.markDirty();
      return;
    }

    if (this.phase === "feedback") {
      if (
        this.feedbackUntilMs != null &&
        point.tMs >= this.feedbackUntilMs
      ) {
        this.feedback = null;
        this.feedbackUntilMs = null;
        this.advanceWord();
      }
      this.markDirty();
      return;
    }

    if (this.phase !== "lab" || this.decodeInFlight) {
      this.markDirty();
      return;
    }

    const sample: SwipeLabRegionSample = {
      tMs: point.tMs,
      xPx: localPx.x,
      yPx: localPx.y,
      xDeg: deg.x_deg,
      yDeg: deg.y_deg,
      facePresent: point.facePresent,
    };
    this.buffer.push(sample);
    this.labSampleTimesMs.push(point.tMs);
    this.updateHeatmap(point.tMs, sample);

    for (const ev of this.regions.step(this.regionGeo, sample)) {
      if (ev.type === "swipe_start") {
        this.swipeEntryIndex = ev.entryIndex;
        this.heatmap.reset();
      } else if (ev.type === "swipe_end") {
        void this.finishSwipe(ev.lastInsideIndex);
      } else if (ev.type === "swipe_invalid") {
        void this.handleInvalid("too_long");
      }
    }
    this.markDirty();
  }

  private processGlanceCheck(
    tMs: number,
    xDeg: number,
    yDeg: number,
    point: SwipeLabV2GazeIn,
  ): void {
    const letters = SWIPE_LAB_V2_GLANCE_CHECK_LETTERS;
    if (this.glanceCheckIndex >= letters.length) {
      this.finishGlanceCheck();
      return;
    }
    if (this.glanceCheckOnsetMs == null) {
      this.glanceCheckOnsetMs = tMs;
      this.statusLine = this.rateStatus(
        `Glance check ${this.glanceCheckIndex + 1}/${letters.length}`,
      );
      return;
    }
    // Buffer samples for the typing window relative to onset.
    if (!this.glanceSampleBuf) this.glanceSampleBuf = [];
    this.glanceSampleBuf.push({ tMs, xDeg, yDeg });
    if (this.glanceSampleBuf.length > 200) this.glanceSampleBuf.shift();

    // Parallel geometric gaze sample (not used for typing / gate pass).
    const geoDeg = this.geometricDegrees(point);
    if (geoDeg) {
      if (!this.glanceGeoSampleBuf) this.glanceGeoSampleBuf = [];
      this.glanceGeoSampleBuf.push({
        tMs,
        xDeg: geoDeg.x_deg,
        yDeg: geoDeg.y_deg,
      });
      if (this.glanceGeoSampleBuf.length > 200) {
        this.glanceGeoSampleBuf.shift();
      }
    }

    if (tMs - this.glanceCheckOnsetMs < GLANCE_LAB_TIMING.typingHighlightMs) {
      return;
    }
    const letter = letters[this.glanceCheckIndex]!;
    const key = this.keysDeg[letter];
    const onsetMs = this.glanceCheckOnsetMs;
    const inWin = samplesInGlanceWindow({
      samples: this.glanceSampleBuf,
      onsetMs,
      windowStartMs: GLANCE_LAB_TIMING.typingWindowStartMs,
      windowEndMs: GLANCE_LAB_TIMING.typingWindowEndMs,
    });
    const glance = medianSmoothedGlance({
      samples: this.glanceSampleBuf,
      onsetMs,
      block: "typing",
    });
    if (glance && key) {
      this.glanceSamples.push({
        dxDeg: glance.xDeg - key.x_deg,
        dyDeg: glance.yDeg - key.y_deg,
        windowSampleCount: inWin.length,
      });
    }
    if (this.glanceGeoSampleBuf?.length && key) {
      const geoGlance = medianSmoothedGlance({
        samples: this.glanceGeoSampleBuf,
        onsetMs,
        block: "typing",
      });
      const geoInWin = samplesInGlanceWindow({
        samples: this.glanceGeoSampleBuf,
        onsetMs,
        windowStartMs: GLANCE_LAB_TIMING.typingWindowStartMs,
        windowEndMs: GLANCE_LAB_TIMING.typingWindowEndMs,
      });
      if (geoGlance) {
        this.glanceGeoSamples.push({
          dxDeg: geoGlance.xDeg - key.x_deg,
          dyDeg: geoGlance.yDeg - key.y_deg,
          windowSampleCount: geoInWin.length,
        });
      }
    }
    this.glanceCheckIndex += 1;
    this.glanceCheckOnsetMs = null;
    this.glanceSampleBuf = [];
    this.glanceGeoSampleBuf = [];
    if (this.glanceCheckIndex >= letters.length) {
      this.finishGlanceCheck();
    }
  }

  private glanceSampleBuf: Array<{ tMs: number; xDeg: number; yDeg: number }> =
    [];
  private glanceGeoSampleBuf: Array<{
    tMs: number;
    xDeg: number;
    yDeg: number;
  }> = [];

  private geometricDegrees(
    point: SwipeLabV2GazeIn,
  ): { x_deg: number; y_deg: number } | null {
    if (!point.features) return null;
    const distanceMm =
      this.distance.getSnapshot().lastDistanceMm ??
      this.physical.viewingDistanceMm;
    const raw = estimateGeometricPlaneNorm({
      features: point.features,
      distanceMm,
      physical: this.physical,
      plane: this.localPlane,
      ctx: this.ctx,
    });
    if (!raw) return null;
    const corrected = applyGeometricRefit(raw, this.geometricRefitMatrix);
    return planeNormToDegrees(corrected, this.localPlane, this.ctx);
  }

  private rateStatus(base: string): string {
    this.statusCore = base;
    const cam =
      this.lastCameraFps != null
        ? `cam ${this.lastCameraFps.toFixed(0)} fps`
        : "cam — fps";
    const gaze = `gaze ${this.samplesPerSecond()} Hz`;
    console.info(`[swipe-lab-v2] ${cam} · ${gaze}`);
    return `${base} · ${cam} · ${gaze}`;
  }

  private liveStatusLine(): string | null {
    if (this.statusCore == null && this.statusLine == null) return null;
    const base = this.statusCore ?? this.statusLine!;
    const cam =
      this.lastCameraFps != null
        ? `cam ${this.lastCameraFps.toFixed(0)} fps`
        : "cam — fps";
    const gaze = `gaze ${this.samplesPerSecond()} Hz`;
    return `${base} · ${cam} · ${gaze}`;
  }

  private finishGlanceCheck(): void {
    this.glanceStats = computeGlanceCheckStats(this.glanceSamples);
    this.glanceStatsGeometric = this.glanceGeoSamples.length
      ? computeGlanceCheckStats(this.glanceGeoSamples)
      : null;
    if (this.glanceStatsGeometric) {
      console.info(
        `[swipe-lab-v2] geometric gate median=${this.glanceStatsGeometric.medianErrDeg?.toFixed(2) ?? "—"}° σ=${this.glanceStatsGeometric.sigmaXDeg.toFixed(2)}/${this.glanceStatsGeometric.sigmaYDeg.toFixed(2)} bias=${this.glanceStatsGeometric.biasDxDeg.toFixed(2)}/${this.glanceStatsGeometric.biasDyDeg.toFixed(2)}`,
      );
    }
    if (!this.glanceStats.gatePass) {
      this.pendingGateFail = this.glanceStats;
      this.phase = "gate";
      this.statusLine = this.rateStatus(
        "Calibration not good enough — recalibrate",
      );
    } else {
      this.recordGateAttempt("pass");
      this.phase = "lab";
      this.armWord();
    }
  }

  private heatMapEnabledForCurrentWord(): boolean {
    const word = this.words[this.wordIndex];
    if (!word) return false;
    const scoredIndex = this.wordIndex - SWIPE_LAB_V2_PRACTICE_COUNT;
    return heatMapScheduledOn({
      practice: word.practice,
      scoredIndex: Math.max(0, scoredIndex),
      toggleOverride: this.heatMapOverride,
    });
  }

  private updateHeatmap(tMs: number, sample: SwipeLabRegionSample): void {
    const enabled = this.heatMapEnabledForCurrentWord();
    // Skip posterior work entirely when heat-map is off (Task 05.6e rate).
    if (!enabled) {
      if (this.heatMapGlows.length) this.heatMapGlows = [];
      return;
    }
    const noise = this.glanceStats ?? {
      sigmaXDeg: 1.5,
      sigmaYDeg: 1.5,
      biasDxDeg: 0,
      biasDyDeg: 0,
      alignSigmaDeg: 1.5,
      n: 0,
      medianErrDeg: null,
      gatePass: true,
      samplesPerLetter: [],
    };
    const region = this.regions.getSnapshot();
    if (region.phase !== "swiping" && region.phase !== "ending") {
      this.heatMapGlows = this.heatmap.step(tMs, null);
      return;
    }
    // Live fixation estimate: short trailing window dispersion.
    const trail = this.buffer.slice(-12);
    if (trail.length < 3) {
      this.heatMapGlows = this.heatmap.step(tMs, null);
      return;
    }
    const xs = trail.map((s) => s.xDeg);
    const ys = trail.map((s) => s.yDeg);
    const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
    const my = ys.reduce((a, b) => a + b, 0) / ys.length;
    const disp = Math.max(
      Math.max(...xs) - Math.min(...xs),
      Math.max(...ys) - Math.min(...ys),
    );
    const dur = trail[trail.length - 1]!.tMs - trail[0]!.tMs;
    const inFix =
      disp <= this.fixationDispersionDeg() &&
      dur >= GLANCE_LAB_TIMING.medianWindow * 16;
    const targets = heatmapTargetOpacities({
      fixation: inFix
        ? { xDeg: mx, yDeg: my, durationMs: Math.max(dur, 100) }
        : null,
      keys: this.keysDeg,
      noise: {
        sigmaXDeg: noise.sigmaXDeg,
        sigmaYDeg: noise.sigmaYDeg,
        biasDxDeg: noise.biasDxDeg + this.selfcal.biasDxDeg,
        biasDyDeg: noise.biasDyDeg + this.selfcal.biasDyDeg,
      },
      enabled: true,
    });
    this.heatMapGlows = this.heatmap.step(
      tMs,
      targets.length ? targets : null,
    );
    void sample;
  }

  private async finishSwipe(lastInsideIndex: number): Promise<void> {
    const word = this.words[this.wordIndex];
    if (!word || !this.glanceStats) return;
    const start = Math.max(0, this.swipeEntryIndex);
    const end = Math.min(this.buffer.length - 1, lastInsideIndex);
    const slice = this.buffer.slice(start, end + 1);
    const trace: GazeTrace = {
      t_ms: slice.map((s) => s.tMs),
      x_deg: slice.map((s) => s.xDeg),
      y_deg: slice.map((s) => s.yDeg),
    };
    const intervalMs = medianSampleIntervalMs(
      slice.map((s) => s.tMs),
    );
    const dispersionDeg = this.fixationDispersionDeg();
    const fixations = detectFixationsFromTrace(trace, {
      minDurationMs: V2_30_PARAMS.min_duration_ms,
      dispersionDeg,
      smoothSamples: V2_30_PARAMS.smooth_samples,
    });
    if (fixations.length < INTERACTION.swipeLabMinFixations) {
      await this.handleInvalid("too_few_fixations", intervalMs);
      return;
    }

    this.decodeInFlight = true;
    this.markDirty();
    try {
      const dual = await decodeSwipeLabV2Dual({
        trace,
        target: word.word,
        keys: this.keysDeg,
        glance: this.glanceStats,
        selfcal: this.selfcal,
        decode: this.decodeImpl,
        dispersionDeg,
      });
      this.selfcal = dual.selfcal;
      const durationMs =
        slice.length > 1
          ? slice[slice.length - 1]!.tMs - slice[0]!.tMs
          : 0;
      const heatMapOn = this.heatMapEnabledForCurrentWord();
      this.wordRows.push({
        target: word.word,
        length: word.word.length,
        frequencyRank: word.frequencyRank,
        practice: word.practice,
        valid: true,
        durationMs,
        fixationCount: fixations.length,
        heatMapOn,
        measured: dual.measured,
        default: dual.default,
        medianSampleIntervalMs: intervalMs,
        invalidReason: null,
      });
      this.traces.push({
        target: word.word,
        points: slice.map((s) => ({
          tMs: s.tMs,
          xDeg: s.xDeg,
          yDeg: s.yDeg,
        })),
      });
      this.feedback = {
        top1: dual.measured.top1 ?? "?",
        correct: dual.measured.targetRank === 1,
      };
      this.phase = "feedback";
      this.feedbackUntilMs =
        slice[slice.length - 1]!.tMs + INTERACTION.swipeLabFeedbackMs;
      this.regions.reset();
      this.buffer = [];
      this.heatmap.reset();
    } catch (err) {
      this.lastError =
        err instanceof Error ? err.message : "decode failed";
    } finally {
      this.decodeInFlight = false;
      this.markDirty();
    }
  }

  private async handleInvalid(
    reason: SwipeLabV2InvalidReason,
    intervalMs?: number | null,
  ): Promise<void> {
    const sampleInterval =
      intervalMs ??
      medianSampleIntervalMs(this.buffer.map((s) => s.tMs));
    this.regions.reset();
    this.buffer = [];
    this.heatmap.reset();
    if (!this.retryingInvalid) {
      this.retryingInvalid = true;
      this.statusLine =
        reason === "too_long"
          ? "Too long — try again"
          : "Too few fixations — try again";
      this.markDirty();
      return;
    }
    const word = this.words[this.wordIndex];
    if (word) {
      this.wordRows.push({
        target: word.word,
        length: word.word.length,
        frequencyRank: word.frequencyRank,
        practice: word.practice,
        valid: false,
        durationMs: null,
        fixationCount: null,
        heatMapOn: this.heatMapEnabledForCurrentWord(),
        measured: null,
        default: null,
        medianSampleIntervalMs: sampleInterval,
        invalidReason: reason,
      });
    }
    this.advanceWord();
  }

  private advanceWord(): void {
    this.wordIndex += 1;
    this.retryingInvalid = false;
    if (this.wordIndex >= this.words.length) {
      this.phase = "complete";
      this.statusLine = "Swipe lab v2 complete — export when ready.";
    } else {
      this.phase = "lab";
      this.armWord();
    }
    this.markDirty();
  }

  private armWord(): void {
    this.regions.reset();
    this.buffer = [];
    this.heatmap.reset();
    this.retryingInvalid = false;
    const word = this.words[this.wordIndex];
    const base = word
      ? word.practice
        ? `Practice ${this.wordIndex + 1}/${SWIPE_LAB_V2_PRACTICE_COUNT}`
        : `Word ${this.wordIndex - SWIPE_LAB_V2_PRACTICE_COUNT + 1}/${SWIPE_LAB_V2_SCORED_COUNT}`
      : null;
    this.statusLine = base != null ? this.rateStatus(base) : null;
  }

  getUiState(): SwipeLabV2UiState {
    const word = this.words[this.wordIndex] ?? null;
    const letters = SWIPE_LAB_V2_GLANCE_CHECK_LETTERS;
    const highlightKey =
      this.phase === "glance_check" &&
      this.glanceCheckIndex < letters.length
        ? letters[this.glanceCheckIndex]!
        : null;
    const live = this.liveQualityWithDistance();
    const drift = live
      ? computeSessionQualityDrift(this.qualityBaseline, live)
      : null;
    const qualityMsg = this.qualityWarning?.message ?? null;
    return {
      phase: this.phase,
      promptWord:
        this.phase === "lab" || this.phase === "feedback"
          ? (word?.word ?? null)
          : null,
      wordIndex: this.wordIndex,
      wordTotal: this.words.length,
      practice: word?.practice ?? false,
      feedback: this.feedback,
      statusLine: this.liveStatusLine(),
      highlightKey,
      gateMessage:
        this.phase === "gate"
          ? "Calibration not good enough — recalibrate"
          : null,
      gateDetails:
        this.phase === "gate" && this.glanceStats
          ? {
              medianErrDeg: this.glanceStats.medianErrDeg,
              sigmaXDeg: this.glanceStats.sigmaXDeg,
              sigmaYDeg: this.glanceStats.sigmaYDeg,
              biasDxDeg: this.glanceStats.biasDxDeg,
              biasDyDeg: this.glanceStats.biasDyDeg,
              distanceLiveMm: this.distance.getSnapshot().lastDistanceMm,
              distanceBaselineMm: this.physical.viewingDistanceMm,
              samplesPerLetter: this.glanceStats.samplesPerLetter,
              qualityWarning: qualityMsg,
              geometricMedianErrDeg:
                this.glanceStatsGeometric?.medianErrDeg ?? null,
              geometricSigmaXDeg:
                this.glanceStatsGeometric?.sigmaXDeg ?? null,
              geometricSigmaYDeg:
                this.glanceStatsGeometric?.sigmaYDeg ?? null,
              geometricBiasDxDeg:
                this.glanceStatsGeometric?.biasDxDeg ?? null,
              geometricBiasDyDeg:
                this.glanceStatsGeometric?.biasDyDeg ?? null,
            }
          : null,
      heatMapOn: this.heatMapEnabledForCurrentWord(),
      heatMapGlows: this.heatMapGlows,
      gazePx: this.gazePx,
      showGazeDot: this.showGazeDot,
      geometry: this.geo,
      qualityWarning: this.qualityWarning,
      diagnostics: {
        decoderReady: this.decoderReady,
        decodeInFlight: this.decodeInFlight,
        samplesPerSecond: this.samplesPerSecond(),
        cameraFps: this.lastCameraFps,
        facePresent: this.lastFacePresent,
        distanceMm: this.distance.getSnapshot().lastDistanceMm,
        cameraWidthPx: this.cameraWidthPx,
        cameraHeightPx: this.cameraHeightPx,
        glanceCheck: this.glanceStats,
        glanceCheckGeometric: this.glanceStatsGeometric,
        regionPhase: this.regions.getSnapshot().phase,
        lastError: this.lastError,
        qualityWarning: qualityMsg,
        eyeBrightness: live?.eyeBrightness ?? null,
        eyeContrast: live?.eyeContrast ?? null,
        faceDriftFrac: drift?.faceCentreMoveFrac ?? null,
        yawDriftDeg: drift?.yawChangeDeg ?? null,
        pitchDriftDeg: drift?.pitchChangeDeg ?? null,
      },
    };
  }

  buildBundle(): SwipeLabV2Bundle {
    return {
      schemaVersion: 1,
      task: "05.6",
      createdAtMs: Date.now(),
      appGitSha: this.appGitSha,
      camera: {
        widthPx: this.cameraWidthPx,
        heightPx: this.cameraHeightPx,
        frameRate: this.cameraFrameRate,
      },
      cropReadback: this.cropReadback,
      keyboardWidthMode: this.keyboardWidthMode,
      keyPitchDeg: glanceLabKeyPitchDeg(this.keysDeg),
      glanceCheck:
        this.glanceStats ??
        computeGlanceCheckStats([]),
      glanceCheckGeometric: this.glanceStatsGeometric
        ? structuredClone(this.glanceStatsGeometric)
        : null,
      gateAttempts: structuredClone(this.gateAttempts),
      practiceWordCount: SWIPE_LAB_V2_PRACTICE_COUNT,
      scoredWordCount: SWIPE_LAB_V2_SCORED_COUNT,
      medianSampleIntervalMs: medianSampleIntervalMs(this.labSampleTimesMs),
      words: structuredClone(this.wordRows),
      totals: computeSwipeLabV2Totals(this.wordRows),
      traces: structuredClone(this.traces),
    };
  }

  dispose(): void {
    this.disposed = true;
    this.decoder.dispose();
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

export { swipeLabFullscreenGate as swipeLabV2FullscreenGate };

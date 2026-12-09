/**
 * Continuous capture (Task 06.0b): rVFC critical path = detect + crop bitmaps.
 * Encode + OPFS run on a bounded async queue (not awaited by the frame loop).
 */

import { FaceLandmarkerService } from "../tracking/faceLandmarkerService";
import { CameraService } from "../tracking/cameraService";
import { CropEncodeClient } from "./encodeClient";
import { computeLiveCropBoxes } from "./cropBoxes";
import { FramePipeline, MAX_PIPELINE_QUEUE } from "./framePipeline";
import {
  StageTimingTracker,
  type StageTimingReport,
} from "./stageTimings";
import { emptyFrameTag, type FrameTag } from "./processFrame";
import { syntheticFaceFeatures } from "./syntheticFace";
import {
  BASELINE_WINDOW_MS,
  classifyLighting,
  DISTANCE_DRIFT_PAUSE_FRAC,
  DISTANCE_MAX_MM,
  DISTANCE_MIN_MM,
  evaluateFaceInFrame,
  evaluatePauseResume,
  FACE_LOST_PAUSE_MS,
  medianDistanceMm,
  pushTimedDistance,
  type FaceBoxNorm,
  type TimedDistanceSample,
} from "./facePausePolicy";
import { readTestFlags } from "../lib/testFlags";
import {
  SessionStore,
  type FrameJsonlRow,
  type SessionEvent,
  type SessionJson,
} from "../storage/sessionStore";
import {
  IrisDistanceTracker,
  irisDiameterPx,
  median,
} from "../keyboard/glanceLabDistance";
import type { FaceFeaturesV1 } from "../tracking/types";

const DETECT_W = 640;
const DETECT_H = 360;
const TARGET_HZ = 27;

export type SyntheticState = {
  facePresent: boolean;
  cx: number;
  cy: number;
  distanceMm: number;
  lighting: "ok" | "warn" | "bad";
};

export type MeterSnapshot = {
  faceOk: boolean;
  faceCentreNormX: number | null;
  faceCentreNormY: number | null;
  faceSizeNorm: number | null;
  faceSizePx: number | null;
  faceBoxNorm: FaceBoxNorm | null;
  distanceMm: number | null;
  distanceBaselineMm: number | null;
  distanceOk: boolean;
  distanceFrac: number;
  lighting: "bad" | "warn" | "ok";
  eyeBrightness: number | null;
  eyeContrast: number | null;
  allGreen: boolean;
  liveHz: number | null;
  belowTargetHz: boolean;
  paused: boolean;
  pauseReason: string | null;
  pausedElapsedMs: number;
  pauseResumeProgress: number;
  canRebaseline: boolean;
  stageTimings: StageTimingReport | null;
  queueDepth: number;
  maxQueueDepth: number;
  backpressureEvents: number;
  mediapipeDelegate: string | null;
};

export type CaptureListeners = {
  onMeters?: (m: MeterSnapshot) => void;
  onPause?: (reason: string) => void;
  onResume?: () => void;
};

export type CriticalFrameResult = {
  facePresent: boolean;
  faceOk: boolean;
  faceCentreNormX: number | null;
  faceCentreNormY: number | null;
  faceSizeNorm: number | null;
  faceSizePx: number | null;
  faceBoxNorm: FaceBoxNorm | null;
  irisDiameterPx: number | null;
  distanceMm: number | null;
  eyeBrightness: number | null;
  eyeContrast: number | null;
};

export class CaptureController {
  private camera = new CameraService();
  private landmarker = new FaceLandmarkerService();
  private encoder = new CropEncodeClient();
  private store: SessionStore;
  private pipeline: FramePipeline | null = null;
  private timings = new StageTimingTracker();
  private video: HTMLVideoElement | null = null;
  private detectCanvas: HTMLCanvasElement | null = null;
  private detectCtx: CanvasRenderingContext2D | null = null;
  private running = false;
  private criticalBusy = false;
  private nextFrameIndex = 0;
  private tag: FrameTag = emptyFrameTag("position");
  private distance = new IrisDistanceTracker(550);
  private distanceBaselineMm: number | null = null;
  private greenDistanceSamples: TimedDistanceSample[] = [];
  private recentDistanceSamples: TimedDistanceSample[] = [];
  private faceLostSince: number | null = null;
  private paused = false;
  private pauseReason: string | null = null;
  private pausedAtMs: number | null = null;
  private resumeHoldSinceMs: number | null = null;
  private pausedElapsedMs = 0;
  private pauseResumeProgress = 0;
  private canRebaseline = false;
  private listeners: CaptureListeners = {};
  private completedTimes: number[] = [];
  private lastCompletedAt: number | null = null;
  private intervalMs: number[] = [];
  private lastIntervalMs: number | null = null;
  private meters: MeterSnapshot = emptyMeters();
  private cameraSettings: Record<string, unknown> = {};
  private cameraCaps: Record<string, unknown> = {};
  private controlsSamples: SessionJson["cameraControlsSamples"] = [];
  private controlsTimer: number | null = null;
  private startedAtIso: string | null = null;
  private mediapipeDelegate: string | null = null;
  private latestBrightness: number | null = null;
  private latestContrast: number | null = null;
  private queueDepth = 0;
  private maxQueueDepth = 0;
  private backpressureEvents = 0;
  /** Acceptance builds: skip MediaPipe, emit synthetic face + meters. */
  private synthetic = false;
  private syntheticState: SyntheticState = {
    facePresent: true,
    cx: 0.5,
    cy: 0.42,
    distanceMm: 550,
    lighting: "ok",
  };
  private forcePause = false;

  constructor(store: SessionStore) {
    this.store = store;
  }

  /** Test harness: force face-loss pause / clear. */
  setForcePause(on: boolean, reason = "face_lost"): void {
    this.forcePause = on;
    if (on) this.enterPause(reason as SessionEvent["type"], { forced: true });
    else if (this.paused) this.forceResume();
  }

  /** Test harness (acceptance only): drive synthetic face/distance/lighting. */
  setSyntheticState(patch: Partial<SyntheticState>): void {
    this.syntheticState = { ...this.syntheticState, ...patch };
  }

  getDistanceBaselineMm(): number | null {
    return this.distanceBaselineMm;
  }

  isSynthetic(): boolean {
    return this.synthetic;
  }

  getStore(): SessionStore {
    return this.store;
  }

  getMeters(): MeterSnapshot {
    return this.meters;
  }

  getTimings(): StageTimingReport {
    return this.timings.report();
  }

  getVideo(): HTMLVideoElement | null {
    return this.video;
  }

  getMediapipeDelegate(): string | null {
    return this.mediapipeDelegate;
  }

  setListeners(l: CaptureListeners): void {
    this.listeners = l;
  }

  setTag(partial: Partial<FrameTag>): void {
    this.tag = { ...this.tag, ...partial };
  }

  getTag(): FrameTag {
    return this.tag;
  }

  pulseEvent(kind: "space" | "r"): void {
    if (kind === "space") this.tag = { ...this.tag, spaceEvent: true };
    else this.tag = { ...this.tag, rEvent: true };
  }

  async start(videoEl: HTMLVideoElement): Promise<void> {
    this.video = videoEl;
    this.startedAtIso = new Date().toISOString();
    try {
      await this.store.init();
      const packHandles = this.store.getPackFileHandles();
      if (packHandles) {
        await this.encoder.initOpfs(packHandles);
        this.store.markWorkerOwnsPack();
      }
      const flags = readTestFlags();
      this.synthetic = flags.acceptance;
      if (this.synthetic) {
        this.mediapipeDelegate = "SYNTHETIC";
      } else {
        try {
          await this.landmarker.init({ delegate: "GPU" });
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          throw Object.assign(
            new Error(
              /model failed/i.test(msg)
                ? msg
                : `Model failed to load: ${msg}`,
            ),
            { name: "model_error", cause: err },
          );
        }
        this.mediapipeDelegate = this.landmarker.getDelegateUsed();
      }

      await this.camera.start(videoEl, {
        width: 1920,
        height: 1080,
        frameRate: { ideal: 30, min: 24 },
      });
      try {
        await videoEl.play();
      } catch (err) {
        throw Object.assign(
          new Error(
            `Camera failed to play: ${
              err instanceof Error ? err.message : String(err)
            }`,
          ),
          { name: "device_error", cause: err },
        );
      }

      const stream = videoEl.srcObject as MediaStream | null;
      const track = stream?.getVideoTracks?.()[0];
      if (track) {
        this.cameraSettings = { ...track.getSettings() } as Record<
          string,
          unknown
        >;
        try {
          this.cameraCaps = {
            ...(track.getCapabilities?.() ?? {}),
          } as Record<string, unknown>;
        } catch {
          this.cameraCaps = {};
        }
      }

      this.detectCanvas = document.createElement("canvas");
      this.detectCanvas.width = DETECT_W;
      this.detectCanvas.height = DETECT_H;
      this.detectCtx = this.detectCanvas.getContext("2d", {
        willReadFrequently: true,
      });

      this.pipeline = new FramePipeline({
        store: this.store,
        encoder: this.encoder,
        timings: this.timings,
        onBackpressure: (depth) => {
          this.store.pushEvent({
            tPerfMs: performance.now(),
            type: "backpressure",
            detail: { queueDepth: depth, max: MAX_PIPELINE_QUEUE },
          });
          console.warn("[capture] backpressure", depth);
        },
        onLighting: (b, c) => {
          this.latestBrightness = b;
          this.latestContrast = c;
        },
        onStats: (s) => {
          this.queueDepth = s.queueDepth;
          this.maxQueueDepth = s.maxQueueDepth;
          this.backpressureEvents = Math.max(
            this.backpressureEvents,
            s.backpressureEvents,
          );
        },
      });

      this.running = true;
      this.scheduleRvfc();
      this.controlsTimer = window.setInterval(() => this.sampleControls(), 1000);
    } catch (err) {
      this.running = false;
      try {
        await this.camera.stop();
      } catch {
        /* ignore teardown */
      }
      throw err;
    }
  }

  private scheduleRvfc(): void {
    const video = this.video;
    if (!video || !this.running) return;
    const rvfc = (
      video as HTMLVideoElement & {
        requestVideoFrameCallback?: (
          cb: (now: number, meta: VideoFrameCallbackMetadata) => void,
        ) => number;
      }
    ).requestVideoFrameCallback;
    if (typeof rvfc === "function") {
      rvfc.call(video, (now, meta) => {
        void this.onVideoFrame(now, meta);
      });
    } else {
      requestAnimationFrame((now) => {
        void this.onVideoFrame(now, {
          mediaTime: video.currentTime,
          expectedDisplayTime: now,
        } as VideoFrameCallbackMetadata);
      });
    }
  }

  private async onVideoFrame(
    _now: number,
    meta: VideoFrameCallbackMetadata,
  ): Promise<void> {
    if (!this.running) return;
    this.scheduleRvfc();
    if (this.criticalBusy) return;
    const video = this.video;
    const pipeline = this.pipeline;
    if (!video || !pipeline || video.readyState < 2) return;
    const w = video.videoWidth;
    const h = video.videoHeight;
    if (!(w > 0 && h > 0)) return;
    if (!this.detectCanvas || !this.detectCtx) return;

    const queueFull = pipeline.getStats().queueDepth >= MAX_PIPELINE_QUEUE;

    this.criticalBusy = true;
    const tPerfMs = performance.now();
    try {
      const tDraw0 = performance.now();
      this.detectCtx.drawImage(video, 0, 0, DETECT_W, DETECT_H);
      const drawMs = performance.now() - tDraw0;

      const tDet0 = performance.now();
      let features: FaceFeaturesV1 | null;
      let landmarks: Array<{ x: number; y: number; z?: number }>;
      let irisPx: number | null;
      let matrix: number[] | null;
      let pose: { yaw: number; pitch: number; roll: number } | null;
      if (this.synthetic) {
        const present = this.syntheticState.facePresent && !this.forcePause;
        if (present) {
          features = syntheticFaceFeatures(
            tPerfMs,
            this.syntheticState.cx,
            this.syntheticState.cy,
          );
          landmarks = features.face_landmarks;
          irisPx = 28;
          matrix = null;
          pose = features.head_pose;
        } else {
          features = null;
          landmarks = [];
          irisPx = null;
          matrix = null;
          pose = null;
        }
      } else {
        const detected = this.landmarker.detect(this.detectCanvas, tPerfMs);
        features = detected.features;
        landmarks = features?.face_landmarks ?? [];
        irisPx = irisDiameterPx(features, w);
        matrix = facialMatrix4x4(detected.result);
        pose = features?.head_pose ?? null;
      }
      const detectMs = performance.now() - tDet0;

      const faceEval = evaluateFaceInFrame(landmarks, w, h);
      const facePresent = faceEval.facePresent;
      const centre = faceEval.centre;
      const size = faceEval.sizeRatio;

      // While paused, keep running detection + distance + meters + resume check,
      // but do not record paused frames to the session store.
      if (!this.paused) {
        let eyeRegion: ImageBitmap | null = null;
        let face: ImageBitmap | null = null;
        let offsetX = 0;
        let offsetY = 0;
        let transforms: FrameJsonlRow["transforms"] = emptyTransforms(w, h);
        let cropMs = 0;

        const tCrop0 = performance.now();
        if (facePresent && !queueFull) {
          const boxes = computeLiveCropBoxes(landmarks, w, h);
          if (boxes) {
            transforms = boxes.transforms as FrameJsonlRow["transforms"];
            offsetX = boxes.eyeRegion.sx;
            offsetY = boxes.eyeRegion.sy;
            const [er, fc] = await Promise.all([
              createImageBitmap(
                video,
                boxes.eyeRegion.sx,
                boxes.eyeRegion.sy,
                boxes.eyeRegion.sw,
                boxes.eyeRegion.sh,
              ),
              createImageBitmap(
                video,
                boxes.face.sx,
                boxes.face.sy,
                boxes.face.sw,
                boxes.face.sh,
                { resizeWidth: 224, resizeHeight: 224 },
              ),
            ]);
            eyeRegion = er;
            face = fc;
          }
        }
        cropMs = performance.now() - tCrop0;

        const frameIndex = this.nextFrameIndex;
        this.nextFrameIndex += 1;
        const pad = String(frameIndex).padStart(6, "0");

        const dropped =
          this.lastIntervalMs != null &&
          median(this.intervalMs) != null &&
          this.lastIntervalMs > 1.5 * (median(this.intervalMs) as number);

        const row: FrameJsonlRow = {
          frameIndex,
          tPerfMs,
          mediaTime: meta.mediaTime ?? null,
          captureTime:
            "captureTime" in meta
              ? ((meta as { captureTime?: number }).captureTime ?? null)
              : null,
          expectedDisplayTime: meta.expectedDisplayTime ?? null,
          dropped: Boolean(dropped),
          cropsMissing: queueFull || !facePresent || eyeRegion == null,
          landmarkIndex: frameIndex,
          eyeLeftPath: `pack:eye_left:${pad}`,
          eyeRightPath: `pack:eye_right:${pad}`,
          facePath: `pack:face:${pad}`,
          transforms,
          facialMatrix4x4: matrix,
          yawDeg: pose?.yaw ?? null,
          pitchDeg: pose?.pitch ?? null,
          rollDeg: pose?.roll ?? null,
          faceCentreNormX: centre?.x ?? null,
          faceCentreNormY: centre?.y ?? null,
          faceSizeNorm: size,
          irisDiameterPx: irisPx,
          distanceMm: this.synthetic
            ? this.syntheticState.distanceMm
            : this.distance.getSnapshot().lastDistanceMm,
          eyeBrightness: this.latestBrightness,
          eyeContrast: this.latestContrast,
          phase: this.tag.phase,
          wordId: this.tag.wordId,
          highlightKey: this.tag.highlightKey,
          highlightPaintPerfMs: this.tag.highlightPaintPerfMs,
          spaceEvent: this.tag.spaceEvent,
          rEvent: this.tag.rEvent,
          practice: this.tag.practice,
          dotIndex: this.tag.dotIndex,
          dotTargetNormX: this.tag.dotTargetNormX,
          dotTargetNormY: this.tag.dotTargetNormY,
          dotTargetPxX: this.tag.dotTargetPxX,
          dotTargetPxY: this.tag.dotTargetPxY,
          dotTargetMmX: this.tag.dotTargetMmX,
          dotTargetMmY: this.tag.dotTargetMmY,
          dotPhase: this.tag.dotPhase,
          dotPaintPerfMs: this.tag.dotPaintPerfMs,
        };

        if (this.tag.spaceEvent || this.tag.rEvent) {
          this.tag = { ...this.tag, spaceEvent: false, rEvent: false };
        }

        pipeline.enqueue({
          frameIndex,
          row,
          landmarks: landmarks.length ? landmarks : blankLandmarks(),
          eyeRegion,
          face,
          offsetX,
          offsetY,
          sourceW: w,
          sourceH: h,
          cropsMissing: row.cropsMissing,
          drawMs,
          detectMs,
          cropMs,
        });
      }

      const out: CriticalFrameResult = {
        facePresent,
        faceOk: faceEval.faceOk,
        faceCentreNormX: centre?.x ?? null,
        faceCentreNormY: centre?.y ?? null,
        faceSizeNorm: size,
        faceSizePx: faceEval.sizePx,
        faceBoxNorm: faceEval.boxNorm,
        irisDiameterPx: irisPx,
        distanceMm: this.synthetic
          ? this.syntheticState.distanceMm
          : this.distance.getSnapshot().lastDistanceMm,
        eyeBrightness: this.latestBrightness,
        eyeContrast: this.latestContrast,
      };
      if (!this.synthetic) {
        this.updateDistance(out, features);
      }
      this.noteCompleted(tPerfMs);
      this.checkAutoPause(out, tPerfMs);
      this.updateMeters(out, tPerfMs);
    } catch (err) {
      console.warn("[capture]", err);
    } finally {
      this.criticalBusy = false;
    }
  }

  private updateDistance(
    out: CriticalFrameResult,
    features: FaceFeaturesV1 | null,
  ): void {
    const irisPx =
      out.irisDiameterPx ??
      (features
        ? irisDiameterPx(features, this.video?.videoWidth ?? 0)
        : null);
    if (irisPx != null) this.distance.pushIrisPx(irisPx);
    if (!this.distance.calibrated && irisPx != null) {
      if (this.distance.getSnapshot().samples.length >= 15) {
        const med = this.distance.medianIrisPx();
        if (med != null) {
          this.distance.setCalibrationIrisPx(med);
          this.distance.pushIrisPx(irisPx);
        }
      }
    }
  }

  /**
   * Lock baseline from the median distance over the last 2 s while all meters
   * were green (not a single-frame sample).
   */
  lockDistanceBaseline(): void {
    const med = medianDistanceMm(this.greenDistanceSamples);
    const fallback = this.synthetic
      ? this.syntheticState.distanceMm
      : (this.distance.getSnapshot().lastDistanceMm ?? 550);
    this.distanceBaselineMm = med ?? fallback;
  }

  /**
   * "Continue from here" after ≥5 s paused: re-base distance baseline to the
   * current median, log a `rebaseline` event, and resume (block redoes word).
   */
  rebaselineAndResume(): void {
    const newBaselineMm =
      medianDistanceMm(this.recentDistanceSamples) ??
      (this.synthetic
        ? this.syntheticState.distanceMm
        : this.distance.getSnapshot().lastDistanceMm) ??
      this.distanceBaselineMm ??
      550;
    const oldBaselineMm = this.distanceBaselineMm;
    this.distanceBaselineMm = newBaselineMm;
    this.store.pushEvent({
      tPerfMs: performance.now(),
      type: "rebaseline",
      detail: { oldBaselineMm, newBaselineMm },
    });
    this.completeResume("rebaseline");
  }

  private resolveLiveDistance(out: CriticalFrameResult): number | null {
    if (this.synthetic) return this.syntheticState.distanceMm;
    return this.distance.getSnapshot().lastDistanceMm ?? out.distanceMm;
  }

  private updateMeters(out: CriticalFrameResult, tPerfMs: number): void {
    const liveHz = this.liveHz(tPerfMs);
    const pipe = this.pipeline?.getStats();

    const cx = out.faceCentreNormX;
    const cy = out.faceCentreNormY;
    const size = out.faceSizeNorm;
    const faceOk = out.faceOk;

    const dist = this.resolveLiveDistance(out);
    const distanceOk =
      dist != null && dist >= DISTANCE_MIN_MM && dist <= DISTANCE_MAX_MM;
    const distanceFrac =
      dist != null ? Math.min(1, Math.max(0, (dist - 350) / 400)) : 0.5;

    let bright = this.latestBrightness ?? out.eyeBrightness;
    let contrast = this.latestContrast ?? out.eyeContrast;
    if (this.synthetic) {
      if (this.syntheticState.lighting === "ok") {
        bright = 140;
        contrast = 40;
      } else if (this.syntheticState.lighting === "warn") {
        bright = 36;
        contrast = 20;
      } else {
        bright = 15;
        contrast = 5;
      }
    }
    const lighting = classifyLighting(bright, contrast);
    const allGreen = faceOk && distanceOk && lighting === "ok";

    // Maintain 2 s rolling distance windows:
    // - greenDistanceSamples: only while allGreen (for baseline lock at Continue)
    // - recentDistanceSamples: whenever face is present (for rebaseline)
    if (allGreen && dist != null) {
      pushTimedDistance(
        this.greenDistanceSamples,
        tPerfMs,
        dist,
        BASELINE_WINDOW_MS,
      );
    } else {
      this.greenDistanceSamples = [];
    }
    if (out.facePresent && dist != null) {
      pushTimedDistance(
        this.recentDistanceSamples,
        tPerfMs,
        dist,
        BASELINE_WINDOW_MS,
      );
    }

    this.meters = {
      faceOk,
      faceCentreNormX: cx,
      faceCentreNormY: cy,
      faceSizeNorm: size,
      faceSizePx: out.faceSizePx,
      faceBoxNorm: out.faceBoxNorm,
      distanceMm: dist,
      distanceBaselineMm: this.distanceBaselineMm,
      distanceOk,
      distanceFrac,
      lighting,
      eyeBrightness: bright,
      eyeContrast: contrast,
      allGreen,
      liveHz,
      belowTargetHz: liveHz != null ? liveHz < TARGET_HZ : false,
      paused: this.paused,
      pauseReason: this.pauseReason,
      pausedElapsedMs: this.pausedElapsedMs,
      pauseResumeProgress: this.pauseResumeProgress,
      canRebaseline: this.canRebaseline,
      stageTimings: this.timings.size > 0 ? this.timings.report() : null,
      queueDepth: pipe?.queueDepth ?? this.queueDepth,
      maxQueueDepth: pipe?.maxQueueDepth ?? this.maxQueueDepth,
      backpressureEvents:
        pipe?.backpressureEvents ?? this.backpressureEvents,
      mediapipeDelegate: this.mediapipeDelegate,
    };
    this.listeners.onMeters?.(this.meters);
  }

  private noteCompleted(tPerfMs: number): void {
    if (this.lastCompletedAt != null) {
      const dt = tPerfMs - this.lastCompletedAt;
      if (dt > 0 && dt < 500) {
        this.intervalMs.push(dt);
        if (this.intervalMs.length > 300) this.intervalMs.shift();
        this.lastIntervalMs = dt;
      }
    }
    this.lastCompletedAt = tPerfMs;
    this.completedTimes.push(tPerfMs);
    if (this.completedTimes.length > 120) this.completedTimes.shift();
  }

  private liveHz(now: number): number | null {
    const cutoff = now - 1000;
    let n = 0;
    for (let i = this.completedTimes.length - 1; i >= 0; i--) {
      if (this.completedTimes[i]! < cutoff) break;
      n += 1;
    }
    return n > 0 ? n : null;
  }

  private checkAutoPause(out: CriticalFrameResult, tPerfMs: number): void {
    const dist = this.resolveLiveDistance(out);

    if (this.paused) {
      const res = evaluatePauseResume({
        pauseReason: this.pauseReason,
        pausedAtMs: this.pausedAtMs,
        resumeHoldSinceMs: this.resumeHoldSinceMs,
        facePresent: out.facePresent,
        distanceMm: dist,
        distanceBaselineMm: this.distanceBaselineMm,
        tPerfMs,
      });
      this.resumeHoldSinceMs = res.resumeHoldSinceMs;
      this.pauseResumeProgress = res.progress;
      this.pausedElapsedMs = res.pausedElapsedMs;
      this.canRebaseline = res.canRebaseline;
      if (!this.forcePause && res.shouldResume) {
        this.completeResume("auto");
      }
      return;
    }

    if (this.tag.phase === "position" || this.tag.phase === "consent") return;

    if (!out.facePresent) {
      if (this.faceLostSince == null) this.faceLostSince = tPerfMs;
      if (tPerfMs - this.faceLostSince >= FACE_LOST_PAUSE_MS) {
        this.enterPause("face_lost", { lostMs: tPerfMs - this.faceLostSince });
      }
      return;
    }
    this.faceLostSince = null;

    if (
      this.distanceBaselineMm != null &&
      dist != null &&
      Math.abs(dist - this.distanceBaselineMm) / this.distanceBaselineMm >
        DISTANCE_DRIFT_PAUSE_FRAC
    ) {
      this.enterPause("distance_drift", {
        baselineMm: this.distanceBaselineMm,
        liveMm: dist,
      });
    }
  }

  private enterPause(
    type: SessionEvent["type"],
    detail?: Record<string, unknown>,
  ): void {
    if (this.paused) return;
    const now = performance.now();
    this.paused = true;
    this.pauseReason = type;
    this.pausedAtMs = now;
    this.resumeHoldSinceMs = null;
    this.pausedElapsedMs = 0;
    this.pauseResumeProgress = 0;
    this.canRebaseline = false;
    this.store.pushEvent({ tPerfMs: now, type, detail });
    this.store.pushEvent({
      tPerfMs: now,
      type: "pause",
      detail: { reason: type },
    });
    this.listeners.onPause?.(type);
  }

  private completeResume(via: "auto" | "rebaseline" | "force"): void {
    if (!this.paused) return;
    this.paused = false;
    this.pauseReason = null;
    this.pausedAtMs = null;
    this.resumeHoldSinceMs = null;
    this.pausedElapsedMs = 0;
    this.pauseResumeProgress = 0;
    this.canRebaseline = false;
    this.faceLostSince = null;
    this.store.pushEvent({
      tPerfMs: performance.now(),
      type: "resume",
      detail: { via },
    });
    this.listeners.onResume?.();
  }

  tryResumeFromMeters(): boolean {
    if (!this.paused || this.forcePause) return false;
    const res = evaluatePauseResume({
      pauseReason: this.pauseReason,
      pausedAtMs: this.pausedAtMs,
      resumeHoldSinceMs: this.resumeHoldSinceMs,
      facePresent: this.meters.faceCentreNormX != null,
      distanceMm: this.meters.distanceMm,
      distanceBaselineMm: this.distanceBaselineMm,
      tPerfMs: performance.now(),
    });
    if (!res.shouldResume) return false;
    this.completeResume("auto");
    return true;
  }

  forceResume(): void {
    this.completeResume("force");
  }

  private sampleControls(): void {
    const stream = this.video?.srcObject as MediaStream | null;
    const track = stream?.getVideoTracks?.()[0];
    if (!track) return;
    const settings = track.getSettings() as Record<string, unknown>;
    this.controlsSamples.push({
      tPerfMs: performance.now(),
      exposure: settings.exposureTime ?? settings.exposureCompensation ?? null,
      gain: settings.iso ?? null,
      whiteBalance: settings.whiteBalanceMode ?? null,
    });
  }

  buildSessionMeta(options: {
    pxPerMm: number;
    keyboard: unknown;
    wordsMeta: unknown;
    phrasesLicense: unknown;
  }): SessionJson {
    const rates = this.store.rateStats();
    const pipe = this.pipeline?.getStats();
    // Prefer critical-path intervals for Hz (matches live overlay).
    const critRates = criticalRateStats(this.intervalMs);
    return {
      schemaVersion: 1,
      task: "06.0",
      consentVersion: "06.0",
      participantCode: this.store.participantCode,
      sessionIndex: this.store.sessionIndex,
      appGitSha: import.meta.env.VITE_GIT_SHA ?? "unknown",
      userAgent: navigator.userAgent,
      startedAtIso: this.startedAtIso ?? new Date().toISOString(),
      endedAtIso: new Date().toISOString(),
      pxPerMm: options.pxPerMm,
      mmPerPx: 1 / options.pxPerMm,
      devicePixelRatio: window.devicePixelRatio || 1,
      window: { width: window.innerWidth, height: window.innerHeight },
      camera: {
        settings: this.cameraSettings,
        capabilities: this.cameraCaps,
      },
      cameraControlsSamples: this.controlsSamples,
      medianFrameIntervalMs:
        critRates.medianFrameIntervalMs ?? rates.medianFrameIntervalMs,
      medianFrameHz: critRates.medianFrameHz ?? rates.medianFrameHz,
      p10FrameHz: critRates.p10FrameHz ?? rates.p10FrameHz,
      belowTargetHz:
        (critRates.medianFrameHz ?? rates.medianFrameHz) != null
          ? ((critRates.medianFrameHz ?? rates.medianFrameHz) as number) <
            TARGET_HZ
          : false,
      targetHz: 27,
      frameCount: this.store.frameCount,
      peakJsHeapBytes: this.store.peakJsHeapBytes || null,
      distanceBaselineMm: this.distanceBaselineMm,
      events: [...this.store.getEvents()],
      keyboard: options.keyboard,
      wordsMeta: options.wordsMeta,
      phrasesLicense: options.phrasesLicense,
      mediapipeDelegate: this.mediapipeDelegate,
      stageTimings: this.timings.report(),
      storeMedianMs: this.timings.report().store.medianMs,
      storeP90Ms: this.timings.report().store.p90Ms,
      maxQueueDepth: pipe?.maxQueueDepth ?? this.maxQueueDepth,
      backpressureEvents:
        pipe?.backpressureEvents ?? this.backpressureEvents,
      cropCount: this.store.frameCount * 3,
      framesWithCropsMissing: this.store.framesWithCropsMissing,
      packBytes: null,
      zipBuildMs: null,
      zipBytes: null,
    };
  }

  /** Fill pack/ZIP size fields after artifacts are measured. */
  async finalizeSessionStats(
    meta: SessionJson,
    options: { zipBuildMs: number; zipBytes: number },
  ): Promise<SessionJson> {
    const packBytes = await this.store.packByteLength();
    const timings = this.timings.report();
    const next: SessionJson = {
      ...meta,
      storeMedianMs: timings.store.medianMs,
      storeP90Ms: timings.store.p90Ms,
      cropCount: this.store.frameCount * 3,
      framesWithCropsMissing: this.store.framesWithCropsMissing,
      packBytes,
      peakJsHeapBytes: this.store.peakJsHeapBytes || meta.peakJsHeapBytes,
      zipBuildMs: options.zipBuildMs,
      zipBytes: options.zipBytes,
      stageTimings: timings,
    };
    this.store.setSession(next);
    return next;
  }

  /** Finish in-flight encode/store before reading session stats / ZIP. */
  async flushPipeline(): Promise<void> {
    this.running = false;
    if (this.pipeline) await this.pipeline.drain();
  }

  async stop(): Promise<void> {
    this.running = false;
    if (this.controlsTimer != null) {
      clearInterval(this.controlsTimer);
      this.controlsTimer = null;
    }
    if (this.pipeline) {
      await this.pipeline.drain();
      this.pipeline.close();
    }
    this.encoder.dispose();
    await this.landmarker.close();
    this.camera.stop();
    if (this.video) {
      this.video.srcObject = null;
    }
  }
}

function criticalRateStats(intervalMs: number[]): {
  medianFrameIntervalMs: number | null;
  medianFrameHz: number | null;
  p10FrameHz: number | null;
} {
  if (!intervalMs.length) {
    return {
      medianFrameIntervalMs: null,
      medianFrameHz: null,
      p10FrameHz: null,
    };
  }
  const s = [...intervalMs].sort((a, b) => a - b);
  const mid = s.length >> 1;
  const med =
    s.length % 2 === 1 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
  const p90 = s[Math.min(s.length - 1, Math.floor(0.9 * s.length))]!;
  return {
    medianFrameIntervalMs: med,
    medianFrameHz: 1000 / med,
    p10FrameHz: 1000 / p90,
  };
}

function facialMatrix4x4(
  result: { facialTransformationMatrixes?: Array<{ data?: Float32Array | number[] }> } | null,
): number[] | null {
  const m = result?.facialTransformationMatrixes?.[0];
  if (!m?.data || m.data.length < 16) return null;
  return Array.from(m.data.slice(0, 16));
}

function blankLandmarks(): Array<{ x: number; y: number; z: number }> {
  return Array.from({ length: 478 }, () => ({ x: 0, y: 0, z: 0 }));
}

function emptyTransforms(w: number, h: number) {
  const z = {
    sourceWidth: w,
    sourceHeight: h,
    offsetX: 0,
    offsetY: 0,
    cropWidth: 0,
    cropHeight: 0,
    outWidth: 0,
    outHeight: 0,
  };
  return {
    eyeLeft: { ...z, kind: "eye_left" as const },
    eyeRight: { ...z, kind: "eye_right" as const },
    face: { ...z, kind: "face" as const },
  };
}

function emptyMeters(): MeterSnapshot {
  return {
    faceOk: false,
    faceCentreNormX: null,
    faceCentreNormY: null,
    faceSizeNorm: null,
    faceSizePx: null,
    faceBoxNorm: null,
    distanceMm: null,
    distanceBaselineMm: null,
    distanceOk: false,
    distanceFrac: 0.5,
    lighting: "bad",
    eyeBrightness: null,
    eyeContrast: null,
    allGreen: false,
    liveHz: null,
    belowTargetHz: false,
    paused: false,
    pauseReason: null,
    pausedElapsedMs: 0,
    pauseResumeProgress: 0,
    canRebaseline: false,
    stageTimings: null,
    queueDepth: 0,
    maxQueueDepth: 0,
    backpressureEvents: 0,
    mediapipeDelegate: null,
  };
}

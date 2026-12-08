/**
 * Continuous capture from positioning through end of session (Task 06.0a).
 * Camera + MediaPipe start once; every frame via requestVideoFrameCallback.
 */

import { FaceLandmarkerService } from "../tracking/faceLandmarkerService";
import { CameraService } from "../tracking/cameraService";
import { CropEncodeClient } from "./encodeClient";
import {
  processCollectorFrame,
  type FrameTag,
  type ProcessFrameOutput,
} from "./processFrame";
import {
  SessionStore,
  type SessionEvent,
  type SessionJson,
} from "../storage/sessionStore";
import {
  IrisDistanceTracker,
  irisDiameterPx,
  median,
} from "../keyboard/glanceLabDistance";
import { SESSION_QUALITY } from "../keyboard/sessionQuality";

const DETECT_W = 640;
const DETECT_H = 360;
const FACE_LOST_MS = 300;
const DISTANCE_DRIFT = 0.1;
const TARGET_HZ = 27;

export type MeterSnapshot = {
  faceOk: boolean;
  faceCentreNormX: number | null;
  faceCentreNormY: number | null;
  faceSizeNorm: number | null;
  distanceMm: number | null;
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
};

export type CaptureListeners = {
  onMeters?: (m: MeterSnapshot) => void;
  onPause?: (reason: string) => void;
  onResume?: () => void;
};

export class CaptureController {
  private camera = new CameraService();
  private landmarker = new FaceLandmarkerService();
  private encoder = new CropEncodeClient();
  private store: SessionStore;
  private video: HTMLVideoElement | null = null;
  private fullCanvas: HTMLCanvasElement | null = null;
  private fullCtx: CanvasRenderingContext2D | null = null;
  private detectCanvas: HTMLCanvasElement | null = null;
  private detectCtx: CanvasRenderingContext2D | null = null;
  private running = false;
  private busy = false;
  private tag: FrameTag = {
    phase: "position",
    wordId: null,
    highlightKey: null,
    highlightPaintPerfMs: null,
    spaceEvent: false,
    rEvent: false,
    practice: false,
  };
  private distance = new IrisDistanceTracker(550);
  private distanceBaselineMm: number | null = null;
  private faceLostSince: number | null = null;
  private paused = false;
  private pauseReason: string | null = null;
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

  constructor(store: SessionStore) {
    this.store = store;
  }

  getStore(): SessionStore {
    return this.store;
  }

  getMeters(): MeterSnapshot {
    return this.meters;
  }

  getVideo(): HTMLVideoElement | null {
    return this.video;
  }

  setListeners(l: CaptureListeners): void {
    this.listeners = l;
  }

  setTag(partial: Partial<FrameTag>): void {
    this.tag = { ...this.tag, ...partial };
  }

  /** One-shot Space/R for the next recorded frame. */
  pulseEvent(kind: "space" | "r"): void {
    if (kind === "space") this.tag = { ...this.tag, spaceEvent: true };
    else this.tag = { ...this.tag, rEvent: true };
  }

  async start(videoEl: HTMLVideoElement): Promise<void> {
    this.video = videoEl;
    this.startedAtIso = new Date().toISOString();
    await this.store.init();
    await this.landmarker.init({ delegate: "GPU" });

    await this.camera.start(videoEl, {
      width: 1920,
      height: 1080,
      frameRate: { ideal: 30, min: 24 },
    });
    await videoEl.play();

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

    this.fullCanvas = document.createElement("canvas");
    this.detectCanvas = document.createElement("canvas");
    this.detectCanvas.width = DETECT_W;
    this.detectCanvas.height = DETECT_H;
    this.fullCtx = this.fullCanvas.getContext("2d", {
      willReadFrequently: true,
    });
    this.detectCtx = this.detectCanvas.getContext("2d", {
      willReadFrequently: true,
    });

    this.running = true;
    this.scheduleRvfc();
    this.controlsTimer = window.setInterval(() => this.sampleControls(), 1000);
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
      // Fallback for environments without rVFC (should not happen in Chrome).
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
    if (this.busy || this.paused) return;
    const video = this.video;
    if (!video || video.readyState < 2) return;
    const w = video.videoWidth;
    const h = video.videoHeight;
    if (!(w > 0 && h > 0)) return;
    if (!this.fullCanvas || !this.fullCtx || !this.detectCanvas || !this.detectCtx) {
      return;
    }

    this.busy = true;
    const tPerfMs = performance.now();
    try {
      if (this.fullCanvas.width !== w || this.fullCanvas.height !== h) {
        this.fullCanvas.width = w;
        this.fullCanvas.height = h;
      }
      this.fullCtx.drawImage(video, 0, 0, w, h);
      this.detectCtx.drawImage(video, 0, 0, DETECT_W, DETECT_H);

      const out = await processCollectorFrame({
        fullCanvas: this.fullCanvas,
        detectCanvas: this.detectCanvas,
        detect: (src, ts) => this.landmarker.detect(src, ts),
        encoder: this.encoder,
        store: this.store,
        tag: { ...this.tag },
        tPerfMs,
        videoMeta: {
          mediaTime: meta.mediaTime ?? null,
          captureTime:
            "captureTime" in meta
              ? ((meta as { captureTime?: number }).captureTime ?? null)
              : null,
          expectedDisplayTime: meta.expectedDisplayTime ?? null,
        },
        frameWidthPx: w,
        distanceMm: this.distance.getSnapshot().lastDistanceMm,
        prevIntervalMedianMs: median(this.intervalMs),
        lastIntervalMs: this.lastIntervalMs,
      });

      // Clear one-shot events
      if (this.tag.spaceEvent || this.tag.rEvent) {
        this.tag = { ...this.tag, spaceEvent: false, rEvent: false };
      }

      this.updateDistance(out, w);
      this.updateMeters(out, tPerfMs);
      this.noteCompleted(tPerfMs);
      this.checkAutoPause(out, tPerfMs);
    } catch (err) {
      console.warn("[capture]", err);
    } finally {
      this.busy = false;
    }
  }

  private updateDistance(out: ProcessFrameOutput, frameW: number): void {
    void frameW;
    if (out.irisDiameterPx != null) {
      this.distance.pushIrisPx(out.irisDiameterPx);
    }
    if (!this.distance.calibrated && out.irisDiameterPx != null) {
      // Position screen assumes ~550 mm; lock iris scale once we have enough samples.
      if (this.distance.getSnapshot().samples.length >= 15) {
        const med = this.distance.medianIrisPx();
        if (med != null) {
          this.distance.setCalibrationIrisPx(med);
          this.distance.pushIrisPx(out.irisDiameterPx);
        }
      }
    }
  }

  /** Lock distance baseline when positioning goes green. */
  lockDistanceBaseline(): void {
    const d = this.distance.getSnapshot().lastDistanceMm ?? 550;
    this.distanceBaselineMm = d;
  }

  private updateMeters(out: ProcessFrameOutput, tPerfMs: number): void {
    const cx = out.faceCentreNormX;
    const cy = out.faceCentreNormY;
    const size = out.faceSizeNorm;
    const faceOk =
      out.facePresent &&
      cx != null &&
      cy != null &&
      size != null &&
      Math.abs(cx - 0.5) < 0.18 &&
      Math.abs(cy - 0.45) < 0.2 &&
      size > 0.18 &&
      size < 0.65;

    const dist =
      this.distance.getSnapshot().lastDistanceMm ?? out.distanceMm;
    const distanceOk =
      dist != null && dist >= 450 && dist <= 650;
    const distanceFrac =
      dist != null ? Math.min(1, Math.max(0, (dist - 350) / 400)) : 0.5;

    let lighting: "bad" | "warn" | "ok" = "bad";
    if (
      out.eyeBrightness != null &&
      out.eyeContrast != null &&
      out.eyeBrightness >= SESSION_QUALITY.eyeBrightnessMin &&
      out.eyeContrast >= SESSION_QUALITY.eyeContrastMin
    ) {
      lighting = "ok";
    } else if (
      out.eyeBrightness != null &&
      out.eyeBrightness >= SESSION_QUALITY.eyeBrightnessMin * 0.7
    ) {
      lighting = "warn";
    }

    const liveHz = this.liveHz(tPerfMs);
    this.meters = {
      faceOk,
      faceCentreNormX: cx,
      faceCentreNormY: cy,
      faceSizeNorm: size,
      distanceMm: dist,
      distanceOk,
      distanceFrac,
      lighting,
      eyeBrightness: out.eyeBrightness,
      eyeContrast: out.eyeContrast,
      allGreen: faceOk && distanceOk && lighting === "ok",
      liveHz,
      belowTargetHz: liveHz != null ? liveHz < TARGET_HZ : false,
      paused: this.paused,
      pauseReason: this.pauseReason,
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

  private checkAutoPause(out: ProcessFrameOutput, tPerfMs: number): void {
    if (this.tag.phase === "position" || this.tag.phase === "consent") return;

    if (!out.facePresent) {
      if (this.faceLostSince == null) this.faceLostSince = tPerfMs;
      if (tPerfMs - this.faceLostSince >= FACE_LOST_MS) {
        this.enterPause("face_lost", { lostMs: tPerfMs - this.faceLostSince });
      }
      return;
    }
    this.faceLostSince = null;

    const dist = this.distance.getSnapshot().lastDistanceMm;
    if (
      this.distanceBaselineMm != null &&
      dist != null &&
      Math.abs(dist - this.distanceBaselineMm) / this.distanceBaselineMm >
        DISTANCE_DRIFT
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
    this.paused = true;
    this.pauseReason = type;
    this.store.pushEvent({ tPerfMs: performance.now(), type, detail });
    this.store.pushEvent({
      tPerfMs: performance.now(),
      type: "pause",
      detail: { reason: type },
    });
    this.listeners.onPause?.(type);
  }

  /** Call when meters are green again after auto-pause. */
  tryResumeFromMeters(): boolean {
    if (!this.paused) return false;
    if (!this.meters.allGreen) return false;
    this.paused = false;
    this.pauseReason = null;
    this.faceLostSince = null;
    this.store.pushEvent({ tPerfMs: performance.now(), type: "resume" });
    this.listeners.onResume?.();
    return true;
  }

  forceResume(): void {
    this.paused = false;
    this.pauseReason = null;
    this.faceLostSince = null;
    this.store.pushEvent({ tPerfMs: performance.now(), type: "resume" });
    this.listeners.onResume?.();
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
      medianFrameIntervalMs: rates.medianFrameIntervalMs,
      medianFrameHz: rates.medianFrameHz,
      p10FrameHz: rates.p10FrameHz,
      belowTargetHz:
        rates.medianFrameHz != null ? rates.medianFrameHz < TARGET_HZ : false,
      targetHz: 27,
      frameCount: this.store.frameCount,
      peakJsHeapBytes: this.store.peakJsHeapBytes || null,
      distanceBaselineMm: this.distanceBaselineMm,
      events: [...this.store.getEvents()],
      keyboard: options.keyboard,
      wordsMeta: options.wordsMeta,
      phrasesLicense: options.phrasesLicense,
    };
  }

  async stop(): Promise<void> {
    this.running = false;
    if (this.controlsTimer != null) {
      clearInterval(this.controlsTimer);
      this.controlsTimer = null;
    }
    this.encoder.dispose();
    await this.landmarker.close();
    this.camera.stop();
    if (this.video) {
      this.video.srcObject = null;
    }
  }
}

function emptyMeters(): MeterSnapshot {
  return {
    faceOk: false,
    faceCentreNormX: null,
    faceCentreNormY: null,
    faceSizeNorm: null,
    distanceMm: null,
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
  };
}

// silence unused import in some builds
void irisDiameterPx;

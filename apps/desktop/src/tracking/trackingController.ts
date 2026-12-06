import { CameraService } from "./cameraService";
import { FaceLandmarkerService } from "./faceLandmarkerService";
import type { FaceLandmarkerResult } from "@mediapipe/tasks-vision";
import {
  EMPTY_METRICS,
  type CameraDeviceInfo,
  type FaceFeaturesV1,
  type TrackingMetrics,
  type TrackingSnapshot,
  type TrackingState,
} from "./types";
import { VideoFrameSource } from "./videoFrameSource";

export type TrackingControllerOptions = {
  /** Minimum ms between MediaPipe inferences (default C4: 33 ms / ~30 Hz). */
  inferenceIntervalMs?: number;
  /** Default true (C4): MediaPipe on 640×360; capture stays full-res. */
  mediapipeDownscale?: boolean;
  onUpdate?: (snapshot: TrackingSnapshot) => void;
};

/** Matched canvas frame + landmarker result (latest only; never exported). */
export type TrackingCaptureFrame = {
  imageData: ImageData;
  result: FaceLandmarkerResult;
  features: FaceFeaturesV1 | null;
  timestampMs: number;
};

/**
 * Orchestrates camera capture + local landmark inference.
 *
 * Start/stop use a monotonically increasing `runId` so late model init,
 * getUserMedia, or device enumeration cannot resume tracking after Stop/Dispose.
 */
export class TrackingController {
  private readonly camera = new CameraService();
  private readonly landmarker = new FaceLandmarkerService();
  private readonly frames = new VideoFrameSource();
  private inferenceIntervalMs: number;
  private readonly onUpdate?: (snapshot: TrackingSnapshot) => void;

  private state: TrackingState = "idle";
  private error: string | null = null;
  private metrics: TrackingMetrics = { ...EMPTY_METRICS };
  private features: FaceFeaturesV1 | null = null;
  private landmarkerResult: FaceLandmarkerResult | null = null;
  private devices: CameraDeviceInfo[] = [];
  private selectedDeviceId: string | null = null;
  private previewHidden = false;
  private video: HTMLVideoElement | null = null;
  private lastInferAt = 0;
  private inferTimestamps: number[] = [];
  /** Active session id; 0 means idle / cancelled. */
  private runId = 0;
  private disposed = false;
  /** Opt-in: detect on an internal canvas copy so imageData matches landmarks. */
  private captureMode = false;
  private captureCanvas: HTMLCanvasElement | null = null;
  private captureCtx: CanvasRenderingContext2D | null = null;
  private captureDownscaleCanvas: HTMLCanvasElement | null = null;
  private captureDownscaleCtx: CanvasRenderingContext2D | null = null;
  private latestCapture: TrackingCaptureFrame | null = null;
  /**
   * When true, skip MediaPipe on delivered frames (camera preview keeps running).
   * Used while GazeEngine owns inference so we do not double-run the model.
   */
  private landmarkerPaused = false;
  /** When true, MediaPipe runs on a 640×360 canvas; capture ImageData stays full-res. */
  private mediapipeDownscale = false;

  constructor(options: TrackingControllerOptions = {}) {
    // Default matches C4 (Task 04.3e): ~30 Hz + 640×360 MediaPipe input.
    this.inferenceIntervalMs = options.inferenceIntervalMs ?? 33;
    this.mediapipeDownscale = options.mediapipeDownscale ?? true;
    this.onUpdate = options.onUpdate;
  }

  /** Allow Task 04.3 / experiments to change the throttle without recreating the controller. */
  setInferenceIntervalMs(ms: number): void {
    this.inferenceIntervalMs = Math.max(1, ms);
  }

  getInferenceIntervalMs(): number {
    return this.inferenceIntervalMs;
  }

  setLandmarkerPaused(paused: boolean): void {
    this.landmarkerPaused = paused;
  }

  isLandmarkerPaused(): boolean {
    return this.landmarkerPaused;
  }

  /** Task 04.3: downscale MediaPipe input while keeping full-res capture pixels for WET. */
  setMediapipeDownscale(enabled: boolean): void {
    this.mediapipeDownscale = enabled;
  }

  isMediapipeDownscale(): boolean {
    return this.mediapipeDownscale;
  }

  /** Default off — existing panels keep detecting on the live `<video>`. */
  setCaptureMode(enabled: boolean): void {
    this.captureMode = enabled;
    if (!enabled) {
      this.latestCapture = null;
      this.captureCanvas = null;
      this.captureCtx = null;
    }
  }

  isCaptureMode(): boolean {
    return this.captureMode;
  }

  /** Latest matched frame pair only; overwritten each inference, never stored historically. */
  getLatestCapture(): TrackingCaptureFrame | null {
    return this.latestCapture;
  }

  getSnapshot(): TrackingSnapshot {
    return {
      state: this.state,
      error: this.error,
      metrics: { ...this.metrics },
      features: this.features,
      landmarkerResult: this.landmarkerResult,
      devices: [...this.devices],
      selectedDeviceId: this.selectedDeviceId,
      previewHidden: this.previewHidden,
    };
  }

  /** Test helper: current run generation. */
  getRunId(): number {
    return this.runId;
  }

  setPreviewHidden(hidden: boolean): void {
    this.previewHidden = hidden;
    this.emit();
  }

  setSelectedDeviceId(deviceId: string | null): void {
    this.selectedDeviceId = deviceId;
    this.emit();
  }

  async refreshDevices(): Promise<CameraDeviceInfo[]> {
    try {
      this.devices = await this.camera.listDevices();
    } catch {
      this.devices = [];
    }
    this.emit();
    return this.devices;
  }

  private isCurrent(runId: number): boolean {
    return !this.disposed && this.runId === runId;
  }

  async start(video: HTMLVideoElement): Promise<void> {
    if (this.disposed) return;
    // Cancel any prior in-flight start before beginning a new one.
    await this.stopInternal({ emitIdle: false });

    const runId = ++this.runId;
    this.video = video;
    this.error = null;
    this.setState("loading");

    try {
      if (!this.landmarker.isReady()) {
        await this.landmarker.init();
      }
      if (!this.isCurrent(runId)) return;
      this.setState("ready");

      const { width, height } = await this.camera.start(video, {
        deviceId: this.selectedDeviceId,
        isCurrent: () => this.isCurrent(runId),
        // Track `ended` must not depend on another delivered frame.
        onTrackEnded: () => {
          void this.handleDisconnect(runId);
        },
      });
      if (!this.isCurrent(runId)) {
        await this.camera.stop();
        return;
      }

      this.metrics = {
        ...EMPTY_METRICS,
        cameraWidth: width,
        cameraHeight: height,
      };

      await this.refreshDevices();
      if (!this.isCurrent(runId)) {
        await this.camera.stop();
        return;
      }

      const track = this.camera.getStream()?.getVideoTracks()[0];
      const settingsId = track?.getSettings().deviceId;
      if (settingsId) this.selectedDeviceId = settingsId;

      this.setState("tracking");
      this.frames.start(video, (tick) => this.onDeliveredFrame(runId, tick.now));
    } catch (err) {
      const name =
        err && typeof err === "object" && "name" in err
          ? String((err as { name: string }).name)
          : "";
      if (name === "cancelled" || !this.isCurrent(runId)) {
        // Stop/dispose won the race — stay idle / leave state to stop().
        if (this.isCurrent(runId)) {
          this.runId = 0;
          this.setState("idle");
        }
        return;
      }
      await this.camera.stop();
      this.frames.stop();
      if (!this.isCurrent(runId)) return;
      this.runId = 0;
      if (name === "permission_denied") {
        this.error = err instanceof Error ? err.message : "Camera permission denied";
        this.setState("permission_denied");
      } else if (name === "model_error") {
        this.error = err instanceof Error ? err.message : "Model error";
        this.setState("model_error");
      } else {
        this.error = err instanceof Error ? err.message : String(err);
        this.setState("device_error");
      }
    }
  }

  async stop(): Promise<void> {
    await this.stopInternal({ emitIdle: true });
  }

  private async stopInternal(opts: { emitIdle: boolean }): Promise<void> {
    // Invalidate all in-flight start work.
    this.runId += 1;
    this.frames.stop();
    await this.camera.stop();
    this.video = null;
    this.features = null;
    this.landmarkerResult = null;
    this.latestCapture = null;
    this.metrics = { ...EMPTY_METRICS };
    this.inferTimestamps = [];
    this.lastInferAt = 0;
    if (opts.emitIdle) {
      this.error = null;
      this.setState("idle");
    }
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    await this.stopInternal({ emitIdle: true });
    await this.landmarker.close();
  }

  private onDeliveredFrame(runId: number, now: number): void {
    if (!this.isCurrent(runId)) return;
    const video = this.video;
    if (!video) return;

    if (!this.camera.isLive()) {
      void this.handleDisconnect(runId);
      return;
    }

    this.metrics.cameraFps = this.frames.getCameraFps(now);

    if (this.landmarkerPaused) {
      this.emit();
      return;
    }

    // Throttle inference; still skip if same frame was already handled via RVFC.
    if (now - this.lastInferAt < this.inferenceIntervalMs) {
      this.emit();
      return;
    }
    this.lastInferAt = now;

    const t0 = performance.now();
    try {
      const { features, result } = this.captureMode
        ? this.detectCaptureFrame(video, now)
        : this.landmarker.detect(video, now);
      if (!this.isCurrent(runId)) return;
      const latency = performance.now() - t0;
      this.metrics.latencyMs = Math.round(latency * 10) / 10;
      this.inferTimestamps.push(now);
      const cutoff = now - 1000;
      this.inferTimestamps = this.inferTimestamps.filter((t) => t >= cutoff);
      this.metrics.inferenceFps = this.inferTimestamps.length;

      if (features) {
        this.features = features;
        this.landmarkerResult = result;
        this.metrics.faceDetected = true;
        this.metrics.faceConfidence = features.face_confidence;
        if (this.state !== "tracking") this.setState("tracking");
        else this.emit();
      } else {
        this.features = null;
        this.landmarkerResult = result;
        this.metrics.faceDetected = false;
        this.metrics.faceConfidence = null;
        if (this.state !== "no_face") this.setState("no_face");
        else this.emit();
      }
    } catch (err) {
      if (!this.isCurrent(runId)) return;
      this.error = err instanceof Error ? err.message : String(err);
      this.runId = 0;
      this.frames.stop();
      void this.camera.stop();
      this.setState("model_error");
    }
  }

  /**
   * Unexpected camera loss (track `ended` or dead track on a delivered frame).
   * Guarded by `runId` so Stop/Dispose and superseded sessions are ignored.
   */
  private async handleDisconnect(runId: number): Promise<void> {
    if (!this.isCurrent(runId)) return;
    // Invalidate the session before awaiting teardown so late frames/events are ignored.
    this.runId = 0;
    this.frames.stop();
    this.features = null;
    this.landmarkerResult = null;
    this.metrics = { ...EMPTY_METRICS };
    this.inferTimestamps = [];
    this.lastInferAt = 0;
    this.video = null;
    this.error = "Camera disconnected";
    this.setState("device_error");
    await this.camera.stop();
  }

  /**
   * Draw the current video frame to an internal canvas, run MediaPipe on that
   * canvas, and expose the matched { imageData, result, timestampMs } pair.
   */
  private detectCaptureFrame(
    video: HTMLVideoElement,
    timestampMs: number,
  ): {
    features: FaceFeaturesV1 | null;
    result: FaceLandmarkerResult | null;
  } {
    const w = video.videoWidth;
    const h = video.videoHeight;
    if (!(w > 0 && h > 0) || video.readyState < 2) {
      this.latestCapture = null;
      return { features: null, result: null };
    }
    if (!this.captureCanvas) {
      this.captureCanvas = document.createElement("canvas");
    }
    const canvas = this.captureCanvas;
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    if (!this.captureCtx) {
      this.captureCtx = canvas.getContext("2d", { willReadFrequently: true });
    }
    const ctx = this.captureCtx;
    if (!ctx) {
      this.latestCapture = null;
      return { features: null, result: null };
    }
    ctx.drawImage(video, 0, 0, w, h);
    const imageData = ctx.getImageData(0, 0, w, h);

    let detected: {
      features: FaceFeaturesV1 | null;
      result: FaceLandmarkerResult | null;
    };
    if (this.mediapipeDownscale) {
      const scale = Math.min(640 / w, 360 / h, 1);
      const dw = Math.max(1, Math.round(w * scale));
      const dh = Math.max(1, Math.round(h * scale));
      if (!this.captureDownscaleCanvas) {
        this.captureDownscaleCanvas = document.createElement("canvas");
      }
      const dcanvas = this.captureDownscaleCanvas;
      if (dcanvas.width !== dw) dcanvas.width = dw;
      if (dcanvas.height !== dh) dcanvas.height = dh;
      if (!this.captureDownscaleCtx) {
        this.captureDownscaleCtx = dcanvas.getContext("2d", {
          willReadFrequently: true,
        });
      }
      const dctx = this.captureDownscaleCtx;
      if (!dctx) {
        this.latestCapture = null;
        return { features: null, result: null };
      }
      dctx.drawImage(video, 0, 0, dw, dh);
      // Landmarks are normalized 0–1 on the downscaled canvas — same space as full-res.
      detected = this.landmarker.detect(dcanvas, timestampMs);
    } else {
      detected = this.landmarker.detect(canvas, timestampMs);
    }

    if (detected.result) {
      this.latestCapture = {
        imageData,
        result: detected.result,
        features: detected.features,
        timestampMs,
      };
    } else {
      this.latestCapture = null;
    }
    return detected;
  }

  private setState(state: TrackingState): void {
    this.state = state;
    this.emit();
  }

  private emit(): void {
    this.onUpdate?.(this.getSnapshot());
  }
}

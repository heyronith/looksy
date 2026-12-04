import { CameraService } from "./cameraService";
import { FaceLandmarkerService } from "./faceLandmarkerService";
import {
  EMPTY_METRICS,
  type CameraDeviceInfo,
  type FaceFeaturesV1,
  type TrackingMetrics,
  type TrackingSnapshot,
  type TrackingState,
} from "./types";

export type TrackingControllerOptions = {
  /** Target landmark inference cadence (ms). */
  inferenceIntervalMs?: number;
  onUpdate?: (snapshot: TrackingSnapshot) => void;
};

/**
 * Orchestrates camera capture + local landmark inference.
 * Lives independently of window visibility so floating-keyboard-only
 * modes can reuse it later without requiring Settings to stay open.
 */
export class TrackingController {
  private readonly camera = new CameraService();
  private readonly landmarker = new FaceLandmarkerService();
  private readonly inferenceIntervalMs: number;
  private readonly onUpdate?: (snapshot: TrackingSnapshot) => void;

  private state: TrackingState = "idle";
  private error: string | null = null;
  private metrics: TrackingMetrics = { ...EMPTY_METRICS };
  private features: FaceFeaturesV1 | null = null;
  private devices: CameraDeviceInfo[] = [];
  private selectedDeviceId: string | null = null;
  private previewHidden = false;
  private video: HTMLVideoElement | null = null;
  private rafId: number | null = null;
  private lastInferAt = 0;
  private inferTimestamps: number[] = [];
  private running = false;

  constructor(options: TrackingControllerOptions = {}) {
    this.inferenceIntervalMs = options.inferenceIntervalMs ?? 66; // ~15 Hz
    this.onUpdate = options.onUpdate;
  }

  getSnapshot(): TrackingSnapshot {
    return {
      state: this.state,
      error: this.error,
      metrics: { ...this.metrics },
      features: this.features,
      devices: [...this.devices],
      selectedDeviceId: this.selectedDeviceId,
      previewHidden: this.previewHidden,
    };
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

  async start(video: HTMLVideoElement): Promise<void> {
    if (this.running) return;
    this.video = video;
    this.running = true;
    this.error = null;
    this.setState("loading");

    try {
      if (!this.landmarker.isReady()) {
        await this.landmarker.init();
      }
      this.setState("ready");

      const { width, height } = await this.camera.start(video, {
        deviceId: this.selectedDeviceId,
      });
      this.metrics = {
        ...this.metrics,
        cameraWidth: width,
        cameraHeight: height,
        cameraFps: 0,
        inferenceFps: 0,
        latencyMs: 0,
        faceDetected: false,
        faceConfidence: null,
      };

      // Labels often appear only after permission grant.
      await this.refreshDevices();
      const track = this.camera.getStream()?.getVideoTracks()[0];
      const settingsId = track?.getSettings().deviceId;
      if (settingsId) this.selectedDeviceId = settingsId;

      this.setState("tracking");
      this.loop();
    } catch (err) {
      await this.cleanupResources();
      this.running = false;
      const name =
        err && typeof err === "object" && "name" in err
          ? String((err as { name: string }).name)
          : "";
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
    this.running = false;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    await this.cleanupResources();
    this.features = null;
    this.metrics = { ...EMPTY_METRICS };
    this.error = null;
    this.setState("idle");
  }

  private async cleanupResources(): Promise<void> {
    await this.camera.stop();
    // Keep landmarker warm after first load unless closing the controller.
  }

  async dispose(): Promise<void> {
    await this.stop();
    await this.landmarker.close();
  }

  private loop = (): void => {
    if (!this.running) return;
    this.rafId = requestAnimationFrame(this.loop);

    const video = this.video;
    if (!video) return;

    if (!this.camera.isLive()) {
      void this.handleDisconnect();
      return;
    }

    const now = performance.now();
    this.metrics.cameraFps = this.camera.noteFrame(now);

    if (now - this.lastInferAt < this.inferenceIntervalMs) {
      this.emit();
      return;
    }
    this.lastInferAt = now;

    const t0 = performance.now();
    try {
      const features = this.landmarker.detect(video, now);
      const latency = performance.now() - t0;
      this.metrics.latencyMs = Math.round(latency * 10) / 10;
      this.inferTimestamps.push(now);
      const cutoff = now - 1000;
      this.inferTimestamps = this.inferTimestamps.filter((t) => t >= cutoff);
      this.metrics.inferenceFps = this.inferTimestamps.length;

      if (features) {
        this.features = features;
        this.metrics.faceDetected = true;
        this.metrics.faceConfidence = features.face_confidence;
        if (this.state !== "tracking") this.setState("tracking");
        else this.emit();
      } else {
        this.features = null;
        this.metrics.faceDetected = false;
        this.metrics.faceConfidence = null;
        if (this.state !== "no_face") this.setState("no_face");
        else this.emit();
      }
    } catch (err) {
      this.error = err instanceof Error ? err.message : String(err);
      this.setState("model_error");
      this.running = false;
      void this.camera.stop();
    }
  };

  private async handleDisconnect(): Promise<void> {
    this.running = false;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    await this.camera.stop();
    this.features = null;
    this.error = "Camera disconnected";
    this.setState("device_error");
  }

  private setState(state: TrackingState): void {
    this.state = state;
    this.emit();
  }

  private emit(): void {
    this.onUpdate?.(this.getSnapshot());
  }
}

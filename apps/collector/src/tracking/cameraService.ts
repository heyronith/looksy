import type { CameraDeviceInfo } from "./types";

/** Fired when the active video track ends unexpectedly (not via Stop/Dispose). */
export type CameraTrackEndedHandler = (info: {
  /** CameraService generation that owned the ended track. */
  epoch: number;
}) => void;

export type CameraStartOptions = {
  deviceId?: string | null;
  /** Prefer 1280x720 when the device supports it. */
  width?: number;
  height?: number;
  /**
   * Preferred capture rate (Task 05.6f). Default ideal 30 / min 24.
   * Pass `false` to omit the constraint.
   */
  frameRate?: { ideal: number; min: number } | false;
  /**
   * Optional generation token from TrackingController.
   * If the token is stale when getUserMedia resolves, the stream is stopped immediately.
   */
  isCurrent?: () => boolean;
  /**
   * Invoked when the video track fires `ended` without an intentional stop.
   * Not called for Stop/Dispose (listener is detached before `track.stop()`).
   */
  onTrackEnded?: CameraTrackEndedHandler;
};

/** Default webcam rate request (Task 05.6f). */
export const CAMERA_FRAME_RATE_CONSTRAINT = {
  ideal: 30,
  min: 24,
} as const;

function stopStream(stream: MediaStream | null | undefined): void {
  if (!stream) return;
  for (const track of stream.getTracks()) {
    track.stop();
  }
}

export class CameraService {
  private stream: MediaStream | null = null;
  private video: HTMLVideoElement | null = null;
  private videoTrack: MediaStreamTrack | null = null;
  private trackEndedHandler: ((event: Event) => void) | null = null;
  private onTrackEnded: CameraTrackEndedHandler | null = null;
  /** Bumped by start (claim) and stop (cancel). */
  private startEpoch = 0;

  getStream(): MediaStream | null {
    return this.stream;
  }

  getVideoElement(): HTMLVideoElement | null {
    return this.video;
  }

  getStartEpoch(): number {
    return this.startEpoch;
  }

  async listDevices(): Promise<CameraDeviceInfo[]> {
    if (!navigator.mediaDevices?.enumerateDevices) {
      throw new Error("Camera enumeration is unavailable in this WebView");
    }
    const devices = await navigator.mediaDevices.enumerateDevices();
    return devices
      .filter((d) => d.kind === "videoinput")
      .map((d, index) => ({
        deviceId: d.deviceId,
        label: d.label || `Camera ${index + 1}`,
      }));
  }

  /**
   * Start webcam video only — never requests microphone audio.
   * Late-arriving streams after stop/dispose are released immediately.
   */
  async start(
    video: HTMLVideoElement,
    options: CameraStartOptions = {},
  ): Promise<{ width: number; height: number; epoch: number }> {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw Object.assign(new Error("getUserMedia is unavailable"), {
        name: "NotSupportedError",
      });
    }

    // Invalidate any prior in-flight start, then claim this generation.
    this.startEpoch += 1;
    const epoch = this.startEpoch;
    await this.teardownMedia();

    const stillCurrent = () =>
      this.startEpoch === epoch && (options.isCurrent ? options.isCurrent() : true);

    const frameRate =
      options.frameRate === false
        ? undefined
        : (options.frameRate ?? CAMERA_FRAME_RATE_CONSTRAINT);
    const deviceId = options.deviceId
      ? ({ exact: options.deviceId } as const)
      : undefined;
    const facingMode = options.deviceId ? undefined : ("user" as const);
    const widthIdeal = options.width ?? 1280;
    const heightIdeal = options.height ?? 720;

    /** Preferred → relaxed (no min fps) → bare video. Fake devices often reject min fps. */
    const constraintAttempts: MediaStreamConstraints[] = [
      {
        audio: false,
        video: {
          deviceId,
          width: { ideal: widthIdeal },
          height: { ideal: heightIdeal },
          ...(frameRate
            ? { frameRate: { ideal: frameRate.ideal, min: frameRate.min } }
            : {}),
          facingMode,
        },
      },
      {
        audio: false,
        video: {
          deviceId,
          width: { ideal: widthIdeal },
          height: { ideal: heightIdeal },
          ...(frameRate ? { frameRate: { ideal: frameRate.ideal } } : {}),
          facingMode,
        },
      },
      {
        audio: false,
        video: deviceId ? { deviceId } : true,
      },
    ];

    let stream: MediaStream | null = null;
    let lastErr: unknown = null;
    for (const constraints of constraintAttempts) {
      if (!stillCurrent()) {
        throw Object.assign(new Error("Camera start cancelled"), {
          name: "cancelled",
        });
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia(constraints);
        break;
      } catch (err) {
        lastErr = err;
        const name =
          err instanceof DOMException || err instanceof Error ? err.name : "";
        if (name === "NotAllowedError" || name === "PermissionDeniedError") {
          throw Object.assign(new Error("Camera permission denied"), {
            name: "permission_denied",
          });
        }
        // Overconstrained / NotFound on a specific device → try next attempt.
        continue;
      }
    }

    if (!stream) {
      if (!stillCurrent()) {
        throw Object.assign(new Error("Camera start cancelled"), {
          name: "cancelled",
        });
      }
      const err = lastErr;
      const name =
        err instanceof DOMException || err instanceof Error ? err.name : "";
      if (name === "NotFoundError" || name === "DevicesNotFoundError") {
        throw Object.assign(new Error("No camera device found"), {
          name: "device_error",
        });
      }
      if (name === "NotReadableError" || name === "TrackStartError") {
        throw Object.assign(new Error("Camera is disconnected or in use"), {
          name: "device_error",
        });
      }
      const detail =
        err instanceof Error
          ? err.message || err.name || "unknown"
          : String(err);
      throw Object.assign(new Error(`Camera failed to start (${detail})`), {
        name: "device_error",
      });
    }

    for (const track of stream.getAudioTracks()) {
      track.stop();
      stream.removeTrack(track);
    }

    if (!stillCurrent()) {
      stopStream(stream);
      throw Object.assign(new Error("Camera start cancelled"), {
        name: "cancelled",
      });
    }

    const videoTrack = stream.getVideoTracks()[0];
    if (!videoTrack) {
      stopStream(stream);
      throw Object.assign(new Error("Camera stream has no video track"), {
        name: "device_error",
      });
    }

    this.stream = stream;
    this.video = video;
    video.srcObject = stream;
    video.muted = true;
    video.playsInline = true;
    await video.play();

    if (!stillCurrent()) {
      await this.teardownMedia();
      throw Object.assign(new Error("Camera start cancelled"), {
        name: "cancelled",
      });
    }

    this.attachTrackEnded(videoTrack, epoch, options.onTrackEnded ?? null);

    const settings = videoTrack.getSettings();
    const width = video.videoWidth || settings.width || 0;
    const height = video.videoHeight || settings.height || 0;
    const reportedFps = settings.frameRate;
    if (reportedFps != null && Number.isFinite(reportedFps)) {
      console.info(
        `[camera] track settings frameRate=${reportedFps} (${width}×${height})`,
      );
    } else {
      console.info(
        `[camera] track settings frameRate=(unreported) (${width}×${height})`,
      );
    }
    return { width, height, epoch };
  }

  isLive(): boolean {
    const track = this.stream?.getVideoTracks()[0];
    return Boolean(track && track.readyState === "live");
  }

  async stop(): Promise<void> {
    this.startEpoch += 1;
    await this.teardownMedia();
  }

  /**
   * Detach the `ended` listener before stopping tracks so intentional
   * Stop/Dispose does not look like an unexpected disconnect.
   */
  private async teardownMedia(): Promise<void> {
    this.detachTrackEnded();
    this.onTrackEnded = null;

    if (this.video) {
      this.video.pause();
      this.video.srcObject = null;
      this.video = null;
    }
    if (this.stream) {
      stopStream(this.stream);
      this.stream = null;
    }
  }

  private attachTrackEnded(
    track: MediaStreamTrack,
    epoch: number,
    onTrackEnded: CameraTrackEndedHandler | null,
  ): void {
    this.detachTrackEnded();
    this.onTrackEnded = onTrackEnded;
    this.videoTrack = track;
    this.trackEndedHandler = () => {
      // Ignore events for superseded sessions.
      if (this.startEpoch !== epoch) return;
      const handler = this.onTrackEnded;
      if (!handler) return;
      handler({ epoch });
    };
    track.addEventListener("ended", this.trackEndedHandler);
  }

  private detachTrackEnded(): void {
    if (this.videoTrack && this.trackEndedHandler) {
      this.videoTrack.removeEventListener("ended", this.trackEndedHandler);
    }
    this.videoTrack = null;
    this.trackEndedHandler = null;
  }
}

import type { CameraDeviceInfo } from "./types";

export type CameraStartOptions = {
  deviceId?: string | null;
  /** Prefer 1280x720 when the device supports it. */
  width?: number;
  height?: number;
};

export class CameraService {
  private stream: MediaStream | null = null;
  private video: HTMLVideoElement | null = null;
  private frameTimestamps: number[] = [];

  getStream(): MediaStream | null {
    return this.stream;
  }

  getVideoElement(): HTMLVideoElement | null {
    return this.video;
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
   */
  async start(
    video: HTMLVideoElement,
    options: CameraStartOptions = {},
  ): Promise<{ width: number; height: number }> {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw Object.assign(new Error("getUserMedia is unavailable"), {
        name: "NotSupportedError",
      });
    }

    await this.stop();

    const constraints: MediaStreamConstraints = {
      audio: false,
      video: {
        deviceId: options.deviceId ? { exact: options.deviceId } : undefined,
        width: { ideal: options.width ?? 1280 },
        height: { ideal: options.height ?? 720 },
        facingMode: options.deviceId ? undefined : "user",
      },
    };

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia(constraints);
    } catch (err) {
      const name =
        err instanceof DOMException || err instanceof Error ? err.name : "";
      if (name === "NotAllowedError" || name === "PermissionDeniedError") {
        throw Object.assign(new Error("Camera permission denied"), {
          name: "permission_denied",
        });
      }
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
      throw Object.assign(
        new Error(err instanceof Error ? err.message : String(err)),
        { name: "device_error" },
      );
    }

    // Drop any accidental audio tracks (should never be requested).
    for (const track of stream.getAudioTracks()) {
      track.stop();
      stream.removeTrack(track);
    }

    const videoTrack = stream.getVideoTracks()[0];
    if (!videoTrack) {
      stream.getTracks().forEach((t) => t.stop());
      throw Object.assign(new Error("Camera stream has no video track"), {
        name: "device_error",
      });
    }

    videoTrack.addEventListener("ended", () => {
      // Disconnection is surfaced on the next poll via track.readyState.
    });

    this.stream = stream;
    this.video = video;
    video.srcObject = stream;
    video.muted = true;
    video.playsInline = true;
    await video.play();

    const width = video.videoWidth || videoTrack.getSettings().width || 0;
    const height = video.videoHeight || videoTrack.getSettings().height || 0;
    this.frameTimestamps = [];
    return { width, height };
  }

  /** Call once per displayed/processed frame to estimate camera FPS. */
  noteFrame(now = performance.now()): number {
    this.frameTimestamps.push(now);
    const cutoff = now - 1000;
    this.frameTimestamps = this.frameTimestamps.filter((t) => t >= cutoff);
    return this.frameTimestamps.length;
  }

  isLive(): boolean {
    const track = this.stream?.getVideoTracks()[0];
    return Boolean(track && track.readyState === "live");
  }

  async stop(): Promise<void> {
    if (this.video) {
      this.video.pause();
      this.video.srcObject = null;
      this.video = null;
    }
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        track.stop();
      }
      this.stream = null;
    }
    this.frameTimestamps = [];
  }
}

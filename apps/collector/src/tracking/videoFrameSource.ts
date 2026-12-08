/**
 * Delivered-frame observation for camera FPS and duplicate-frame suppression.
 *
 * Preferred path: `HTMLVideoElement.requestVideoFrameCallback` / `presentedFrames`.
 * Fallback: advance detection via `video.currentTime` (documented; less precise).
 *
 * Camera FPS counts only newly delivered media frames — never rAF ticks.
 */

export type VideoFrameTick = {
  now: number;
  /** Media timestamp / presented frame counter when available. */
  mediaTime: number;
  presentedFrames: number | null;
  source: "rvfc" | "currentTime";
};

type RvfcMetadata = {
  mediaTime?: number;
  presentedFrames?: number;
};

type VideoWithRvfc = HTMLVideoElement & {
  requestVideoFrameCallback?: (
    cb: (now: number, metadata: RvfcMetadata) => void,
  ) => number;
  cancelVideoFrameCallback?: (handle: number) => void;
};

export class VideoFrameSource {
  private video: HTMLVideoElement | null = null;
  private running = false;
  private rvfcHandle: number | null = null;
  private pollTimer: number | null = null;
  private lastMediaTime = Number.NaN;
  private lastPresented: number | null = null;
  private frameTimestamps: number[] = [];
  private onFrame: ((tick: VideoFrameTick) => void) | null = null;

  start(video: HTMLVideoElement, onFrame: (tick: VideoFrameTick) => void): void {
    this.stop();
    this.video = video;
    this.onFrame = onFrame;
    this.running = true;
    this.lastMediaTime = Number.NaN;
    this.lastPresented = null;
    this.frameTimestamps = [];

    const v = video as VideoWithRvfc;
    if (typeof v.requestVideoFrameCallback === "function") {
      const pump = (_now: number, metadata: RvfcMetadata) => {
        if (!this.running || this.video !== video) return;
        const presented =
          typeof metadata.presentedFrames === "number" ? metadata.presentedFrames : null;
        const mediaTime =
          typeof metadata.mediaTime === "number" ? metadata.mediaTime : video.currentTime;
        this.emitIfNew({
          now: performance.now(),
          mediaTime,
          presentedFrames: presented,
          source: "rvfc",
        });
        this.rvfcHandle = v.requestVideoFrameCallback!(pump);
      };
      this.rvfcHandle = v.requestVideoFrameCallback(pump);
      return;
    }

    // Fallback: poll currentTime for advances (not as accurate as RVFC).
    const poll = () => {
      if (!this.running || this.video !== video) return;
      this.emitIfNew({
        now: performance.now(),
        mediaTime: video.currentTime,
        presentedFrames: null,
        source: "currentTime",
      });
      this.pollTimer = globalThis.setTimeout(poll, 16) as unknown as number;
    };
    poll();
  }

  /** Camera FPS from delivered frames in the last ~1s. */
  getCameraFps(now = performance.now()): number {
    const cutoff = now - 1000;
    this.frameTimestamps = this.frameTimestamps.filter((t) => t >= cutoff);
    return this.frameTimestamps.length;
  }

  stop(): void {
    this.running = false;
    const v = this.video as VideoWithRvfc | null;
    if (v && this.rvfcHandle !== null && typeof v.cancelVideoFrameCallback === "function") {
      v.cancelVideoFrameCallback(this.rvfcHandle);
    }
    this.rvfcHandle = null;
    if (this.pollTimer !== null) {
      clearTimeout(this.pollTimer);
      this.pollTimer = null;
    }
    this.video = null;
    this.onFrame = null;
    this.frameTimestamps = [];
  }

  private emitIfNew(tick: VideoFrameTick): void {
    if (tick.presentedFrames !== null) {
      if (this.lastPresented !== null && tick.presentedFrames === this.lastPresented) {
        return;
      }
      this.lastPresented = tick.presentedFrames;
    } else {
      if (Number.isFinite(this.lastMediaTime) && tick.mediaTime === this.lastMediaTime) {
        return;
      }
      // Ignore non-advancing / zeroed times before playback stabilizes.
      if (!(tick.mediaTime > 0) && !Number.isFinite(this.lastMediaTime)) {
        return;
      }
      this.lastMediaTime = tick.mediaTime;
    }
    this.frameTimestamps.push(tick.now);
    this.onFrame?.(tick);
  }
}

/**
 * Bounded async encode/store queue (Task 06.0c).
 * Never drops a frame row — backpressure sets cropsMissing: true.
 */

import type { CropEncodeClient } from "./encodeClient";
import type { FrameJsonlRow, SessionStore } from "../storage/sessionStore";
import type { StageTimingTracker } from "./stageTimings";

export const MAX_PIPELINE_QUEUE = 60;

export type PipelineJob = {
  frameIndex: number;
  row: FrameJsonlRow;
  landmarks: Array<{ x: number; y: number; z?: number }>;
  eyeRegion: ImageBitmap | null;
  face: ImageBitmap | null;
  offsetX: number;
  offsetY: number;
  sourceW: number;
  sourceH: number;
  /** ImageData fallback for tests. */
  eyeLeftData?: ImageData | null;
  eyeRightData?: ImageData | null;
  faceData?: ImageData | null;
  cropsMissing?: boolean;
  drawMs: number;
  detectMs: number;
  cropMs: number;
};

export type PipelineStats = {
  queueDepth: number;
  maxQueueDepth: number;
  backpressureEvents: number;
  nextWriteIndex: number;
};

type ReadyFrame = {
  row: FrameJsonlRow;
  landmarks: Array<{ x: number; y: number; z?: number }>;
  crops: { eyeLeft: Uint8Array; eyeRight: Uint8Array; face: Uint8Array };
  encodeMs: number;
  storeMs: number;
  drawMs: number;
  detectMs: number;
  cropMs: number;
  storedInWorker: boolean;
};

export type FramePipelineOptions = {
  store: SessionStore;
  encoder: CropEncodeClient;
  timings: StageTimingTracker;
  onBackpressure?: (depth: number) => void;
  onLighting?: (brightness: number | null, contrast: number | null) => void;
  onStats?: (s: PipelineStats) => void;
};

export class FramePipeline {
  private store: SessionStore;
  private encoder: CropEncodeClient;
  private timings: StageTimingTracker;
  private onBackpressure?: (depth: number) => void;
  private onLighting?: (
    brightness: number | null,
    contrast: number | null,
  ) => void;
  private onStats?: (s: PipelineStats) => void;

  private inFlight = 0;
  private maxQueueDepth = 0;
  private backpressureEvents = 0;
  private nextWriteIndex = 0;
  private ready = new Map<number, ReadyFrame>();
  private writing = false;
  private closed = false;

  constructor(opts: FramePipelineOptions) {
    this.store = opts.store;
    this.encoder = opts.encoder;
    this.timings = opts.timings;
    this.onBackpressure = opts.onBackpressure;
    this.onLighting = opts.onLighting;
    this.onStats = opts.onStats;
  }

  getStats(): PipelineStats {
    return {
      queueDepth: this.inFlight,
      maxQueueDepth: this.maxQueueDepth,
      backpressureEvents: this.backpressureEvents,
      nextWriteIndex: this.nextWriteIndex,
    };
  }

  noteBackpressure(): void {
    this.backpressureEvents += 1;
    this.onBackpressure?.(this.inFlight);
    this.emitStats();
  }

  /**
   * Always accepts the frame. If the queue is full, crops are dropped
   * (cropsMissing: true) but the row is still written.
   */
  enqueue(job: PipelineJob): void {
    if (this.closed) {
      job.eyeRegion?.close();
      job.face?.close();
      return;
    }
    if (this.inFlight >= MAX_PIPELINE_QUEUE) {
      this.noteBackpressure();
      job.eyeRegion?.close();
      job.face?.close();
      job.eyeRegion = null;
      job.face = null;
      job.cropsMissing = true;
      job.row = { ...job.row, cropsMissing: true };
    }
    this.inFlight += 1;
    if (this.inFlight > this.maxQueueDepth) this.maxQueueDepth = this.inFlight;
    this.emitStats();
    void this.runEncode(job);
  }

  /** @deprecated use enqueue — always accepts */
  tryEnqueue(job: PipelineJob): boolean {
    this.enqueue(job);
    return true;
  }

  private emitStats(): void {
    this.onStats?.(this.getStats());
  }

  private async runEncode(job: PipelineJob): Promise<void> {
    try {
      let enc;
      if (job.eyeLeftData && job.eyeRightData && job.faceData) {
        enc = await this.encoder.encode(
          job.frameIndex,
          job.eyeLeftData,
          job.eyeRightData,
          job.faceData,
          0.9,
        );
      } else {
        enc = await this.encoder.encodeAndStore({
          frameIndex: job.frameIndex,
          landmarks: job.landmarks,
          eyeRegion: job.eyeRegion,
          face: job.face,
          offsetX: job.offsetX,
          offsetY: job.offsetY,
          sourceW: job.sourceW,
          sourceH: job.sourceH,
          cropsMissing: job.cropsMissing || job.row.cropsMissing,
          quality: 0.9,
        });
      }
      job.row.eyeBrightness = enc.eyeBrightness;
      job.row.eyeContrast = enc.eyeContrast;
      job.row.cropsMissing = enc.cropsMissing || job.row.cropsMissing;
      this.onLighting?.(enc.eyeBrightness, enc.eyeContrast);
      this.ready.set(job.frameIndex, {
        row: job.row,
        landmarks: job.landmarks,
        crops: {
          eyeLeft: enc.eyeLeft,
          eyeRight: enc.eyeRight,
          face: enc.face,
        },
        encodeMs: enc.encodeMs,
        storeMs: enc.storeMs,
        drawMs: job.drawMs,
        detectMs: job.detectMs,
        cropMs: job.cropMs,
        storedInWorker: enc.storedInWorker,
      });
      await this.flushOrdered();
    } catch (err) {
      console.warn("[pipeline] encode", err);
      job.eyeRegion?.close();
      job.face?.close();
      // Still record the frame as missing crops.
      job.row.cropsMissing = true;
      this.ready.set(job.frameIndex, {
        row: job.row,
        landmarks: job.landmarks,
        crops: {
          eyeLeft: new Uint8Array(0),
          eyeRight: new Uint8Array(0),
          face: new Uint8Array(0),
        },
        encodeMs: 0,
        storeMs: 0,
        drawMs: job.drawMs,
        detectMs: job.detectMs,
        cropMs: job.cropMs,
        storedInWorker: false,
      });
      await this.flushOrdered();
    }
  }

  private async flushOrdered(): Promise<void> {
    if (this.writing) return;
    this.writing = true;
    try {
      while (this.ready.has(this.nextWriteIndex)) {
        const frame = this.ready.get(this.nextWriteIndex)!;
        this.ready.delete(this.nextWriteIndex);
        const t0 = performance.now();
        if (frame.storedInWorker) {
          await this.store.appendFrameMeta(frame.row);
        } else {
          await this.store.appendFrame(
            frame.row,
            frame.landmarks,
            frame.crops,
          );
        }
        const metaMs = performance.now() - t0;
        const storeMs = frame.storedInWorker
          ? frame.storeMs
          : frame.storeMs + metaMs;
        this.timings.push({
          draw: frame.drawMs,
          detect: frame.detectMs,
          crop: frame.cropMs,
          encode: frame.encodeMs,
          store: storeMs,
        });
        this.nextWriteIndex += 1;
        this.inFlight = Math.max(0, this.inFlight - 1);
        this.emitStats();
      }
    } finally {
      this.writing = false;
      if (this.ready.has(this.nextWriteIndex)) {
        await this.flushOrdered();
      }
    }
  }

  async drain(timeoutMs = 120_000): Promise<void> {
    const start = performance.now();
    while (this.inFlight > 0 || this.ready.size > 0) {
      if (performance.now() - start > timeoutMs) {
        throw new Error(
          `pipeline drain timeout: inFlight=${this.inFlight} ready=${this.ready.size} next=${this.nextWriteIndex}`,
        );
      }
      await this.flushOrdered();
      await new Promise((r) => setTimeout(r, 10));
    }
  }

  close(): void {
    this.closed = true;
  }
}

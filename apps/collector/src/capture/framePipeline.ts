/**
 * Bounded async encode + ordered OPFS write queue (Task 06.0b).
 * Critical path never awaits encode/store.
 */

import type { CropEncodeClient } from "./encodeClient";
import type { FrameJsonlRow, SessionStore } from "../storage/sessionStore";
import type { StageTimingTracker } from "./stageTimings";

export const MAX_PIPELINE_QUEUE = 60;

export type PipelineJob = {
  frameIndex: number;
  row: FrameJsonlRow;
  landmarks: Array<{ x: number; y: number; z?: number }>;
  eyeLeft: ImageBitmap | null;
  eyeRight: ImageBitmap | null;
  face: ImageBitmap | null;
  /** ImageData fallback for tests (no bitmaps). */
  eyeLeftData?: ImageData | null;
  eyeRightData?: ImageData | null;
  faceData?: ImageData | null;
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
  drawMs: number;
  detectMs: number;
  cropMs: number;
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
  private onLighting?: (brightness: number | null, contrast: number | null) => void;
  private onStats?: (s: PipelineStats) => void;

  /** Jobs accepted but not yet written. */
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

  /** Log a backpressure event without enqueueing. */
  noteBackpressure(): void {
    this.backpressureEvents += 1;
    this.onBackpressure?.(this.inFlight);
    this.emitStats();
  }

  /** Returns false if queue is full (caller must log / skip frame). */
  tryEnqueue(job: PipelineJob): boolean {
    if (this.closed) return false;
    if (this.inFlight >= MAX_PIPELINE_QUEUE) {
      this.noteBackpressure();
      // Close bitmaps so we do not leak GPU memory on rejected frames.
      job.eyeLeft?.close();
      job.eyeRight?.close();
      job.face?.close();
      return false;
    }
    this.inFlight += 1;
    if (this.inFlight > this.maxQueueDepth) this.maxQueueDepth = this.inFlight;
    this.emitStats();
    void this.runEncode(job);
    return true;
  }

  private emitStats(): void {
    this.onStats?.(this.getStats());
  }

  private async runEncode(job: PipelineJob): Promise<void> {
    const t0 = performance.now();
    try {
      let enc;
      if (job.eyeLeft && job.eyeRight && job.face) {
        enc = await this.encoder.encodeBitmaps(
          job.frameIndex,
          job.eyeLeft,
          job.eyeRight,
          job.face,
          0.9,
        );
      } else if (job.eyeLeftData && job.eyeRightData && job.faceData) {
        enc = await this.encoder.encode(
          job.frameIndex,
          job.eyeLeftData,
          job.eyeRightData,
          job.faceData,
          0.9,
        );
      } else {
        enc = {
          frameIndex: job.frameIndex,
          eyeLeft: new Uint8Array(0),
          eyeRight: new Uint8Array(0),
          face: new Uint8Array(0),
          eyeBrightness: null,
          eyeContrast: null,
        };
      }
      const encodeMs = performance.now() - t0;
      job.row.eyeBrightness = enc.eyeBrightness;
      job.row.eyeContrast = enc.eyeContrast;
      this.onLighting?.(enc.eyeBrightness, enc.eyeContrast);
      this.ready.set(job.frameIndex, {
        row: job.row,
        landmarks: job.landmarks,
        crops: {
          eyeLeft: enc.eyeLeft,
          eyeRight: enc.eyeRight,
          face: enc.face,
        },
        encodeMs,
        drawMs: job.drawMs,
        detectMs: job.detectMs,
        cropMs: job.cropMs,
      });
      await this.flushOrdered();
    } catch (err) {
      console.warn("[pipeline] encode", err);
      job.eyeLeft?.close();
      job.eyeRight?.close();
      job.face?.close();
      this.inFlight = Math.max(0, this.inFlight - 1);
      this.emitStats();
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
        await this.store.appendFrame(frame.row, frame.landmarks, frame.crops);
        const storeMs = performance.now() - t0;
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
      // Another encode may have finished while we wrote.
      if (this.ready.has(this.nextWriteIndex)) {
        await this.flushOrdered();
      }
    }
  }

  /** Wait until every accepted frame is written (or timeout). */
  async drain(timeoutMs = 60_000): Promise<void> {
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

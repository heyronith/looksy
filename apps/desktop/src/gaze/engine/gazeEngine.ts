/**
 * GazeEngine — MediaPipe + WebEyeTrack + wet_refit, with per-stage timing.
 *
 * Frames/bitmaps stay in memory only; nothing is persisted except aggregate timings.
 */

import type { FaceLandmarkerResult } from "@mediapipe/tasks-vision";
import { FaceLandmarkerService } from "../../tracking/faceLandmarkerService";
import type { FaceFeaturesV1 } from "../../tracking/types";
import {
  applyAffine2x3Flat,
} from "../webEyeTrackSpikeRefit";
import { wetNormPogToPlaneNorm, type WetEngine } from "../webEyeTrackSpikeSession";
import {
  axisVisualAngleDegrees,
  type AngularGeometryContext,
} from "../physicalDisplayGeometry";
import type { PlaneBounds } from "../types";
import { mediapipeDetectSize } from "./landmarkScale";
import { StageTimingAccumulator } from "./timingStats";
import {
  DEFAULT_GAZE_ENGINE_CONFIG,
  type GazeEngineConfig,
  type GazeEnginePoint,
  type GazeEngineStatus,
  type MediaPipeDelegateUsed,
  type StageTimingMs,
} from "./types";
import { isWorkerSupported, type HostToWorker, type WorkerToHost } from "./workerProtocol";

export type GazeEngineOptions = {
  config?: Partial<GazeEngineConfig>;
  nowMs?: () => number;
  createWetEngine?: (maxPoints: number) => WetEngine | Promise<WetEngine>;
  /** Skip loading real models (vitest). */
  fakePipeline?: {
    process: (opts: {
      frameTimestampMs: number;
      fullWidth: number;
      fullHeight: number;
    }) => Promise<{
      planeNorm: { x: number; y: number };
      gazeState: "open" | "closed" | "no_face";
      timings: StageTimingMs;
      features: FaceFeaturesV1 | null;
      result: FaceLandmarkerResult | null;
    }>;
  };
};

async function defaultCreateWet(maxPoints: number): Promise<WetEngine> {
  const mod = await import("../../vendor/webeyetrack/WebEyeTrack");
  return new mod.default(maxPoints);
}

export class GazeEngine {
  private config: GazeEngineConfig;
  private readonly nowMs: () => number;
  private readonly createWetEngine: (
    maxPoints: number,
  ) => WetEngine | Promise<WetEngine>;
  private readonly fakePipeline: GazeEngineOptions["fakePipeline"];

  private landmarker: FaceLandmarkerService | null = null;
  private wet: WetEngine | null = null;
  private delegateUsed: MediaPipeDelegateUsed | null = null;
  private wetRefitMatrix: number[] | null = null;
  private angularCtx: AngularGeometryContext | null = null;
  private plane: PlaneBounds | null = null;

  private fullCanvas: HTMLCanvasElement | null = null;
  private fullCtx: CanvasRenderingContext2D | null = null;
  private detectCanvas: HTMLCanvasElement | null = null;
  private detectCtx: CanvasRenderingContext2D | null = null;

  private lastInferAt = 0;
  private busy = false;
  private readonly timings = new StageTimingAccumulator();
  private worker: Worker | null = null;
  private workerActive = false;
  private workerFailureReason: string | null = null;
  private disposed = false;
  private ready = false;

  private onPoint: ((point: GazeEnginePoint) => void) | null = null;

  constructor(options: GazeEngineOptions = {}) {
    this.config = { ...DEFAULT_GAZE_ENGINE_CONFIG, ...options.config };
    this.nowMs = options.nowMs ?? (() => performance.now());
    this.createWetEngine = options.createWetEngine ?? defaultCreateWet;
    this.fakePipeline = options.fakePipeline;
  }

  getConfig(): GazeEngineConfig {
    return { ...this.config };
  }

  setConfig(partial: Partial<GazeEngineConfig>): void {
    this.config = { ...this.config, ...partial };
  }

  setWetRefitMatrix(matrixFlat: number[] | null): void {
    this.wetRefitMatrix = matrixFlat;
  }

  setAngularGeometry(
    ctx: AngularGeometryContext | null,
    plane: PlaneBounds | null,
  ): void {
    this.angularCtx = ctx;
    this.plane = plane;
  }

  onGazePoint(cb: ((point: GazeEnginePoint) => void) | null): void {
    this.onPoint = cb;
  }

  getStatus(): GazeEngineStatus {
    return {
      ready: this.ready,
      delegateUsed: this.delegateUsed,
      workerActive: this.workerActive,
      workerFailureReason: this.workerFailureReason,
      config: this.getConfig(),
      timing: this.timings.snapshot(this.nowMs()),
    };
  }

  resetTiming(): void {
    this.timings.reset();
  }

  /**
   * Initialize MediaPipe (+ optional WET). Tries worker when configured; on failure
   * records the reason and continues on the main thread.
   */
  async init(): Promise<GazeEngineStatus> {
    if (this.disposed) throw new Error("GazeEngine disposed");
    this.workerFailureReason = null;
    this.workerActive = false;

    if (this.config.useWorker && !this.fakePipeline) {
      const support = isWorkerSupported();
      if (!support.ok) {
        this.workerFailureReason = support.reason;
      } else {
        try {
          await this.initWorker();
          this.workerActive = true;
          this.ready = true;
          return this.getStatus();
        } catch (err) {
          this.workerFailureReason =
            err instanceof Error ? err.message : String(err);
          await this.teardownWorker();
        }
      }
    }

    if (this.fakePipeline) {
      this.delegateUsed = this.config.delegate === "GPU" ? "GPU" : "CPU";
      // Exercise GPU→CPU fallback for tests when preferred GPU but fake says fall back.
      if (this.config.delegate === "GPU" && (this as { forceCpuFallback?: boolean }).forceCpuFallback) {
        this.delegateUsed = "CPU";
      }
      this.ready = true;
      return this.getStatus();
    }

    this.landmarker = new FaceLandmarkerService();
    await this.landmarker.init({ delegate: this.config.delegate });
    this.delegateUsed = this.landmarker.getDelegateUsed();
    this.wet = await Promise.resolve(this.createWetEngine(9));
    await this.wet.initialize("/models/blazegaze/model.json");
    this.ready = true;
    return this.getStatus();
  }

  /** Test helper: simulate GPU preference falling back to CPU. */
  forceCpuFallbackForTests(): void {
    (this as { forceCpuFallback?: boolean }).forceCpuFallback = true;
  }

  private async initWorker(): Promise<void> {
    // Module worker — Vite resolves `?worker` at build time into a separate chunk.
    let WorkerCtor: new () => Worker;
    try {
      const mod = await import("./gazeEngine.worker?worker");
      WorkerCtor = mod.default;
    } catch (err) {
      throw new Error(
        `Failed to load gazeEngine module worker: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
    const worker = new WorkerCtor();
    this.worker = worker;
    const requestId = `init-${Math.random().toString(36).slice(2)}`;
    const result = await this.workerRequest<WorkerToHost>(worker, {
      type: "init",
      requestId,
      config: this.config,
      mediapipeWasmBase: "/mediapipe/wasm",
      faceLandmarkerModel: "/mediapipe/face_landmarker.task",
      blazeGazeModelPath: "/models/blazegaze/model.json",
    } satisfies HostToWorker);
    if (result.type !== "init_result" || !result.ok) {
      throw new Error(
        result.type === "init_result"
          ? (result.error ?? "worker init failed")
          : "unexpected worker response",
      );
    }
    this.delegateUsed = result.delegateUsed;
  }

  private workerRequest<T extends WorkerToHost>(
    worker: Worker,
    msg: HostToWorker,
    transfer?: Transferable[],
  ): Promise<T> {
    return new Promise((resolve, reject) => {
      const requestId =
        "requestId" in msg ? (msg as { requestId: string }).requestId : "";
      const onMessage = (ev: MessageEvent<WorkerToHost>) => {
        const data = ev.data;
        if (data.type === "fatal") {
          worker.removeEventListener("message", onMessage);
          reject(new Error(data.error));
          return;
        }
        if ("requestId" in data && data.requestId === requestId) {
          worker.removeEventListener("message", onMessage);
          resolve(data as T);
        }
      };
      worker.addEventListener("message", onMessage);
      worker.postMessage(msg, transfer ?? []);
    });
  }

  private async teardownWorker(): Promise<void> {
    if (!this.worker) return;
    try {
      const requestId = `dispose-${Math.random().toString(36).slice(2)}`;
      await this.workerRequest(this.worker, { type: "dispose", requestId });
    } catch {
      /* ignore */
    }
    this.worker.terminate();
    this.worker = null;
    this.workerActive = false;
  }

  /**
   * Process one camera frame. Honors inferenceIntervalMs; returns null when
   * throttled or busy (counts as a drop when a face was expected / busy).
   */
  async processVideoFrame(
    video: HTMLVideoElement,
    frameTimestampMs: number,
  ): Promise<GazeEnginePoint | null> {
    if (!this.ready || this.disposed) return null;
    const now = this.nowMs();
    if (now - this.lastInferAt < this.config.inferenceIntervalMs) {
      return null;
    }
    if (this.busy) {
      this.timings.noteDrop();
      return null;
    }
    this.lastInferAt = now;
    this.busy = true;
    try {
      const point = await this.processVideoFrameBody(video, frameTimestampMs);
      if (point) {
        this.timings.push(point.timings, point.emittedAtMs);
        this.onPoint?.(point);
      }
      return point;
    } finally {
      this.busy = false;
    }
  }

  private async processVideoFrameBody(
    video: HTMLVideoElement,
    frameTimestampMs: number,
  ): Promise<GazeEnginePoint | null> {
    const t0 = this.nowMs();
    const fullW = video.videoWidth;
    const fullH = video.videoHeight;
    if (!(fullW > 0 && fullH > 0) || video.readyState < 2) {
      return null;
    }

    if (this.fakePipeline) {
      const fake = await this.fakePipeline.process({
        frameTimestampMs,
        fullWidth: fullW,
        fullHeight: fullH,
      });
      return this.finishPoint({
        frameTimestampMs,
        planeNorm: fake.planeNorm,
        gazeState: fake.gazeState,
        timings: fake.timings,
        t0,
      });
    }

    if (this.workerActive && this.worker) {
      return this.processViaWorker(video, frameTimestampMs, t0);
    }

    const tGrab0 = this.nowMs();
    const full = this.ensureFullCanvas(fullW, fullH);
    full.ctx.drawImage(video, 0, 0, fullW, fullH);
    const imageData = full.ctx.getImageData(0, 0, fullW, fullH);
    const frameGrab = this.nowMs() - tGrab0;

    const detectSize = mediapipeDetectSize(
      fullW,
      fullH,
      this.config.mediapipeInput,
    );
    const tMp0 = this.nowMs();
    let detectSource: HTMLCanvasElement | OffscreenCanvas = full.canvas;
    if (
      detectSize.width !== fullW ||
      detectSize.height !== fullH
    ) {
      const det = this.ensureDetectCanvas(detectSize.width, detectSize.height);
      det.ctx.drawImage(video, 0, 0, detectSize.width, detectSize.height);
      detectSource = det.canvas;
    }
    if (!this.landmarker) throw new Error("landmarker missing");
    const detected = this.landmarker.detect(detectSource as HTMLCanvasElement, frameTimestampMs);
    const mediapipe = this.nowMs() - tMp0;

    if (!detected.result?.faceLandmarks?.[0]?.length) {
      const timings: StageTimingMs = {
        frameGrab,
        mediapipe,
        wet: 0,
        refit: 0,
        endToEnd: this.nowMs() - t0,
      };
      return this.finishPoint({
        frameTimestampMs,
        planeNorm: { x: 0.5, y: 0.5 },
        gazeState: "no_face",
        timings,
        t0,
      });
    }

    const tWet0 = this.nowMs();
    if (!this.wet) throw new Error("wet engine missing");
    // Eye patches always from full-res ImageData; landmarks are normalized 0–1.
    const wetResult = await this.wet.stepWithLandmarks(
      imageData,
      detected.result,
      frameTimestampMs,
    );
    const wet = this.nowMs() - tWet0;

    if (wetResult.gazeState !== "open") {
      const timings: StageTimingMs = {
        frameGrab,
        mediapipe,
        wet,
        refit: 0,
        endToEnd: this.nowMs() - t0,
      };
      return this.finishPoint({
        frameTimestampMs,
        planeNorm: wetNormPogToPlaneNorm(wetResult.normPogModel ?? wetResult.normPogRaw),
        gazeState: "closed",
        timings,
        t0,
      });
    }

    const planeNorm = wetNormPogToPlaneNorm(
      wetResult.normPogModel ?? wetResult.normPogRaw,
    );
    const tRefit0 = this.nowMs();
    const planeNormRefit = this.wetRefitMatrix
      ? applyAffine2x3Flat(this.wetRefitMatrix, planeNorm)
      : planeNorm;
    const refit = this.nowMs() - tRefit0;

    const timings: StageTimingMs = {
      frameGrab,
      mediapipe,
      wet,
      refit,
      endToEnd: this.nowMs() - t0,
    };
    return this.finishPoint({
      frameTimestampMs,
      planeNorm,
      planeNormRefit,
      gazeState: "open",
      timings,
      t0,
    });
  }

  private async processViaWorker(
    video: HTMLVideoElement,
    frameTimestampMs: number,
    t0: number,
  ): Promise<GazeEnginePoint | null> {
    const tGrab0 = this.nowMs();
    const bitmap = await createImageBitmap(video);
    const frameGrab = this.nowMs() - tGrab0;
    const requestId = `frame-${Math.random().toString(36).slice(2)}`;
    try {
      const result = await this.workerRequest<WorkerToHost>(
        this.worker!,
        {
          type: "frame",
          requestId,
          bitmap,
          frameTimestampMs,
          mediapipeInput: this.config.mediapipeInput,
          wetRefitMatrix: this.wetRefitMatrix,
        },
        [bitmap],
      );
      if (result.type !== "frame_result" || !result.ok || !result.point) {
        throw new Error(
          result.type === "frame_result"
            ? (result.error ?? "worker frame failed")
            : "unexpected worker frame response",
        );
      }
      // Merge host-side grab time into timings.
      const timings = {
        ...result.point.timings,
        frameGrab: result.point.timings.frameGrab + frameGrab,
        endToEnd: this.nowMs() - t0,
      };
      return {
        ...result.point,
        timings,
        emittedAtMs: this.nowMs(),
      };
    } catch (err) {
      // Worker path died mid-run — fall back to main for subsequent frames.
      this.workerFailureReason =
        err instanceof Error ? err.message : String(err);
      await this.teardownWorker();
      this.workerActive = false;
      if (!this.landmarker) {
        this.landmarker = new FaceLandmarkerService();
        await this.landmarker.init({ delegate: this.config.delegate });
        this.delegateUsed = this.landmarker.getDelegateUsed();
        this.wet = await Promise.resolve(this.createWetEngine(9));
        await this.wet.initialize("/models/blazegaze/model.json");
      }
      return this.processVideoFrameBody(video, frameTimestampMs);
    }
  }

  private finishPoint(opts: {
    frameTimestampMs: number;
    planeNorm: { x: number; y: number };
    planeNormRefit?: { x: number; y: number };
    gazeState: GazeEnginePoint["gazeState"];
    timings: StageTimingMs;
    t0: number;
  }): GazeEnginePoint {
    const planeNormRefit = opts.planeNormRefit ?? opts.planeNorm;
    const degrees = this.degreesFromNorm(planeNormRefit);
    return {
      frameTimestampMs: opts.frameTimestampMs,
      emittedAtMs: this.nowMs(),
      planeNorm: opts.planeNorm,
      planeNormRefit,
      degrees,
      gazeState: opts.gazeState,
      timings: {
        ...opts.timings,
        endToEnd: opts.timings.endToEnd || this.nowMs() - opts.t0,
      },
    };
  }

  private degreesFromNorm(p: { x: number; y: number }): {
    xDeg: number | null;
    yDeg: number | null;
  } {
    if (!this.angularCtx || !this.plane) return { xDeg: null, yDeg: null };
    const center = { x: 0.5, y: 0.5 };
    return {
      xDeg: axisVisualAngleDegrees({
        fromNorm: center,
        toNorm: p,
        axis: "x",
        plane: this.plane,
        ctx: this.angularCtx,
      }),
      yDeg: axisVisualAngleDegrees({
        fromNorm: center,
        toNorm: p,
        axis: "y",
        plane: this.plane,
        ctx: this.angularCtx,
      }),
    };
  }

  private ensureFullCanvas(
    w: number,
    h: number,
  ): {
    canvas: HTMLCanvasElement;
    ctx: CanvasRenderingContext2D;
  } {
    if (!this.fullCanvas || !(this.fullCanvas instanceof HTMLCanvasElement)) {
      this.fullCanvas = document.createElement("canvas");
      this.fullCtx = null;
    }
    const canvas = this.fullCanvas;
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    if (!this.fullCtx) {
      this.fullCtx = canvas.getContext("2d", { willReadFrequently: true });
    }
    if (!this.fullCtx) throw new Error("2d context unavailable");
    return { canvas, ctx: this.fullCtx };
  }

  private ensureDetectCanvas(
    w: number,
    h: number,
  ): {
    canvas: HTMLCanvasElement;
    ctx: CanvasRenderingContext2D;
  } {
    if (!this.detectCanvas || !(this.detectCanvas instanceof HTMLCanvasElement)) {
      this.detectCanvas = document.createElement("canvas");
      this.detectCtx = null;
    }
    const canvas = this.detectCanvas;
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    if (!this.detectCtx) {
      this.detectCtx = canvas.getContext("2d", { willReadFrequently: true });
    }
    if (!this.detectCtx) throw new Error("2d context unavailable");
    return { canvas, ctx: this.detectCtx };
  }

  /** Expose WetEngine for spike session adapt/calib (same instance). */
  getWetEngine(): WetEngine | null {
    return this.wet;
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    this.ready = false;
    this.onPoint = null;
    await this.teardownWorker();
    this.wet?.dispose();
    this.wet = null;
    await this.landmarker?.close();
    this.landmarker = null;
    this.fullCanvas = null;
    this.fullCtx = null;
    this.detectCanvas = null;
    this.detectCtx = null;
  }
}

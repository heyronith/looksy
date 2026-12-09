/**
 * GazeEngine — MediaPipe (main) + WebEyeTrack (+ optional module worker) + wet_refit.
 * Task 04.3a: crop-only readback; WET-only worker (no MediaPipe in worker).
 */

import type { FaceLandmarkerResult } from "@mediapipe/tasks-vision";
import { FaceLandmarkerService } from "../../tracking/faceLandmarkerService";
import type { FaceFeaturesV1 } from "../../tracking/types";
import { applyAffine2x3Flat } from "../webEyeTrackSpikeRefit";
import { wetNormPogToPlaneNorm, type WetEngine } from "../webEyeTrackSpikeSession";
import {
  axisVisualAngleDegrees,
  type AngularGeometryContext,
} from "../physicalDisplayGeometry";
import type { PlaneBounds } from "../types";
import { computeEyeRegionCropBox } from "./eyeCrop";
import { mediapipeDetectSize } from "./landmarkScale";
import { StageTimingAccumulator } from "./timingStats";
import {
  DEFAULT_GAZE_ENGINE_CONFIG,
  type GazeEngineConfig,
  type GazeEnginePoint,
  type GazeEngineStatus,
  type GazeEngineWetDiagnostics,
  type MediaPipeDelegateUsed,
  type StageTimingMs,
  type VideoPumpKind,
} from "./types";

/** Frame identity for duplicate suppression (Task 04.3c). */
type FrameIdentity =
  | { kind: "presented"; n: number }
  | { kind: "time"; t: number };

function sameFrameIdentity(a: FrameIdentity | null, b: FrameIdentity): boolean {
  if (!a || a.kind !== b.kind) return false;
  if (a.kind === "presented" && b.kind === "presented") return a.n === b.n;
  if (a.kind === "time" && b.kind === "time") return a.t === b.t;
  return false;
}

export type VideoPumpHandle = {
  stop: () => void;
  pump: VideoPumpKind;
};
import {
  isWetWorkerSupported,
  type HostToWorker,
  type SerializedFaceResult,
  type WorkerToHost,
} from "./workerProtocol";

export type GazeEngineOptions = {
  config?: Partial<GazeEngineConfig>;
  nowMs?: () => number;
  createWetEngine?: (maxPoints: number) => WetEngine | Promise<WetEngine>;
  fakePipeline?: {
    process: (opts: {
      frameTimestampMs: number;
      fullWidth: number;
      fullHeight: number;
      config: GazeEngineConfig;
    }) => Promise<{
      planeNorm: { x: number; y: number };
      gazeState: "open" | "closed" | "no_face";
      timings: StageTimingMs;
      features?: FaceFeaturesV1 | null;
      wet?: GazeEngineWetDiagnostics;
    }>;
    adapt?: (args: {
      eyePatches: ImageData[];
      headVectors: number[][];
      faceOrigins3D: number[][];
      targets: number[][];
    }) => Promise<void>;
  };
};

async function defaultCreateWet(maxPoints: number): Promise<WetEngine> {
  const mod = await import("../../vendor/webeyetrack/WebEyeTrack");
  return new mod.default(maxPoints);
}

function serializeFace(result: FaceLandmarkerResult): SerializedFaceResult {
  const faceLandmarks = (result.faceLandmarks ?? []).map((ring) =>
    ring.map((p) => ({ x: p.x, y: p.y, z: p.z })),
  );
  const facialTransformationMatrixes = (
    result.facialTransformationMatrixes ?? []
  ).map((m) => ({
    rows: m.rows,
    columns: m.columns,
    data: Array.from(m.data),
  }));
  const faceBlendshapes = (result.faceBlendshapes ?? []).map((b) => ({
    categories: (b.categories ?? []).map((c) => ({
      categoryName: c.categoryName,
      score: c.score,
    })),
  }));
  return { faceLandmarks, facialTransformationMatrixes, faceBlendshapes };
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

  private lastInferAt = Number.NEGATIVE_INFINITY;
  /** Last camera frame identity accepted as unique (presentedFrames or currentTime). */
  private lastFrameIdentity: FrameIdentity | null = null;
  /** Main-thread MP+pipeline gate (non-worker). */
  private busy = false;
  /** At most one WET worker step in flight. */
  private wetWorkerInFlight = false;
  private readonly timings = new StageTimingAccumulator();
  private worker: Worker | null = null;
  private workerActive = false;
  private workerFailureReason: string | null = null;
  private disposed = false;
  private ready = false;
  private forceCpuFallback = false;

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
    this.lastFrameIdentity = null;
  }

  forceCpuFallbackForTests(): void {
    this.forceCpuFallback = true;
  }

  /**
   * Init MediaPipe on main thread. Optionally init WET module worker; on failure
   * keep WET on main and record the reason.
   */
  async init(): Promise<GazeEngineStatus> {
    if (this.disposed) throw new Error("GazeEngine disposed");
    this.workerFailureReason = null;
    this.workerActive = false;

    if (this.fakePipeline) {
      this.delegateUsed =
        this.config.delegate === "GPU" && !this.forceCpuFallback ? "GPU" : "CPU";
      this.ready = true;
      return this.getStatus();
    }

    this.landmarker = new FaceLandmarkerService();
    await this.landmarker.init({ delegate: this.config.delegate });
    this.delegateUsed = this.landmarker.getDelegateUsed();

    if (this.config.useWetWorker) {
      const support = isWetWorkerSupported();
      if (!support.ok) {
        this.workerFailureReason = support.reason;
      } else {
        try {
          await this.initWetWorker();
          this.workerActive = true;
        } catch (err) {
          this.workerFailureReason =
            err instanceof Error ? err.message : String(err);
          await this.teardownWorker();
        }
      }
    }

    if (!this.workerActive) {
      this.wet = await Promise.resolve(this.createWetEngine(9));
      await this.wet.initialize("/models/blazegaze/model.json");
    }

    this.ready = true;
    return this.getStatus();
  }

  private async initWetWorker(): Promise<void> {
    const mod = await import("./gazeEngine.worker?worker");
    const worker = new mod.default();
    this.worker = worker;
    const requestId = `init-${Math.random().toString(36).slice(2)}`;
    const result = await this.workerRequest<WorkerToHost>(worker, {
      type: "init",
      requestId,
      blazeGazeModelPath: "/models/blazegaze/model.json",
    });
    if (result.type !== "init_result" || !result.ok) {
      throw new Error(
        result.type === "init_result"
          ? (result.error ?? "WET worker init failed")
          : "unexpected worker response",
      );
    }
  }

  private workerRequest<T extends WorkerToHost>(
    worker: Worker,
    msg: HostToWorker,
    transfer?: Transferable[],
  ): Promise<T> {
    return new Promise((resolve, reject) => {
      const requestId = "requestId" in msg ? msg.requestId : "";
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
    this.wetWorkerInFlight = false;
  }

  /** Forward adapt to main WET or worker (for quick-check calibration). */
  async adapt(
    eyePatches: ImageData[],
    headVectors: number[][],
    faceOrigins3D: number[][],
    targets: number[][],
  ): Promise<void> {
    if (this.fakePipeline?.adapt) {
      await this.fakePipeline.adapt({
        eyePatches,
        headVectors,
        faceOrigins3D,
        targets,
      });
      return;
    }
    if (this.workerActive && this.worker) {
      const patches = eyePatches.map((p) => {
        const buf = p.data.buffer.slice(
          p.data.byteOffset,
          p.data.byteOffset + p.data.byteLength,
        );
        return { pixels: buf, width: p.width, height: p.height };
      });
      const transfer = patches.map((p) => p.pixels);
      const requestId = `adapt-${Math.random().toString(36).slice(2)}`;
      const res = await this.workerRequest<WorkerToHost>(
        this.worker,
        {
          type: "adapt",
          requestId,
          patches,
          headVectors,
          faceOrigins3D,
          targets,
        },
        transfer,
      );
      if (res.type !== "adapt_result" || !res.ok) {
        throw new Error(
          res.type === "adapt_result" ? (res.error ?? "adapt failed") : "adapt failed",
        );
      }
      return;
    }
    if (!this.wet) throw new Error("WET engine missing");
    await this.wet.adapt(eyePatches, headVectors, faceOrigins3D, targets);
  }

  /**
   * Process one camera frame.
   *
   * - Skips repeated camera frame identities (`presentedFrames` when provided,
   *   else `video.currentTime`) as `droppedDuplicate`.
   * - `fromRvfc: true` (requestVideoFrameCallback): no time throttle — every
   *   newly delivered unique frame is eligible; only the in-flight / busy guard drops.
   * - otherwise: soft throttle at `inferenceIntervalMs - 8` so 30–33 ms gaps
   *   at a 33 ms setting are accepted (keeps 15 Hz / 66 ms usable too).
   */
  async processVideoFrame(
    video: HTMLVideoElement,
    frameTimestampMs: number,
    opts?: { fromRvfc?: boolean; presentedFrames?: number | null },
  ): Promise<GazeEnginePoint | null> {
    if (!this.ready || this.disposed) return null;
    const now = this.nowMs();

    const identity: FrameIdentity =
      typeof opts?.presentedFrames === "number"
        ? { kind: "presented", n: opts.presentedFrames }
        : { kind: "time", t: video.currentTime };
    if (sameFrameIdentity(this.lastFrameIdentity, identity)) {
      this.timings.noteDuplicateDrop();
      return null;
    }
    this.lastFrameIdentity = identity;
    this.timings.noteUniqueCameraFrame(now);

    if (!opts?.fromRvfc) {
      const throttleMs = Math.max(1, this.config.inferenceIntervalMs - 8);
      if (now - this.lastInferAt < throttleMs) {
        return null;
      }
    }

    // Worker path: drop if WET worker already has a frame.
    if (this.workerActive && this.wetWorkerInFlight) {
      this.timings.noteBusyDrop();
      return null;
    }

    if (!this.workerActive && this.busy) {
      this.timings.noteDrop();
      return null;
    }

    this.lastInferAt = now;
    if (this.workerActive) {
      this.wetWorkerInFlight = true;
    } else {
      this.busy = true;
    }

    let point: GazeEnginePoint | null = null;
    try {
      point = await this.processVideoFrameBody(video, frameTimestampMs);
      if (point) {
        this.timings.push(point.timings, point.emittedAtMs);
      }
      return point;
    } finally {
      // Release before onPoint so listener work (lighting / UI) cannot hold the
      // one-in-flight guard and starve the next camera frame (Task 05.6e).
      this.busy = false;
      this.wetWorkerInFlight = false;
      if (point) this.onPoint?.(point);
    }
  }

  /**
   * Prefer requestVideoFrameCallback: process every newly presented frame with
   * only the one-in-flight + duplicate guards. Falls back to rAF + soft throttle
   * (repeat check via `video.currentTime`).
   *
   * RVFC timestamps use the callback's `now` (performance.now clock), not mediaTime,
   * so MediaPipe stays on one clock.
   */
  startVideoPump(
    video: HTMLVideoElement,
    onPoint?: (point: GazeEnginePoint | null) => void,
  ): VideoPumpHandle {
    type VideoWithRvfc = HTMLVideoElement & {
      requestVideoFrameCallback?: (
        cb: (
          now: number,
          meta: { mediaTime?: number; presentedFrames?: number },
        ) => void,
      ) => number;
      cancelVideoFrameCallback?: (handle: number) => void;
    };
    const v = video as VideoWithRvfc;
    let stopped = false;
    let rvfcHandle: number | null = null;
    let rafHandle = 0;

    if (typeof v.requestVideoFrameCallback === "function") {
      const pump = (
        now: number,
        meta: { mediaTime?: number; presentedFrames?: number },
      ) => {
        if (stopped) return;
        const presented =
          typeof meta.presentedFrames === "number" ? meta.presentedFrames : null;
        void this.processVideoFrame(video, now, {
          fromRvfc: true,
          presentedFrames: presented,
        }).then((p) => {
          onPoint?.(p);
        });
        rvfcHandle = v.requestVideoFrameCallback!(pump);
      };
      rvfcHandle = v.requestVideoFrameCallback(pump);
      return {
        pump: "rvfc",
        stop: () => {
          stopped = true;
          if (
            rvfcHandle != null &&
            typeof v.cancelVideoFrameCallback === "function"
          ) {
            v.cancelVideoFrameCallback(rvfcHandle);
          }
        },
      };
    }

    const rafPump = () => {
      if (stopped) return;
      void this.processVideoFrame(video, this.nowMs()).then((p) => onPoint?.(p));
      rafHandle = requestAnimationFrame(rafPump);
    };
    rafHandle = requestAnimationFrame(rafPump);
    return {
      pump: "raf",
      stop: () => {
        stopped = true;
        cancelAnimationFrame(rafHandle);
      },
    };
  }

  private async processVideoFrameBody(
    video: HTMLVideoElement,
    frameTimestampMs: number,
  ): Promise<GazeEnginePoint | null> {
    const t0 = this.nowMs();
    const fullW = video.videoWidth;
    const fullH = video.videoHeight;
    if (!(fullW > 0 && fullH > 0) || video.readyState < 2) return null;

    if (this.fakePipeline) {
      const fake = await this.fakePipeline.process({
        frameTimestampMs,
        fullWidth: fullW,
        fullHeight: fullH,
        config: this.config,
      });
      return this.finishPoint({
        frameTimestampMs,
        planeNorm: fake.planeNorm,
        gazeState: fake.gazeState,
        timings: fake.timings,
        t0,
        wet: fake.wet,
        features: fake.features ?? null,
      });
    }

    // --- MediaPipe on main (always) ---
    const detectSize = mediapipeDetectSize(
      fullW,
      fullH,
      this.config.mediapipeInput,
    );
    const tMp0 = this.nowMs();
    let detectSource: HTMLCanvasElement;
    if (detectSize.width !== fullW || detectSize.height !== fullH) {
      const det = this.ensureDetectCanvas(detectSize.width, detectSize.height);
      det.ctx.drawImage(video, 0, 0, detectSize.width, detectSize.height);
      detectSource = det.canvas;
    } else {
      const full = this.ensureFullCanvas(fullW, fullH);
      full.ctx.drawImage(video, 0, 0, fullW, fullH);
      detectSource = full.canvas;
    }
    if (!this.landmarker) throw new Error("landmarker missing");
    const detected = this.landmarker.detect(detectSource, frameTimestampMs);
    const mediapipe = this.nowMs() - tMp0;

    if (!detected.result?.faceLandmarks?.[0]?.length) {
      return this.finishPoint({
        frameTimestampMs,
        planeNorm: { x: 0.5, y: 0.5 },
        gazeState: "no_face",
        timings: {
          frameGrab: 0,
          mediapipe,
          wet: 0,
          refit: 0,
          endToEnd: this.nowMs() - t0,
        },
        t0,
        features: detected.features,
      });
    }

    // --- Frame grab: crop-only or full ---
    const tGrab0 = this.nowMs();
    const full = this.ensureFullCanvas(fullW, fullH);
    // Ensure pixels present (may already be drawn when detect used full canvas).
    if (detectSource !== full.canvas) {
      full.ctx.drawImage(video, 0, 0, fullW, fullH);
    }

    let wetFrame: ImageData;
    let geometry: {
      fullWidth: number;
      fullHeight: number;
      offsetX: number;
      offsetY: number;
    };

    if (this.config.cropReadback) {
      const box = computeEyeRegionCropBox(
        detected.result.faceLandmarks[0],
        fullW,
        fullH,
      );
      if (box.width < 8 || box.height < 8) {
        wetFrame = full.ctx.getImageData(0, 0, fullW, fullH);
        geometry = {
          fullWidth: fullW,
          fullHeight: fullH,
          offsetX: 0,
          offsetY: 0,
        };
      } else {
        wetFrame = full.ctx.getImageData(box.x0, box.y0, box.width, box.height);
        geometry = {
          fullWidth: fullW,
          fullHeight: fullH,
          offsetX: box.x0,
          offsetY: box.y0,
        };
      }
    } else {
      wetFrame = full.ctx.getImageData(0, 0, fullW, fullH);
      geometry = {
        fullWidth: fullW,
        fullHeight: fullH,
        offsetX: 0,
        offsetY: 0,
      };
    }
    const frameGrab = this.nowMs() - tGrab0;

    if (this.workerActive && this.worker) {
      return this.stepViaWetWorker({
        wetFrame,
        geometry,
        result: detected.result,
        features: detected.features,
        frameTimestampMs,
        frameGrab,
        mediapipe,
        t0,
      });
    }

    const tWet0 = this.nowMs();
    if (!this.wet) throw new Error("wet engine missing");
    const wetResult = await this.wet.stepWithLandmarks(
      wetFrame,
      detected.result,
      frameTimestampMs,
      geometry,
    );
    const wet = this.nowMs() - tWet0;

    return this.pointFromWetResult({
      wetResult,
      frameTimestampMs,
      frameGrab,
      mediapipe,
      wet,
      t0,
      features: detected.features,
    });
  }

  private async stepViaWetWorker(opts: {
    wetFrame: ImageData;
    geometry: {
      fullWidth: number;
      fullHeight: number;
      offsetX: number;
      offsetY: number;
    };
    result: FaceLandmarkerResult;
    features: FaceFeaturesV1 | null;
    frameTimestampMs: number;
    frameGrab: number;
    mediapipe: number;
    t0: number;
  }): Promise<GazeEnginePoint | null> {
    const pixels = opts.wetFrame.data.buffer.slice(
      opts.wetFrame.data.byteOffset,
      opts.wetFrame.data.byteOffset + opts.wetFrame.data.byteLength,
    );
    // After slice the view still works; transferring `pixels` detaches that copy.
    const requestId = `step-${Math.random().toString(36).slice(2)}`;
    try {
      const res = await this.workerRequest<WorkerToHost>(
        this.worker!,
        {
          type: "step",
          requestId,
          pixels,
          cropWidth: opts.wetFrame.width,
          cropHeight: opts.wetFrame.height,
          offsetX: opts.geometry.offsetX,
          offsetY: opts.geometry.offsetY,
          fullWidth: opts.geometry.fullWidth,
          fullHeight: opts.geometry.fullHeight,
          frameTimestampMs: opts.frameTimestampMs,
          face: serializeFace(opts.result),
          wetRefitMatrix: this.wetRefitMatrix,
        },
        [pixels],
      );
      if (res.type !== "step_result" || !res.ok || !res.point) {
        throw new Error(
          res.type === "step_result" ? (res.error ?? "WET step failed") : "WET step failed",
        );
      }

      let wet: GazeEngineWetDiagnostics | undefined;
      if (res.wetCompact) {
        let eyePatch = new ImageData(1, 1);
        if (
          res.eyePatchPixels &&
          res.wetCompact.eyePatchWidth &&
          res.wetCompact.eyePatchHeight
        ) {
          eyePatch = new ImageData(
            new Uint8ClampedArray(res.eyePatchPixels),
            res.wetCompact.eyePatchWidth,
            res.wetCompact.eyePatchHeight,
          );
        }
        wet = {
          normPogModel: res.wetCompact.normPogModel,
          normPogRaw: res.wetCompact.normPogRaw,
          normPogKalman: res.wetCompact.normPogKalman,
          eyePatch,
          headVector: res.wetCompact.headVector,
          faceOrigin3D: res.wetCompact.faceOrigin3D,
        };
      }

      const timings: StageTimingMs = {
        frameGrab: opts.frameGrab,
        mediapipe: opts.mediapipe,
        wet: res.point.timings.wet,
        refit: res.point.timings.refit,
        endToEnd: this.nowMs() - opts.t0,
      };
      return {
        ...res.point,
        timings,
        emittedAtMs: this.nowMs(),
        degrees: this.degreesFromNorm(res.point.planeNormRefit),
        wet,
        features: opts.features,
      };
    } catch (err) {
      this.workerFailureReason =
        err instanceof Error ? err.message : String(err);
      await this.teardownWorker();
      if (!this.wet) {
        this.wet = await Promise.resolve(this.createWetEngine(9));
        await this.wet.initialize("/models/blazegaze/model.json");
      }
      // Retry once on main with the same crop (pixels may be detached — redraw).
      const full = this.ensureFullCanvas(
        opts.geometry.fullWidth,
        opts.geometry.fullHeight,
      );
      // Caller already drew; re-read crop if needed.
      const wetFrame =
        opts.geometry.offsetX || opts.geometry.offsetY || this.config.cropReadback
          ? full.ctx.getImageData(
              opts.geometry.offsetX,
              opts.geometry.offsetY,
              opts.wetFrame.width,
              opts.wetFrame.height,
            )
          : full.ctx.getImageData(
              0,
              0,
              opts.geometry.fullWidth,
              opts.geometry.fullHeight,
            );
      const tWet0 = this.nowMs();
      const wetResult = await this.wet.stepWithLandmarks(
        wetFrame,
        opts.result,
        opts.frameTimestampMs,
        opts.geometry,
      );
      return this.pointFromWetResult({
        wetResult,
        frameTimestampMs: opts.frameTimestampMs,
        frameGrab: opts.frameGrab,
        mediapipe: opts.mediapipe,
        wet: this.nowMs() - tWet0,
        t0: opts.t0,
        features: opts.features,
      });
    }
  }

  private pointFromWetResult(opts: {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    wetResult: any;
    frameTimestampMs: number;
    frameGrab: number;
    mediapipe: number;
    wet: number;
    t0: number;
    features: FaceFeaturesV1 | null;
  }): GazeEnginePoint {
    const { wetResult } = opts;
    if (wetResult.gazeState !== "open") {
      const planeNorm = wetNormPogToPlaneNorm(
        wetResult.normPogModel ?? wetResult.normPogRaw,
      );
      return this.finishPoint({
        frameTimestampMs: opts.frameTimestampMs,
        planeNorm,
        gazeState: "closed",
        timings: {
          frameGrab: opts.frameGrab,
          mediapipe: opts.mediapipe,
          wet: opts.wet,
          refit: 0,
          endToEnd: this.nowMs() - opts.t0,
        },
        t0: opts.t0,
        features: opts.features,
        wet: {
          normPogModel: wetResult.normPogModel ?? wetResult.normPogRaw,
          normPogRaw: wetResult.normPogRaw,
          normPogKalman: wetResult.normPog,
          eyePatch: wetResult.eyePatch,
          headVector: wetResult.headVector,
          faceOrigin3D: wetResult.faceOrigin3D,
        },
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
    return this.finishPoint({
      frameTimestampMs: opts.frameTimestampMs,
      planeNorm,
      planeNormRefit,
      gazeState: "open",
      timings: {
        frameGrab: opts.frameGrab,
        mediapipe: opts.mediapipe,
        wet: opts.wet,
        refit,
        endToEnd: this.nowMs() - opts.t0,
      },
      t0: opts.t0,
      features: opts.features,
      wet: {
        normPogModel: wetResult.normPogModel ?? wetResult.normPogRaw,
        normPogRaw: wetResult.normPogRaw,
        normPogKalman: wetResult.normPog,
        eyePatch: wetResult.eyePatch,
        headVector: wetResult.headVector,
        faceOrigin3D: wetResult.faceOrigin3D,
      },
    });
  }

  private finishPoint(opts: {
    frameTimestampMs: number;
    planeNorm: { x: number; y: number };
    planeNormRefit?: { x: number; y: number };
    gazeState: GazeEnginePoint["gazeState"];
    timings: StageTimingMs;
    t0: number;
    wet?: GazeEngineWetDiagnostics;
    features?: FaceFeaturesV1 | null;
  }): GazeEnginePoint {
    const planeNormRefit = opts.planeNormRefit ?? opts.planeNorm;
    return {
      frameTimestampMs: opts.frameTimestampMs,
      emittedAtMs: this.nowMs(),
      planeNorm: opts.planeNorm,
      planeNormRefit,
      degrees: this.degreesFromNorm(planeNormRefit),
      gazeState: opts.gazeState,
      timings: {
        ...opts.timings,
        endToEnd: opts.timings.endToEnd || this.nowMs() - opts.t0,
      },
      wet: opts.wet,
      features: opts.features,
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
  ): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
    if (!this.fullCanvas) {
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
  ): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
    if (!this.detectCanvas) {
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

  getWetEngine(): WetEngine | null {
    return this.wet;
  }

  /** Test helper: whether a WET worker step is currently in flight. */
  isWetWorkerInFlight(): boolean {
    return this.wetWorkerInFlight;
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

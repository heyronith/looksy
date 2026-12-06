/**
 * WebEyeTrack-only MODULE worker (Task 04.3a).
 * No MediaPipe / tasks-vision — avoids importScripts in module workers.
 */

/// <reference lib="webworker" />

import type { FaceLandmarkerResult } from "@mediapipe/tasks-vision";
import type {
  HostToWorker,
  WorkerToHost,
  WetWorkerStepRequest,
} from "./workerProtocol";
import { applyAffine2x3Flat } from "../webEyeTrackSpikeRefit";

declare const self: DedicatedWorkerGlobalScope;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let wet: any = null;

function post(msg: WorkerToHost, transfer?: Transferable[]): void {
  self.postMessage(msg, transfer ?? []);
}

function toFaceResult(face: WetWorkerStepRequest["face"]): FaceLandmarkerResult {
  return {
    faceLandmarks: face.faceLandmarks,
    facialTransformationMatrixes: face.facialTransformationMatrixes,
    faceBlendshapes: face.faceBlendshapes ?? [],
  } as FaceLandmarkerResult;
}

async function handleInit(
  msg: Extract<HostToWorker, { type: "init" }>,
): Promise<void> {
  try {
    if (typeof OffscreenCanvas === "undefined") {
      throw new Error("OffscreenCanvas missing inside WET worker");
    }
    const wetMod = await import("../../vendor/webeyetrack/WebEyeTrack");
    wet = new wetMod.default(9);
    await wet.initialize(msg.blazeGazeModelPath);
    post({
      type: "init_result",
      requestId: msg.requestId,
      ok: true,
      backend: wet.backend,
      error: null,
    });
  } catch (err) {
    wet?.dispose?.();
    wet = null;
    post({
      type: "init_result",
      requestId: msg.requestId,
      ok: false,
      backend: null,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

async function handleStep(msg: WetWorkerStepRequest): Promise<void> {
  const t0 = performance.now();
  try {
    if (!wet) throw new Error("WET worker not initialized");
    const tWet0 = performance.now();
    const imageData = new ImageData(
      new Uint8ClampedArray(msg.pixels),
      msg.cropWidth,
      msg.cropHeight,
    );
    const result = toFaceResult(msg.face);
    const wetResult = await wet.stepWithLandmarks(
      imageData,
      result,
      msg.frameTimestampMs,
      {
        fullWidth: msg.fullWidth,
        fullHeight: msg.fullHeight,
        offsetX: msg.offsetX,
        offsetY: msg.offsetY,
      },
    );
    const wetMs = performance.now() - tWet0;

    const model = wetResult.normPogModel ?? wetResult.normPogRaw;
    const planeNorm = { x: model[0]! + 0.5, y: model[1]! + 0.5 };
    const tRefit0 = performance.now();
    const planeNormRefit = msg.wetRefitMatrix
      ? applyAffine2x3Flat(msg.wetRefitMatrix, planeNorm)
      : planeNorm;
    const refit = performance.now() - tRefit0;

    const gazeState =
      wetResult.gazeState === "open"
        ? "open"
        : wetResult.gazeState === "closed"
          ? "closed"
          : "closed";

    const patch = wetResult.eyePatch as ImageData | undefined;
    let eyePatchPixels: ArrayBuffer | undefined;
    let eyePatchWidth: number | undefined;
    let eyePatchHeight: number | undefined;
    const transfer: Transferable[] = [];
    if (patch?.data) {
      eyePatchPixels = patch.data.buffer.slice(
        patch.data.byteOffset,
        patch.data.byteOffset + patch.data.byteLength,
      );
      eyePatchWidth = patch.width;
      eyePatchHeight = patch.height;
      transfer.push(eyePatchPixels);
    }

    post(
      {
        type: "step_result",
        requestId: msg.requestId,
        ok: true,
        point: {
          frameTimestampMs: msg.frameTimestampMs,
          emittedAtMs: performance.now(),
          planeNorm,
          planeNormRefit,
          degrees: { xDeg: null, yDeg: null },
          gazeState,
          timings: {
            frameGrab: 0,
            mediapipe: 0,
            wet: wetMs,
            refit,
            endToEnd: performance.now() - t0,
          },
        },
        wetCompact: {
          normPogModel: wetResult.normPogModel ?? wetResult.normPogRaw,
          normPogRaw: wetResult.normPogRaw,
          normPogKalman: wetResult.normPog,
          headVector: wetResult.headVector,
          faceOrigin3D: wetResult.faceOrigin3D,
          eyePatchWidth,
          eyePatchHeight,
        },
        eyePatchPixels,
        timings: null,
        error: null,
      },
      transfer,
    );
  } catch (err) {
    post({
      type: "step_result",
      requestId: msg.requestId,
      ok: false,
      point: null,
      wetCompact: null,
      timings: null,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

async function handleAdapt(
  msg: Extract<HostToWorker, { type: "adapt" }>,
): Promise<void> {
  try {
    if (!wet) throw new Error("WET worker not initialized");
    const patches = msg.patches.map(
      (p) => new ImageData(new Uint8ClampedArray(p.pixels), p.width, p.height),
    );
    await wet.adapt(patches, msg.headVectors, msg.faceOrigins3D, msg.targets);
    post({ type: "adapt_result", requestId: msg.requestId, ok: true, error: null });
  } catch (err) {
    post({
      type: "adapt_result",
      requestId: msg.requestId,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

self.onmessage = (ev: MessageEvent<HostToWorker>) => {
  const msg = ev.data;
  if (msg.type === "init") void handleInit(msg);
  else if (msg.type === "step") void handleStep(msg);
  else if (msg.type === "adapt") void handleAdapt(msg);
  else if (msg.type === "dispose") {
    wet?.dispose?.();
    wet = null;
    post({ type: "dispose_result", requestId: msg.requestId, ok: true });
  }
};

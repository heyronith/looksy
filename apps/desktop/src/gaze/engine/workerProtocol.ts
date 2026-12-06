/**
 * WET-only module worker protocol (Task 04.3a).
 * MediaPipe stays on the main thread — no importScripts / tasks-vision in worker.
 */

import type { GazeEnginePoint, StageTimingMs } from "./types";

export type SerializedLandmark = { x: number; y: number; z?: number };

export type SerializedFaceResult = {
  faceLandmarks: SerializedLandmark[][];
  facialTransformationMatrixes: Array<{
    rows: number;
    columns: number;
    data: number[];
  }>;
  faceBlendshapes?: Array<{
    categories: Array<{ categoryName: string; score: number }>;
  }>;
};

export type WetWorkerInitRequest = {
  type: "init";
  requestId: string;
  blazeGazeModelPath: string;
};

export type WetWorkerInitResponse = {
  type: "init_result";
  requestId: string;
  ok: boolean;
  backend: "webgl" | "cpu" | null;
  error: string | null;
};

export type WetWorkerStepRequest = {
  type: "step";
  requestId: string;
  /** RGBA pixels (transferable). Detached after postMessage. */
  pixels: ArrayBuffer;
  cropWidth: number;
  cropHeight: number;
  offsetX: number;
  offsetY: number;
  fullWidth: number;
  fullHeight: number;
  frameTimestampMs: number;
  face: SerializedFaceResult;
  wetRefitMatrix: number[] | null;
};

export type WetWorkerStepResponse = {
  type: "step_result";
  requestId: string;
  ok: boolean;
  point: GazeEnginePoint | null;
  /** Compact wet fields; eyePatch transferred separately when present. */
  wetCompact: {
    normPogModel: number[];
    normPogRaw: number[];
    normPogKalman: number[];
    headVector: number[];
    faceOrigin3D: number[];
    eyePatchWidth?: number;
    eyePatchHeight?: number;
  } | null;
  /** Transferable RGBA for eyePatch (detached after post). */
  eyePatchPixels?: ArrayBuffer;
  timings: StageTimingMs | null;
  error: string | null;
};

export type WetWorkerAdaptRequest = {
  type: "adapt";
  requestId: string;
  /** Each patch: { pixels, width, height } */
  patches: Array<{ pixels: ArrayBuffer; width: number; height: number }>;
  headVectors: number[][];
  faceOrigins3D: number[][];
  targets: number[][];
};

export type WetWorkerAdaptResponse = {
  type: "adapt_result";
  requestId: string;
  ok: boolean;
  error: string | null;
};

export type WetWorkerDisposeRequest = { type: "dispose"; requestId: string };
export type WetWorkerDisposeResponse = {
  type: "dispose_result";
  requestId: string;
  ok: boolean;
};

export type WorkerToHost =
  | WetWorkerInitResponse
  | WetWorkerStepResponse
  | WetWorkerAdaptResponse
  | WetWorkerDisposeResponse
  | { type: "fatal"; error: string };

export type HostToWorker =
  | WetWorkerInitRequest
  | WetWorkerStepRequest
  | WetWorkerAdaptRequest
  | WetWorkerDisposeRequest;

/** @deprecated alias kept for tests that imported the old name */
export type HostToWorkerLegacy = HostToWorker;

export function isWetWorkerSupported(): { ok: boolean; reason: string | null } {
  if (typeof Worker === "undefined") {
    return { ok: false, reason: "Worker constructor unavailable in this WebView" };
  }
  if (typeof OffscreenCanvas === "undefined") {
    return {
      ok: false,
      reason: "OffscreenCanvas unavailable — required for TF.js webgl in a module worker",
    };
  }
  return { ok: true, reason: null };
}

/** Back-compat name used by earlier 04.3 UI. */
export function isWorkerSupported(): { ok: boolean; reason: string | null } {
  return isWetWorkerSupported();
}

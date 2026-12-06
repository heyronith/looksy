/** Message protocol between GazeEngine main thread and the module worker. */

import type {
  GazeEngineConfig,
  GazeEnginePoint,
  MediaPipeDelegateUsed,
  StageTimingMs,
} from "./types";

export type WorkerInitRequest = {
  type: "init";
  requestId: string;
  config: GazeEngineConfig;
  /** Absolute-ish model paths served from the same origin. */
  mediapipeWasmBase: string;
  faceLandmarkerModel: string;
  blazeGazeModelPath: string;
};

export type WorkerInitResponse = {
  type: "init_result";
  requestId: string;
  ok: boolean;
  delegateUsed: MediaPipeDelegateUsed | null;
  error: string | null;
};

export type WorkerFrameRequest = {
  type: "frame";
  requestId: string;
  /** Transferable ImageBitmap of the full-resolution camera frame. */
  bitmap: ImageBitmap;
  frameTimestampMs: number;
  mediapipeInput: GazeEngineConfig["mediapipeInput"];
  /** Optional wet_refit 2×3 row-major; null = identity. */
  wetRefitMatrix: number[] | null;
};

export type WorkerFrameResponse = {
  type: "frame_result";
  requestId: string;
  ok: boolean;
  point: GazeEnginePoint | null;
  timings: StageTimingMs | null;
  error: string | null;
};

export type WorkerDisposeRequest = { type: "dispose"; requestId: string };
export type WorkerDisposeResponse = {
  type: "dispose_result";
  requestId: string;
  ok: boolean;
};

export type WorkerToHost =
  | WorkerInitResponse
  | WorkerFrameResponse
  | WorkerDisposeResponse
  | { type: "fatal"; error: string };

export type HostToWorker = WorkerInitRequest | WorkerFrameRequest | WorkerDisposeRequest;

export function isWorkerSupported(): { ok: boolean; reason: string | null } {
  if (typeof Worker === "undefined") {
    return { ok: false, reason: "Worker constructor unavailable in this WebView" };
  }
  if (typeof OffscreenCanvas === "undefined") {
    return {
      ok: false,
      reason: "OffscreenCanvas unavailable — required for MediaPipe/TF.js in a worker",
    };
  }
  if (typeof createImageBitmap === "undefined") {
    return { ok: false, reason: "createImageBitmap unavailable for transferable frames" };
  }
  return { ok: true, reason: null };
}

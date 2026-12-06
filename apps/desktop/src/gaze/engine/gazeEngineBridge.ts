import type { FaceLandmarkerResult } from "@mediapipe/tasks-vision";
import type { GazeResult } from "../../vendor/webeyetrack/types";
import type { WetEngine } from "../webEyeTrackSpikeSession";
import type { GazeEngine } from "./gazeEngine";
import type { GazeEnginePoint } from "./types";

/** WetEngine facade that forwards adapt() to GazeEngine (quick-check). */
export function makeGazeEngineWetBridge(engine: GazeEngine): WetEngine {
  return {
    maxPoints: 9,
    backend: "webgl",
    async initialize() {
      /* GazeEngine already initialized */
    },
    async stepWithLandmarks(
      ..._args: [ImageData, FaceLandmarkerResult, number]
    ): Promise<GazeResult> {
      void _args;
      throw new Error(
        "GazeEngine bridge: use processVideoFrame + ingest precomputedWet",
      );
    },
    adapt(eyePatches, headVectors, faceOrigins3D, targets) {
      return engine.adapt(eyePatches, headVectors, faceOrigins3D, targets);
    },
    getAffineMatrixFlat() {
      return engine.getWetEngine()?.getAffineMatrixFlat?.() ?? null;
    },
    dispose() {
      /* owned by CalibrationPanel / GazeEngine.dispose */
    },
  };
}

export function gazeEnginePointToGazeResult(point: GazeEnginePoint): GazeResult | null {
  if (!point.wet) return null;
  const w = point.wet;
  return {
    facialLandmarks: [],
    faceRt: { rows: 0, columns: 0, data: [] },
    faceBlendshapes: [],
    eyePatch: w.eyePatch,
    headVector: w.headVector,
    faceOrigin3D: w.faceOrigin3D,
    metric_transform: { rows: 3, columns: 3, data: [1, 0, 0, 0, 1, 0, 0, 0, 1] },
    gazeState: point.gazeState === "open" ? "open" : "closed",
    normPogModel: w.normPogModel,
    normPogRaw: w.normPogRaw,
    normPog: w.normPogKalman,
    durations: {
      faceLandmarker: point.timings.mediapipe,
      prepareInput: point.timings.frameGrab,
      blazeGaze: point.timings.wet,
      kalmanFilter: 0,
      total: point.timings.endToEnd,
    },
    timestamp: point.frameTimestampMs,
  };
}

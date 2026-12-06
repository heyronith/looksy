/** Task 04.3 GazeEngine types — aggregate timings only; no frames/bitmaps. */

export type MediaPipeDelegatePreference = "CPU" | "GPU";
export type MediaPipeDelegateUsed = "CPU" | "GPU";

export type MediaPipeInputSize = "full" | "downscale_640x360";

export type GazeEngineConfig = {
  /** Min ms between inferences. Default 66 (current ~15 Hz). */
  inferenceIntervalMs: number;
  /** Preferred MediaPipe delegate; falls back to CPU if GPU init fails. */
  delegate: MediaPipeDelegatePreference;
  /** MediaPipe detect canvas size. Eye patches always crop from full-res. */
  mediapipeInput: MediaPipeInputSize;
  /** Run MediaPipe + TF.js in a module worker when possible. Default false. */
  useWorker: boolean;
};

export const DEFAULT_GAZE_ENGINE_CONFIG: GazeEngineConfig = {
  inferenceIntervalMs: 66,
  delegate: "CPU",
  mediapipeInput: "full",
  useWorker: false,
};

export type StageTimingMs = {
  frameGrab: number;
  mediapipe: number;
  wet: number;
  refit: number;
  endToEnd: number;
};

export type GazePointDegrees = {
  /** Horizontal visual angle from screen center (deg); null if geometry unsupported. */
  xDeg: number | null;
  /** Vertical visual angle from screen center (deg); null if geometry unsupported. */
  yDeg: number | null;
};

export type GazeEnginePoint = {
  /** Camera / source frame timestamp (ms). */
  frameTimestampMs: number;
  /** performance.now() when the point was emitted. */
  emittedAtMs: number;
  planeNorm: { x: number; y: number };
  /** After wet_refit when a matrix is set; else same as planeNorm. */
  planeNormRefit: { x: number; y: number };
  degrees: GazePointDegrees;
  gazeState: "open" | "closed" | "no_face";
  timings: StageTimingMs;
};

export type RollingStageStats = {
  medianMs: number | null;
  p95Ms: number | null;
  n: number;
};

export type GazeEngineTimingSnapshot = {
  frameGrab: RollingStageStats;
  mediapipe: RollingStageStats;
  wet: RollingStageStats;
  refit: RollingStageStats;
  endToEnd: RollingStageStats;
  effectiveOutputFps: number;
  droppedFrames: number;
  longTasksOver50ms: number;
};

export type GazeEngineStatus = {
  ready: boolean;
  delegateUsed: MediaPipeDelegateUsed | null;
  workerActive: boolean;
  workerFailureReason: string | null;
  config: GazeEngineConfig;
  timing: GazeEngineTimingSnapshot;
};

/** Aggregate-only benchmark row (no frames / landmarks / patches). */
export type EngineBenchmarkConfigId = "C0" | "C1" | "C2" | "C3" | "C4" | "C5";

export type EngineBenchmarkRow = {
  configId: EngineBenchmarkConfigId;
  label: string;
  config: GazeEngineConfig;
  delegateUsed: MediaPipeDelegateUsed | null;
  worker: boolean;
  workerFailureReason: string | null;
  durationMs: number;
  stages: {
    frameGrab: RollingStageStats;
    mediapipe: RollingStageStats;
    wet: RollingStageStats;
    refit: RollingStageStats;
  };
  endToEnd: RollingStageStats;
  effectiveOutputFps: number;
  droppedFrames: number;
  longTasksOver50ms: number;
  faceDetectedFraction: number;
  error: string | null;
};

export type EngineBenchmarkBundle = {
  schemaVersion: 1;
  task: "04.3";
  appGitSha: string;
  runStartedAtMs: number;
  runFinishedAtMs: number;
  rows: EngineBenchmarkRow[];
  /** Best main-thread config among C1–C4 by effective fps (face present). */
  bestMainConfigId: EngineBenchmarkConfigId | null;
};

/** Task 04.3 / 04.3a GazeEngine types — aggregate timings only; no frames/bitmaps. */

export type MediaPipeDelegatePreference = "CPU" | "GPU";
export type MediaPipeDelegateUsed = "CPU" | "GPU";

export type MediaPipeInputSize = "full" | "downscale_640x360";

export type GazeEngineConfig = {
  /** Min ms between inferences. Default 33 (C4 / ~30 Hz). */
  inferenceIntervalMs: number;
  /** Preferred MediaPipe delegate; falls back to CPU if GPU init fails. */
  delegate: MediaPipeDelegatePreference;
  /** MediaPipe detect canvas size. Eye patches always from full-res (or crop). */
  mediapipeInput: MediaPipeInputSize;
  /**
   * After MediaPipe, getImageData only the padded eye-region bbox (Task 04.3a).
   * Default false (full-frame readback).
   */
  cropReadback: boolean;
  /**
   * Run WebEyeTrack + refit in a MODULE worker (MediaPipe stays on main).
   * Default false.
   */
  useWetWorker: boolean;
};

/** Default matches C4 (Task 04.3e): 30 Hz, GPU, 640×360 MediaPipe, main thread. */
export const DEFAULT_GAZE_ENGINE_CONFIG: GazeEngineConfig = {
  inferenceIntervalMs: 33,
  delegate: "GPU",
  mediapipeInput: "downscale_640x360",
  cropReadback: false,
  useWetWorker: false,
};

export type StageTimingMs = {
  frameGrab: number;
  mediapipe: number;
  wet: number;
  refit: number;
  endToEnd: number;
};

export type GazePointDegrees = {
  xDeg: number | null;
  yDeg: number | null;
};

/** Transient wet diagnostics for spike/quick-check (never exported). */
export type GazeEngineWetDiagnostics = {
  normPogModel: number[];
  normPogRaw: number[];
  normPogKalman: number[];
  eyePatch: ImageData;
  headVector: number[];
  faceOrigin3D: number[];
};

export type GazeEnginePoint = {
  frameTimestampMs: number;
  emittedAtMs: number;
  planeNorm: { x: number; y: number };
  planeNormRefit: { x: number; y: number };
  degrees: GazePointDegrees;
  gazeState: "open" | "closed" | "no_face";
  timings: StageTimingMs;
  /** Present when WET ran; for adapt / wet_refit in quick-check. */
  wet?: GazeEngineWetDiagnostics;
  /** Features from MediaPipe (quick-check gate). */
  features?: import("../../tracking/types").FaceFeaturesV1 | null;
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
  droppedBusy: number;
  /** Same presentedFrames / currentTime seen again (not processed). */
  droppedDuplicate: number;
  /** Distinct camera frame identities observed. */
  uniqueCameraFrames: number;
  /** Unique camera frames delivered in the last ~1 s. */
  cameraFps: number;
  longTasksOver50ms: number;
};

export type VideoPumpKind = "rvfc" | "raf";

export type GazeEngineStatus = {
  ready: boolean;
  delegateUsed: MediaPipeDelegateUsed | null;
  workerActive: boolean;
  workerFailureReason: string | null;
  config: GazeEngineConfig;
  timing: GazeEngineTimingSnapshot;
};

export type EngineBenchmarkConfigId = "C4" | "C6" | "C7" | "C8";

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
  /** C7: frames dropped because the WET worker already had one in flight. */
  droppedBusy: number;
  droppedDuplicate: number;
  /** Video pump used for this run. */
  pump: VideoPumpKind;
  uniqueCameraFrames: number;
  /** Measured unique-camera fps over the last ~1 s of the run. */
  cameraFps: number;
  longTasksOver50ms: number;
  faceDetectedFraction: number;
  error: string | null;
  /** Target: fps >= 28 and e2e p95 <= 66 ms. */
  meetsTarget: boolean;
};

export type EngineBenchmarkBundle = {
  schemaVersion: 3;
  task: "04.3c";
  appGitSha: string;
  runStartedAtMs: number;
  runFinishedAtMs: number;
  rows: EngineBenchmarkRow[];
  target: { minEffectiveFps: number; maxEndToEndP95Ms: number };
};

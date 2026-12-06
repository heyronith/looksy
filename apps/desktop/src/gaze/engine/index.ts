export {
  DEFAULT_GAZE_ENGINE_CONFIG,
  type EngineBenchmarkBundle,
  type EngineBenchmarkConfigId,
  type EngineBenchmarkRow,
  type GazeEngineConfig,
  type GazeEnginePoint,
  type GazeEngineStatus,
  type GazeEngineWetDiagnostics,
  type MediaPipeDelegateUsed,
  type MediaPipeInputSize,
  type RollingStageStats,
  type StageTimingMs,
  type VideoPumpKind,
} from "./types";
export {
  GazeEngine,
  type GazeEngineOptions,
  type VideoPumpHandle,
} from "./gazeEngine";
export {
  landmarksToFullResBoundingBox,
  mediapipeDetectSize,
  normLandmarkToFullResPx,
} from "./landmarkScale";
export { computeEyeRegionCropBox, imageDataCrop } from "./eyeCrop";
export { StageTimingAccumulator, toRollingStats, medianOf } from "./timingStats";
export {
  BENCHMARK_RUN_MS,
  BENCHMARK_TARGET_MAX_E2E_P95_MS,
  BENCHMARK_TARGET_MIN_FPS,
  DEFAULT_ENGINE_CONFIG_ID,
  ENGINE_BENCHMARK_SUITE,
  QUICK_CHECK_ENGINE_CONFIGS,
} from "./benchmarkConfigs";
export { runEngineBenchmarkSuite, type BenchmarkProgress } from "./benchmarkRunner";
export {
  ENGINE_BENCHMARK_BANNED_TERM_SOURCE,
  buildEngineBenchmarkExport,
  defaultEngineBenchmarkFilename,
  engineBenchmarkExportJson,
  engineBenchmarkPassesAggregateGuard,
  type EngineBenchmarkExportV1,
} from "./engineBenchmarkExport";
export { isWorkerSupported, isWetWorkerSupported } from "./workerProtocol";
export {
  gazeEnginePointToGazeResult,
  makeGazeEngineWetBridge,
} from "./gazeEngineBridge";

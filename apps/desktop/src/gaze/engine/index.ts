export {
  DEFAULT_GAZE_ENGINE_CONFIG,
  type EngineBenchmarkBundle,
  type EngineBenchmarkConfigId,
  type EngineBenchmarkRow,
  type GazeEngineConfig,
  type GazeEnginePoint,
  type GazeEngineStatus,
  type MediaPipeDelegateUsed,
  type MediaPipeInputSize,
  type RollingStageStats,
  type StageTimingMs,
} from "./types";
export { GazeEngine, type GazeEngineOptions } from "./gazeEngine";
export {
  landmarksToFullResBoundingBox,
  mediapipeDetectSize,
  normLandmarkToFullResPx,
} from "./landmarkScale";
export { StageTimingAccumulator, toRollingStats, medianOf } from "./timingStats";
export {
  BENCHMARK_RUN_MS,
  ENGINE_BENCHMARK_SUITE,
  pickBestMainConfig,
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
export { isWorkerSupported } from "./workerProtocol";

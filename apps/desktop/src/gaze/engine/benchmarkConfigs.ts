import type { EngineBenchmarkConfigId, GazeEngineConfig } from "./types";

export type NamedEngineConfig = {
  id: EngineBenchmarkConfigId;
  label: string;
  config: GazeEngineConfig;
};

/** Task 04.3a suite: C4 reference → C6 crop → C7 crop+WET worker. */
export const ENGINE_BENCHMARK_SUITE: NamedEngineConfig[] = [
  {
    id: "C4",
    label: "C4 33 ms, GPU, 640×360, main (reference)",
    config: {
      inferenceIntervalMs: 33,
      delegate: "GPU",
      mediapipeInput: "downscale_640x360",
      cropReadback: false,
      useWetWorker: false,
    },
  },
  {
    id: "C6",
    label: "C6 C4 + crop-only readback",
    config: {
      inferenceIntervalMs: 33,
      delegate: "GPU",
      mediapipeInput: "downscale_640x360",
      cropReadback: true,
      useWetWorker: false,
    },
  },
  {
    id: "C7",
    label: "C7 C6 + WebEyeTrack worker pipeline",
    config: {
      inferenceIntervalMs: 33,
      delegate: "GPU",
      mediapipeInput: "downscale_640x360",
      cropReadback: true,
      useWetWorker: true,
    },
  },
];

/** Configs selectable for quick accuracy check (includes C4/C6/C7). */
export const QUICK_CHECK_ENGINE_CONFIGS = ENGINE_BENCHMARK_SUITE;

export const BENCHMARK_RUN_MS = 15_000;
export const BENCHMARK_TARGET_MIN_FPS = 28;
export const BENCHMARK_TARGET_MAX_E2E_P95_MS = 66;

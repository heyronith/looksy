import type { EngineBenchmarkConfigId, GazeEngineConfig } from "./types";
import { DEFAULT_GAZE_ENGINE_CONFIG } from "./types";

export type NamedEngineConfig = {
  id: EngineBenchmarkConfigId;
  label: string;
  config: GazeEngineConfig;
};

/** Fixed suite order for Task 04.3 (C5 filled after C1–C4). */
export const ENGINE_BENCHMARK_SUITE: NamedEngineConfig[] = [
  {
    id: "C0",
    label: "C0 current (66 ms, CPU, full, main)",
    config: {
      ...DEFAULT_GAZE_ENGINE_CONFIG,
      inferenceIntervalMs: 66,
      delegate: "CPU",
      mediapipeInput: "full",
      useWorker: false,
    },
  },
  {
    id: "C1",
    label: "C1 33 ms, CPU, full, main",
    config: {
      inferenceIntervalMs: 33,
      delegate: "CPU",
      mediapipeInput: "full",
      useWorker: false,
    },
  },
  {
    id: "C2",
    label: "C2 33 ms, CPU, 640×360, main",
    config: {
      inferenceIntervalMs: 33,
      delegate: "CPU",
      mediapipeInput: "downscale_640x360",
      useWorker: false,
    },
  },
  {
    id: "C3",
    label: "C3 33 ms, GPU, full, main",
    config: {
      inferenceIntervalMs: 33,
      delegate: "GPU",
      mediapipeInput: "full",
      useWorker: false,
    },
  },
  {
    id: "C4",
    label: "C4 33 ms, GPU, 640×360, main",
    config: {
      inferenceIntervalMs: 33,
      delegate: "GPU",
      mediapipeInput: "downscale_640x360",
      useWorker: false,
    },
  },
];

export const BENCHMARK_RUN_MS = 15_000;

/** Pick best of C1–C4 by effective output fps (then lower end-to-end median). */
export function pickBestMainConfig(
  rows: Array<{
    configId: EngineBenchmarkConfigId;
    config: GazeEngineConfig;
    effectiveOutputFps: number;
    endToEnd: { medianMs: number | null };
    error: string | null;
  }>,
): NamedEngineConfig {
  const candidates = rows.filter(
    (r) =>
      (r.configId === "C1" ||
        r.configId === "C2" ||
        r.configId === "C3" ||
        r.configId === "C4") &&
      !r.error,
  );
  candidates.sort((a, b) => {
    if (b.effectiveOutputFps !== a.effectiveOutputFps) {
      return b.effectiveOutputFps - a.effectiveOutputFps;
    }
    const am = a.endToEnd.medianMs ?? 1e9;
    const bm = b.endToEnd.medianMs ?? 1e9;
    return am - bm;
  });
  const best = candidates[0];
  if (!best) {
    return {
      id: "C5",
      label: "C5 worker (fallback C1)",
      config: { ...ENGINE_BENCHMARK_SUITE[1]!.config, useWorker: true },
    };
  }
  return {
    id: "C5",
    label: `C5 worker (best ${best.configId} settings)`,
    config: { ...best.config, useWorker: true },
  };
}

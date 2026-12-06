import type { EngineBenchmarkBundle } from "./types";

/** Banned biometric / frame payload terms for engine benchmark export. */
export const ENGINE_BENCHMARK_BANNED_TERM_SOURCE =
  "landmark|patch|image|pixel|tensor|frameData|left_iris|right_iris|face_landmarks|ImageData|bitmap";

export type EngineBenchmarkExportV1 = {
  schemaVersion: 1;
  exportedAtMs: number;
  privacy: {
    containsRawBiometric: false;
    containsPerFrameSeries: false;
    note: string;
  };
  experiment: EngineBenchmarkBundle;
};

export function buildEngineBenchmarkExport(options: {
  bundle: EngineBenchmarkBundle;
  nowMs?: number;
}): EngineBenchmarkExportV1 {
  return {
    schemaVersion: 1,
    exportedAtMs: options.nowMs ?? Date.now(),
    privacy: {
      containsRawBiometric: false,
      containsPerFrameSeries: false,
      note: "Aggregate-only engine stage timings and config metadata (Task 04.3).",
    },
    experiment: structuredClone(options.bundle),
  };
}

export function engineBenchmarkExportJson(payload: EngineBenchmarkExportV1): string {
  return `${JSON.stringify(payload)}\n`;
}

export function defaultEngineBenchmarkFilename(exportedAtMs: number): string {
  return `looksy-engine-benchmark-${exportedAtMs}.json`;
}

export function engineBenchmarkPassesAggregateGuard(json: string): boolean {
  return !new RegExp(ENGINE_BENCHMARK_BANNED_TERM_SOURCE, "i").test(json);
}

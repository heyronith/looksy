import { GazeEngine } from "./gazeEngine";
import {
  BENCHMARK_RUN_MS,
  ENGINE_BENCHMARK_SUITE,
  pickBestMainConfig,
  type NamedEngineConfig,
} from "./benchmarkConfigs";
import type {
  EngineBenchmarkBundle,
  EngineBenchmarkRow,
  GazeEnginePoint,
} from "./types";

export type BenchmarkProgress = {
  configId: string;
  label: string;
  phase: "init" | "running" | "done" | "error";
  elapsedMs: number;
  message: string;
};

export type RunEngineBenchmarkOptions = {
  video: HTMLVideoElement;
  durationMs?: number;
  appGitSha?: string;
  nowMs?: () => number;
  onProgress?: (p: BenchmarkProgress) => void;
  /** Injected for tests — replaces real GazeEngine. */
  createEngine?: (config: NamedEngineConfig["config"]) => GazeEngine;
  /** Yield between RAF ticks (tests). */
  waitMs?: (ms: number) => Promise<void>;
};

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function runOneConfig(options: {
  named: NamedEngineConfig;
  video: HTMLVideoElement;
  durationMs: number;
  nowMs: () => number;
  createEngine: (config: NamedEngineConfig["config"]) => GazeEngine;
  onProgress?: (p: BenchmarkProgress) => void;
  waitMs: (ms: number) => Promise<void>;
}): Promise<EngineBenchmarkRow> {
  const { named, video, durationMs, nowMs, createEngine, onProgress, waitMs } =
    options;
  onProgress?.({
    configId: named.id,
    label: named.label,
    phase: "init",
    elapsedMs: 0,
    message: `Initializing ${named.id}…`,
  });

  const engine = createEngine(named.config);
  let faceOpen = 0;
  let faceTotal = 0;
  try {
    const status = await engine.init();
    engine.resetTiming();
    const started = nowMs();
    const endAt = started + durationMs;

    onProgress?.({
      configId: named.id,
      label: named.label,
      phase: "running",
      elapsedMs: 0,
      message: `Running ${named.id} (${Math.round(durationMs / 1000)}s)…`,
    });

    while (nowMs() < endAt) {
      const point: GazeEnginePoint | null = await engine.processVideoFrame(
        video,
        nowMs(),
      );
      if (point) {
        faceTotal += 1;
        if (point.gazeState === "open") faceOpen += 1;
      }
      onProgress?.({
        configId: named.id,
        label: named.label,
        phase: "running",
        elapsedMs: nowMs() - started,
        message: `Running ${named.id}…`,
      });
      await waitMs(8);
    }

    const snap = engine.getStatus();
    const timing = snap.timing;
    await engine.dispose();

    onProgress?.({
      configId: named.id,
      label: named.label,
      phase: "done",
      elapsedMs: durationMs,
      message: `${named.id} done`,
    });

    return {
      configId: named.id,
      label: named.label,
      config: named.config,
      delegateUsed: status.delegateUsed,
      worker: status.workerActive,
      workerFailureReason: status.workerFailureReason,
      durationMs,
      stages: {
        frameGrab: timing.frameGrab,
        mediapipe: timing.mediapipe,
        wet: timing.wet,
        refit: timing.refit,
      },
      endToEnd: timing.endToEnd,
      effectiveOutputFps: timing.effectiveOutputFps,
      droppedFrames: timing.droppedFrames,
      longTasksOver50ms: timing.longTasksOver50ms,
      faceDetectedFraction: faceTotal ? faceOpen / faceTotal : 0,
      error: null,
    };
  } catch (err) {
    try {
      await engine.dispose();
    } catch {
      /* ignore */
    }
    const message = err instanceof Error ? err.message : String(err);
    onProgress?.({
      configId: named.id,
      label: named.label,
      phase: "error",
      elapsedMs: 0,
      message,
    });
    return {
      configId: named.id,
      label: named.label,
      config: named.config,
      delegateUsed: null,
      worker: false,
      workerFailureReason: null,
      durationMs,
      stages: {
        frameGrab: { medianMs: null, p95Ms: null, n: 0 },
        mediapipe: { medianMs: null, p95Ms: null, n: 0 },
        wet: { medianMs: null, p95Ms: null, n: 0 },
        refit: { medianMs: null, p95Ms: null, n: 0 },
      },
      endToEnd: { medianMs: null, p95Ms: null, n: 0 },
      effectiveOutputFps: 0,
      droppedFrames: 0,
      longTasksOver50ms: 0,
      faceDetectedFraction: 0,
      error: message,
    };
  }
}

export async function runEngineBenchmarkSuite(
  options: RunEngineBenchmarkOptions,
): Promise<EngineBenchmarkBundle> {
  const durationMs = options.durationMs ?? BENCHMARK_RUN_MS;
  const nowMs = options.nowMs ?? (() => performance.now());
  const waitMs = options.waitMs ?? sleep;
  const createEngine =
    options.createEngine ??
    ((config) => new GazeEngine({ config, nowMs }));
  const runStartedAtMs = Date.now();
  const rows: EngineBenchmarkRow[] = [];

  for (const named of ENGINE_BENCHMARK_SUITE) {
    rows.push(
      await runOneConfig({
        named,
        video: options.video,
        durationMs,
        nowMs,
        createEngine,
        onProgress: options.onProgress,
        waitMs,
      }),
    );
  }

  const c5 = pickBestMainConfig(rows);
  rows.push(
    await runOneConfig({
      named: c5,
      video: options.video,
      durationMs,
      nowMs,
      createEngine,
      onProgress: options.onProgress,
      waitMs,
    }),
  );

  return {
    schemaVersion: 1,
    task: "04.3",
    appGitSha: options.appGitSha ?? "unknown",
    runStartedAtMs,
    runFinishedAtMs: Date.now(),
    rows,
    bestMainConfigId: c5.label.includes("fallback")
      ? "C1"
      : (rows.find((r) => c5.label.includes(r.configId) && r.configId !== "C5")
          ?.configId ?? "C1"),
  };
}

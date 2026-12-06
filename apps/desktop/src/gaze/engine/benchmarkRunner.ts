import { GazeEngine } from "./gazeEngine";
import {
  BENCHMARK_RUN_MS,
  BENCHMARK_TARGET_MAX_E2E_P95_MS,
  BENCHMARK_TARGET_MIN_FPS,
  ENGINE_BENCHMARK_SUITE,
  type NamedEngineConfig,
} from "./benchmarkConfigs";
import type {
  EngineBenchmarkBundle,
  EngineBenchmarkRow,
  GazeEnginePoint,
  VideoPumpKind,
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
  createEngine?: (config: NamedEngineConfig["config"]) => GazeEngine;
  waitMs?: (ms: number) => Promise<void>;
};

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function emptyStages() {
  const z = { medianMs: null, p95Ms: null, n: 0 };
  return { frameGrab: z, mediapipe: z, wet: z, refit: z };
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
  let pumpKind: VideoPumpKind = "raf";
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

    // Prefer RVFC via startVideoPump; rAF fallback still runs the duplicate-frame check.
    const handle = engine.startVideoPump(video, (point: GazeEnginePoint | null) => {
      if (!point) return;
      faceTotal += 1;
      if (point.gazeState === "open") faceOpen += 1;
    });
    pumpKind = handle.pump;

    while (nowMs() < endAt) {
      onProgress?.({
        configId: named.id,
        label: named.label,
        phase: "running",
        elapsedMs: nowMs() - started,
        message: `Running ${named.id}…`,
      });
      await waitMs(50);
    }
    handle.stop();

    const snap = engine.getStatus();
    const timing = snap.timing;
    await engine.dispose();

    const meetsTarget =
      timing.effectiveOutputFps >= BENCHMARK_TARGET_MIN_FPS &&
      (timing.endToEnd.p95Ms ?? Infinity) <= BENCHMARK_TARGET_MAX_E2E_P95_MS;

    onProgress?.({
      configId: named.id,
      label: named.label,
      phase: "done",
      elapsedMs: durationMs,
      message: `${named.id} done${meetsTarget ? " ✓ target" : ""}`,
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
      droppedBusy: timing.droppedBusy,
      droppedDuplicate: timing.droppedDuplicate,
      pump: pumpKind,
      uniqueCameraFrames: timing.uniqueCameraFrames,
      cameraFps: timing.cameraFps,
      longTasksOver50ms: timing.longTasksOver50ms,
      faceDetectedFraction: faceTotal ? faceOpen / faceTotal : 0,
      error: null,
      meetsTarget,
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
      stages: emptyStages(),
      endToEnd: { medianMs: null, p95Ms: null, n: 0 },
      effectiveOutputFps: 0,
      droppedFrames: 0,
      droppedBusy: 0,
      droppedDuplicate: 0,
      pump: pumpKind,
      uniqueCameraFrames: 0,
      cameraFps: 0,
      longTasksOver50ms: 0,
      faceDetectedFraction: 0,
      error: message,
      meetsTarget: false,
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

  return {
    schemaVersion: 3,
    task: "04.3c",
    appGitSha: options.appGitSha ?? "unknown",
    runStartedAtMs,
    runFinishedAtMs: Date.now(),
    rows,
    target: {
      minEffectiveFps: BENCHMARK_TARGET_MIN_FPS,
      maxEndToEndP95Ms: BENCHMARK_TARGET_MAX_E2E_P95_MS,
    },
  };
}

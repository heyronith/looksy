import { describe, expect, it, vi } from "vitest";
import { GazeEngine } from "./gazeEngine";
import {
  landmarksToFullResBoundingBox,
  mediapipeDetectSize,
  normLandmarkToFullResPx,
} from "./landmarkScale";
import {
  buildEngineBenchmarkExport,
  engineBenchmarkExportJson,
  engineBenchmarkPassesAggregateGuard,
} from "./engineBenchmarkExport";
import { pickBestMainConfig } from "./benchmarkConfigs";
import { isWorkerSupported } from "./workerProtocol";
import type { EngineBenchmarkBundle, StageTimingMs } from "./types";

function fakeTimings(partial?: Partial<StageTimingMs>): StageTimingMs {
  return {
    frameGrab: 1,
    mediapipe: 10,
    wet: 20,
    refit: 0.5,
    endToEnd: 32,
    ...partial,
  };
}

describe("landmarkScale", () => {
  it("maps downscaled normalized landmarks to full-res crop boxes", () => {
    const fullW = 1280;
    const fullH = 720;
    const detect = mediapipeDetectSize(fullW, fullH, "downscale_640x360");
    expect(detect.width).toBeLessThanOrEqual(640);
    expect(detect.height).toBeLessThanOrEqual(360);

    // Normalized landmark at face center — same 0–1 space on downscaled detect.
    const lm = { x: 0.5, y: 0.4 };
    const px = normLandmarkToFullResPx(lm, fullW, fullH);
    expect(px).toEqual({ x: 640, y: 288 });

    const box = landmarksToFullResBoundingBox(
      [
        { x: 0.4, y: 0.3 },
        { x: 0.6, y: 0.5 },
      ],
      fullW,
      fullH,
      0,
    );
    expect(box.x0).toBe(Math.floor(0.4 * fullW));
    expect(box.y0).toBe(Math.floor(0.3 * fullH));
    expect(box.x1).toBe(Math.ceil(0.6 * fullW));
    expect(box.y1).toBe(Math.ceil(0.5 * fullH));
    expect(box.width).toBe(box.x1 - box.x0);
  });
});

describe("GazeEngine fake clock / models", () => {
  it("emits points at the configured inference interval", async () => {
    let now = 1000;
    const emitted: number[] = [];
    const engine = new GazeEngine({
      config: { inferenceIntervalMs: 33, useWorker: false },
      nowMs: () => now,
      fakePipeline: {
        process: async ({ frameTimestampMs }) => ({
          planeNorm: { x: 0.5, y: 0.5 },
          gazeState: "open",
          timings: fakeTimings(),
          features: null,
          result: null,
          _ts: frameTimestampMs,
        }),
      },
    });
    engine.onGazePoint((p) => emitted.push(p.frameTimestampMs));
    await engine.init();

    const video = {
      videoWidth: 1280,
      videoHeight: 720,
      readyState: 4,
    } as HTMLVideoElement;

    expect(await engine.processVideoFrame(video, 1)).not.toBeNull();
    now += 10;
    expect(await engine.processVideoFrame(video, 2)).toBeNull(); // throttled
    now += 30;
    expect(await engine.processVideoFrame(video, 3)).not.toBeNull();
    expect(emitted).toEqual([1, 3]);
    await engine.dispose();
  });

  it("GPU preference can fall back to CPU in fake mode", async () => {
    const engine = new GazeEngine({
      config: { delegate: "GPU", useWorker: false },
      fakePipeline: {
        process: async () => ({
          planeNorm: { x: 0.5, y: 0.5 },
          gazeState: "open",
          timings: fakeTimings(),
          features: null,
          result: null,
        }),
      },
    });
    engine.forceCpuFallbackForTests();
    const status = await engine.init();
    expect(status.delegateUsed).toBe("CPU");
    await engine.dispose();
  });
});

describe("worker protocol round-trip (fake worker)", () => {
  it("round-trips init/frame/dispose messages with a fake worker", async () => {
    type Msg = { type: string; requestId: string; [k: string]: unknown };
    const handlers: Array<(ev: { data: Msg }) => void> = [];
    const fakeWorker = {
      postMessage(msg: Msg) {
        queueMicrotask(() => {
          if (msg.type === "init") {
            handlers.forEach((h) =>
              h({
                data: {
                  type: "init_result",
                  requestId: msg.requestId,
                  ok: true,
                  delegateUsed: "CPU",
                  error: null,
                },
              }),
            );
          } else if (msg.type === "frame") {
            handlers.forEach((h) =>
              h({
                data: {
                  type: "frame_result",
                  requestId: msg.requestId,
                  ok: true,
                  point: {
                    frameTimestampMs: msg.frameTimestampMs,
                    emittedAtMs: 1,
                    planeNorm: { x: 0.5, y: 0.5 },
                    planeNormRefit: { x: 0.5, y: 0.5 },
                    degrees: { xDeg: null, yDeg: null },
                    gazeState: "open",
                    timings: fakeTimings(),
                  },
                  timings: null,
                  error: null,
                },
              }),
            );
          } else if (msg.type === "dispose") {
            handlers.forEach((h) =>
              h({
                data: { type: "dispose_result", requestId: msg.requestId, ok: true },
              }),
            );
          }
        });
      },
      addEventListener(_type: string, h: (ev: { data: Msg }) => void) {
        handlers.push(h);
      },
      removeEventListener(_type: string, h: (ev: { data: Msg }) => void) {
        const i = handlers.indexOf(h);
        if (i >= 0) handlers.splice(i, 1);
      },
      terminate() {},
    };

    const request = <T,>(msg: Msg): Promise<T> =>
      new Promise((resolve) => {
        const onMessage = (ev: { data: Msg }) => {
          if (ev.data.requestId === msg.requestId) {
            fakeWorker.removeEventListener("message", onMessage);
            resolve(ev.data as T);
          }
        };
        fakeWorker.addEventListener("message", onMessage);
        fakeWorker.postMessage(msg);
      });

    const init = await request<{ ok: boolean; delegateUsed: string }>({
      type: "init",
      requestId: "i1",
    });
    expect(init.ok).toBe(true);
    expect(init.delegateUsed).toBe("CPU");

    const frame = await request<{ ok: boolean; point: { gazeState: string } }>({
      type: "frame",
      requestId: "f1",
      frameTimestampMs: 42,
    });
    expect(frame.ok).toBe(true);
    expect(frame.point.gazeState).toBe("open");

    const disp = await request<{ ok: boolean }>({ type: "dispose", requestId: "d1" });
    expect(disp.ok).toBe(true);

    // Environment probe stays deterministic in node tests.
    const support = isWorkerSupported();
    expect(typeof support.ok).toBe("boolean");
  });
});

describe("engine benchmark aggregate export guard", () => {
  it("passes aggregate-only guard for a minimal bundle", () => {
    const bundle: EngineBenchmarkBundle = {
      schemaVersion: 1,
      task: "04.3",
      appGitSha: "test",
      runStartedAtMs: 1,
      runFinishedAtMs: 2,
      bestMainConfigId: "C1",
      rows: [
        {
          configId: "C0",
          label: "C0",
          config: {
            inferenceIntervalMs: 66,
            delegate: "CPU",
            mediapipeInput: "full",
            useWorker: false,
          },
          delegateUsed: "CPU",
          worker: false,
          workerFailureReason: null,
          durationMs: 15_000,
          stages: {
            frameGrab: { medianMs: 1, p95Ms: 2, n: 10 },
            mediapipe: { medianMs: 20, p95Ms: 30, n: 10 },
            wet: { medianMs: 25, p95Ms: 40, n: 10 },
            refit: { medianMs: 0.1, p95Ms: 0.2, n: 10 },
          },
          endToEnd: { medianMs: 50, p95Ms: 70, n: 10 },
          effectiveOutputFps: 15,
          droppedFrames: 0,
          longTasksOver50ms: 1,
          faceDetectedFraction: 1,
          error: null,
        },
      ],
    };
    const json = engineBenchmarkExportJson(
      buildEngineBenchmarkExport({ bundle, nowMs: 99 }),
    );
    expect(engineBenchmarkPassesAggregateGuard(json)).toBe(true);
    expect(json).not.toMatch(/landmark|patch|ImageData|bitmap/i);
  });

  it("pickBestMainConfig prefers higher fps", () => {
    const best = pickBestMainConfig([
      {
        configId: "C1",
        config: {
          inferenceIntervalMs: 33,
          delegate: "CPU",
          mediapipeInput: "full",
          useWorker: false,
        },
        effectiveOutputFps: 20,
        endToEnd: { medianMs: 40 },
        error: null,
      },
      {
        configId: "C2",
        config: {
          inferenceIntervalMs: 33,
          delegate: "CPU",
          mediapipeInput: "downscale_640x360",
          useWorker: false,
        },
        effectiveOutputFps: 28,
        endToEnd: { medianMs: 35 },
        error: null,
      },
    ]);
    expect(best.config.mediapipeInput).toBe("downscale_640x360");
    expect(best.config.useWorker).toBe(true);
    expect(best.id).toBe("C5");
  });
});

describe("FaceLandmarker GPU→CPU fallback contract", () => {
  it("documents fallback via GazeEngine status after forced CPU", async () => {
    const spy = vi.fn();
    const engine = new GazeEngine({
      config: { delegate: "GPU" },
      fakePipeline: {
        process: async () => {
          spy();
          return {
            planeNorm: { x: 0.4, y: 0.6 },
            gazeState: "open",
            timings: fakeTimings(),
            features: null,
            result: null,
          };
        },
      },
    });
    engine.forceCpuFallbackForTests();
    const st = await engine.init();
    expect(st.delegateUsed).toBe("CPU");
    await engine.dispose();
  });
});

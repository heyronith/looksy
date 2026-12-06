/**
 * Module worker for GazeEngine (Task 04.3).
 *
 * Runs MediaPipe + TF.js against OffscreenCanvas when the host WebView allows it.
 * On any init/runtime failure the host falls back to the main thread and records
 * the exact reason — this file must not assume GPU or DOM Canvas exist.
 */

/// <reference lib="webworker" />

import type { HostToWorker, WorkerToHost } from "./workerProtocol";

declare const self: DedicatedWorkerGlobalScope;

let landmarker: {
  detectForVideo: (
    source: OffscreenCanvas,
    timestamp: number,
  ) => { faceLandmarks?: Array<Array<{ x: number; y: number }>> };
  close: () => void;
} | null = null;
let delegateUsed: "CPU" | "GPU" | null = null;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let wet: any = null;

function post(msg: WorkerToHost): void {
  self.postMessage(msg);
}

async function handleInit(msg: Extract<HostToWorker, { type: "init" }>): Promise<void> {
  try {
    if (typeof OffscreenCanvas === "undefined") {
      throw new Error("OffscreenCanvas missing inside worker");
    }
    const visionMod = await import("@mediapipe/tasks-vision");
    const vision = await visionMod.FilesetResolver.forVisionTasks(msg.mediapipeWasmBase);
    const preferred = msg.config.delegate;
    const tryCreate = async (delegate: "CPU" | "GPU") => {
      landmarker = await visionMod.FaceLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: msg.faceLandmarkerModel,
          delegate,
        },
        runningMode: "VIDEO",
        numFaces: 1,
        outputFaceBlendshapes: true,
        outputFacialTransformationMatrixes: true,
      });
      delegateUsed = delegate;
    };
    try {
      await tryCreate(preferred);
    } catch {
      if (preferred === "GPU") await tryCreate("CPU");
      else throw new Error("MediaPipe CPU init failed in worker");
    }

    // Probe OffscreenCanvas detect once (1×1) — some WebViews accept create but fail detect.
    const probe = new OffscreenCanvas(64, 64);
    const pctx = probe.getContext("2d");
    if (!pctx) throw new Error("OffscreenCanvas 2d context unavailable in worker");
    pctx.fillStyle = "#000";
    pctx.fillRect(0, 0, 64, 64);
    try {
      landmarker!.detectForVideo(probe, 1);
    } catch (err) {
      throw new Error(
        `MediaPipe detectForVideo(OffscreenCanvas) failed in worker: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }

    const wetMod = await import("../../vendor/webeyetrack/WebEyeTrack");
    const wetInstance = new wetMod.default(9);
    wet = wetInstance;
    // TF.js WebGL often needs a canvas; OffscreenCanvas may or may not work in Tauri WKWebView.
    try {
      await wetInstance.initialize(msg.blazeGazeModelPath);
    } catch (err) {
      throw new Error(
        `WebEyeTrack/TF.js init failed in worker (often missing WebGL on OffscreenCanvas in Tauri WebView): ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }

    post({
      type: "init_result",
      requestId: msg.requestId,
      ok: true,
      delegateUsed,
      error: null,
    });
  } catch (err) {
    landmarker?.close();
    landmarker = null;
    wet?.dispose();
    wet = null;
    post({
      type: "init_result",
      requestId: msg.requestId,
      ok: false,
      delegateUsed: null,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

async function handleFrame(
  msg: Extract<HostToWorker, { type: "frame" }>,
): Promise<void> {
  const t0 = performance.now();
  try {
    if (!landmarker || !wet) {
      throw new Error("worker pipeline not initialized");
    }
    const bitmap = msg.bitmap;
    const fullW = bitmap.width;
    const fullH = bitmap.height;
    const full = new OffscreenCanvas(fullW, fullH);
    const fctx = full.getContext("2d", { willReadFrequently: true });
    if (!fctx) throw new Error("full OffscreenCanvas 2d failed");
    const tGrab0 = performance.now();
    fctx.drawImage(bitmap, 0, 0);
    bitmap.close();
    const imageData = fctx.getImageData(0, 0, fullW, fullH);
    const frameGrab = performance.now() - tGrab0;

    let detectCanvas: OffscreenCanvas = full;
    if (msg.mediapipeInput === "downscale_640x360") {
      const scale = Math.min(640 / fullW, 360 / fullH, 1);
      const dw = Math.max(1, Math.round(fullW * scale));
      const dh = Math.max(1, Math.round(fullH * scale));
      detectCanvas = new OffscreenCanvas(dw, dh);
      const dctx = detectCanvas.getContext("2d");
      if (!dctx) throw new Error("detect OffscreenCanvas 2d failed");
      dctx.drawImage(full, 0, 0, dw, dh);
    }

    const tMp0 = performance.now();
    const result = landmarker.detectForVideo(detectCanvas, msg.frameTimestampMs);
    const mediapipe = performance.now() - tMp0;

    if (!result.faceLandmarks?.[0]?.length) {
      post({
        type: "frame_result",
        requestId: msg.requestId,
        ok: true,
        point: {
          frameTimestampMs: msg.frameTimestampMs,
          emittedAtMs: performance.now(),
          planeNorm: { x: 0.5, y: 0.5 },
          planeNormRefit: { x: 0.5, y: 0.5 },
          degrees: { xDeg: null, yDeg: null },
          gazeState: "no_face",
          timings: {
            frameGrab,
            mediapipe,
            wet: 0,
            refit: 0,
            endToEnd: performance.now() - t0,
          },
        },
        timings: null,
        error: null,
      });
      return;
    }

    const tWet0 = performance.now();
    const wetResult = await wet.stepWithLandmarks(
      imageData,
      result,
      msg.frameTimestampMs,
    );
    const wetMs = performance.now() - tWet0;
    const model = wetResult.normPogModel ?? wetResult.normPogRaw;
    const planeNorm = { x: model[0]! + 0.5, y: model[1]! + 0.5 };
    let planeNormRefit = planeNorm;
    const tRefit0 = performance.now();
    if (msg.wetRefitMatrix && msg.wetRefitMatrix.length >= 6) {
      const m = msg.wetRefitMatrix;
      planeNormRefit = {
        x: m[0]! * planeNorm.x + m[1]! * planeNorm.y + m[2]!,
        y: m[3]! * planeNorm.x + m[4]! * planeNorm.y + m[5]!,
      };
    }
    const refit = performance.now() - tRefit0;
    const gazeState =
      wetResult.gazeState === "open"
        ? "open"
        : wetResult.gazeState === "closed"
          ? "closed"
          : "closed";

    post({
      type: "frame_result",
      requestId: msg.requestId,
      ok: true,
      point: {
        frameTimestampMs: msg.frameTimestampMs,
        emittedAtMs: performance.now(),
        planeNorm,
        planeNormRefit,
        degrees: { xDeg: null, yDeg: null },
        gazeState,
        timings: {
          frameGrab,
          mediapipe,
          wet: wetMs,
          refit,
          endToEnd: performance.now() - t0,
        },
      },
      timings: null,
      error: null,
    });
  } catch (err) {
    try {
      msg.bitmap.close();
    } catch {
      /* ignore */
    }
    post({
      type: "frame_result",
      requestId: msg.requestId,
      ok: false,
      point: null,
      timings: null,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

self.onmessage = (ev: MessageEvent<HostToWorker>) => {
  const msg = ev.data;
  if (msg.type === "init") {
    void handleInit(msg);
  } else if (msg.type === "frame") {
    void handleFrame(msg);
  } else if (msg.type === "dispose") {
    landmarker?.close();
    landmarker = null;
    wet?.dispose();
    wet = null;
    post({ type: "dispose_result", requestId: msg.requestId, ok: true });
  }
};

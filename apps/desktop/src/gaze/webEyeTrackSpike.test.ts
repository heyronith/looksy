import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { FaceLandmarkerResult } from "@mediapipe/tasks-vision";
import {
  buildWebEyeTrackSpikeTargets,
  isWetSpikeAdaptTarget,
  SPIKE_ADAPT_DOT_COUNT,
  SPIKE_BREAK_MS,
  SPIKE_CALIB_SETTLE_MS,
  SPIKE_CALIB_TIMEOUT_MS,
  SPIKE_MAX_POINTS,
  SPIKE_VALIDATION_RECORD_MS,
  SPIKE_VALIDATION_SETTLE_MS,
  SPIKE_VALIDATION_TIMEOUT_MS,
  WEBEYETRACK_SPIKE_CALIBRATION_TARGETS,
  WEBEYETRACK_SPIKE_VALIDATION_TARGETS,
} from "./webEyeTrackSpikeTargets";
import {
  buildWebEyeTrackSpikeExport,
  WEB_EYE_TRACK_SPIKE_BANNED_TERM_SOURCE,
  webEyeTrackSpikeExportJson,
} from "./webEyeTrackSpikeExport";
import { exportWebEyeTrackSpikeToNativeFile } from "./saveDiagnosticsFile";
import {
  buildAngularGeometryContext,
  signedAxisVisualAngleDegrees,
} from "./physicalDisplayGeometry";
import { MESH } from "./types";
import type { FaceFeaturesV1 } from "../tracking/types";
import type { GazeResult } from "../vendor/webeyetrack/types";
import {
  mad,
  median,
  p90,
  wetNormPogToPlaneNorm,
  WebEyeTrackSpikeSession,
  type WetEngine,
  type WetEngineFactory,
  type WebEyeTrackSpikeBundle,
} from "./webEyeTrackSpikeSession";
import {
  isWetSpikeOverlayActive,
  shouldUseFullscreenCalibrationPlane,
} from "./webEyeTrackSpikeUi";

function fixtureBundle(): WebEyeTrackSpikeBundle {
  const dots = Array.from({ length: 16 }, (_, i) => ({
    targetId: `dot-${i + 1}`,
    targetNorm: { x: 0.2 + (i % 4) * 0.2, y: 0.2 + Math.floor(i / 4) * 0.2 },
    status: "ok" as const,
    acceptedFrames: 20,
    perMethod: {
      wet_raw: { errDeg: 6.1, errHDeg: 3.1, errVDeg: 2.7, jitterDeg: 0.8 },
      wet_kalman: { errDeg: 5.8, errHDeg: 2.9, errVDeg: 2.5, jitterDeg: 0.6 },
      uv_affine_baseline: { errDeg: 7.2, errHDeg: 3.8, errVDeg: 3.2, jitterDeg: 1.1 },
    },
    medianPred: {
      wetModel: { x: 0.21, y: 0.21 },
      wetRaw: { x: 0.22, y: 0.22 },
      wetKalman: { x: 0.215, y: 0.215 },
      baseline: { x: 0.23, y: 0.23 },
    },
    signedErrDeg: {
      wetRaw: { dxDeg: 0.4, dyDeg: 0.3 },
      wetKalman: { dxDeg: 0.3, dyDeg: 0.2 },
      baseline: { dxDeg: 0.5, dyDeg: 0.4 },
    },
  }));
  return {
    schemaVersion: 2,
    createdAtMs: 1,
    appGitSha: "abc123",
    upstreamCommit: "75fbd2f5f784f2eb3a39675a8dcbf1b01c697f1c",
    modelSha256: {
      modelJson: "a214f074ccd4724cf4ebf008814a05485e7eaa5faf5aaeb85e66b24a1af55688",
      group1Shard1of1: "c030a762a2d21ac0f3c59700a723b2d8790f2003b3f8e72fbe31129fcb234e58",
    },
    tfjsBackend: "webgl",
    protocol: {
      calibration: { settleMs: 800, acceptedFrames: 5, timeoutMs: 4000, dotCount: 25 },
      validation: {
        settleMs: 600,
        recordMs: 1000,
        timeoutMs: 3000,
        minAcceptedFrames: 5,
        dotCount: 16,
      },
      breakMs: 30_000,
      maxPoints: 9,
    },
    display: {
      windowPx: {
        width: 2880,
        height: 1800,
        scaleFactor: 2,
      },
      plane: { left: 0, top: 0, width: 1440, height: 900 },
      cameraPx: { width: 1280, height: 720 },
      dpr: 2,
    },
    physicalDisplay: {
      widthMm: 345,
      heightMm: 215,
      viewingDistanceMm: 550,
      confirmed: true,
    },
    counts: {
      noFace: 2,
      closedEye: 3,
      skippedDots: 0,
      droppedBusy: 0,
      engineErrors: 0,
      calibDotsAdapted: 9,
    },
    lastErrorMessage: null,
    wetAffineMatrix: [1, 0, 0.01, 0, 1, -0.02],
    memory: {
      afterCalib: { liveObjects: 120, liveBytes: 4_000_000 },
      afterPass1: { liveObjects: 122, liveBytes: 4_100_000 },
      afterPass2: { liveObjects: 124, liveBytes: 4_200_000 },
    },
    timing: { medianStepMs: 11, p90StepMs: 18, effectiveFps: 28 },
    calibration: Array.from({ length: 25 }, (_, i) => {
      const x = 0.1 + (i % 5) * 0.2;
      const y = 0.1 + Math.floor(i / 5) * 0.2;
      const d = dots[i % dots.length]!;
      return {
        ...d,
        targetId: `calib-${i + 1}`,
        targetNorm: { x, y },
        usedForAdapt: isWetSpikeAdaptTarget({ x, y }),
      };
    }),
    passes: [
      {
        pass: 1,
        dots,
        summaryByMethod: {
          wet_raw: { median: 6.1, p90: 7.2, medianH: 3.1, medianV: 2.7, medianJitter: 0.8 },
          wet_kalman: { median: 5.8, p90: 6.9, medianH: 2.9, medianV: 2.5, medianJitter: 0.6 },
          uv_affine_baseline: {
            median: 7.2,
            p90: 8.1,
            medianH: 3.8,
            medianV: 3.2,
            medianJitter: 1.1,
          },
        },
      },
      {
        pass: 2,
        dots,
        summaryByMethod: {
          wet_raw: { median: 6.2, p90: 7.3, medianH: 3.2, medianV: 2.8, medianJitter: 0.9 },
          wet_kalman: { median: 5.9, p90: 7.0, medianH: 3.0, medianV: 2.6, medianJitter: 0.7 },
          uv_affine_baseline: {
            median: 7.3,
            p90: 8.2,
            medianH: 3.9,
            medianV: 3.3,
            medianJitter: 1.2,
          },
        },
      },
    ],
  };
}

function fakeImageData(w = 4, h = 4): ImageData {
  const data = new Uint8ClampedArray(w * h * 4);
  return { data, width: w, height: h, colorSpace: "srgb" } as ImageData;
}

function openFaceFeatures(t = 1): FaceFeaturesV1 {
  const face = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5 }));
  face[MESH.LEFT_EYE_OUTER] = { x: 0.3, y: 0.4 };
  face[MESH.LEFT_EYE_INNER] = { x: 0.4, y: 0.4 };
  face[MESH.LEFT_EYE_UPPER] = { x: 0.35, y: 0.38 };
  face[MESH.LEFT_EYE_LOWER] = { x: 0.35, y: 0.42 };
  face[MESH.RIGHT_EYE_INNER] = { x: 0.6, y: 0.4 };
  face[MESH.RIGHT_EYE_OUTER] = { x: 0.7, y: 0.4 };
  face[MESH.RIGHT_EYE_UPPER] = { x: 0.65, y: 0.38 };
  face[MESH.RIGHT_EYE_LOWER] = { x: 0.65, y: 0.42 };
  face[MESH.LEFT_IRIS_CENTER] = { x: 0.35, y: 0.4 };
  face[MESH.RIGHT_IRIS_CENTER] = { x: 0.65, y: 0.4 };
  return {
    schema_version: 1,
    timestamp_ms: t,
    face_landmarks: face,
    left_eye: [],
    right_eye: [],
    left_iris: [face[MESH.LEFT_IRIS_CENTER]!],
    right_iris: [face[MESH.RIGHT_IRIS_CENTER]!],
    left_eye_openness: 0.95,
    right_eye_openness: 0.95,
    head_pose: { yaw: 0, pitch: 0, roll: 0 },
    face_confidence: 1,
  };
}

function stubResult(): FaceLandmarkerResult {
  return { faceLandmarks: [[{ x: 0.5, y: 0.5, z: 0 }]] } as FaceLandmarkerResult;
}

function makeFakeEngine(options?: {
  stepMs?: number;
  delayMs?: number;
  onStep?: () => void;
  onAdapt?: () => void;
  throwOnStep?: boolean | string;
  throwOnAdapt?: boolean | string;
}): WetEngineFactory {
  const stepMs = options?.stepMs ?? 1;
  const delayMs = options?.delayMs ?? 0;
  return (maxPoints: number): WetEngine => ({
    maxPoints,
    backend: "cpu",
    async initialize() {},
    async stepWithLandmarks(_frame, _result, timestampMs): Promise<GazeResult> {
      options?.onStep?.();
      if (options?.throwOnStep) {
        throw new Error(
          typeof options.throwOnStep === "string"
            ? options.throwOnStep
            : "fake stepWithLandmarks boom",
        );
      }
      if (delayMs > 0) {
        await new Promise((r) => setTimeout(r, delayMs));
      }
      return {
        facialLandmarks: [],
        faceRt: {} as GazeResult["faceRt"],
        faceBlendshapes: [],
        eyePatch: fakeImageData(),
        headVector: [0, 0, 1],
        faceOrigin3D: [0, 0, 0.5],
        metric_transform: {} as GazeResult["metric_transform"],
        gazeState: "open",
        normPogModel: [-0.05, -0.04],
        normPogRaw: [0, 0],
        normPog: [0, 0],
        durations: { total: stepMs },
        timestamp: timestampMs,
      };
    },
    getAffineMatrixFlat: () => [1, 0, 0.02, 0, 1, -0.01],
    async adapt() {
      options?.onAdapt?.();
      if (options?.throwOnAdapt) {
        throw new Error(
          typeof options.throwOnAdapt === "string"
            ? options.throwOnAdapt
            : "fake adapt boom",
        );
      }
    },
    dispose() {},
  });
}

function frozenFixtures() {
  const plane = { left: 0, top: 0, width: 1440, height: 900 };
  const frozenWindow = {
    outerX: 0,
    outerY: 0,
    outerWidth: 2880,
    outerHeight: 1800,
    innerWidth: 2880,
    innerHeight: 1800,
    scaleFactor: 2,
    fullscreen: true,
    decorations: false,
  };
  const physicalDisplay = {
    widthMm: 345,
    heightMm: 215,
    viewingDistanceMm: 550,
    confirmed: true,
  };
  const angularCtx = buildAngularGeometryContext({
    physical: physicalDisplay,
    frozen: {
      window: frozenWindow,
      plane,
      camera: { widthPx: 1280, heightPx: 720 },
      devicePixelRatio: 2,
    },
  });
  return {
    frozenPlane: plane,
    frozenWindow,
    frozenCamera: { widthPx: 1280, heightPx: 720 },
    frozenDpr: 2,
    physicalDisplay,
    angularCtx,
  };
}

async function beginSession(
  clock: { now: number },
  createEngine?: WetEngineFactory,
) {
  const session = new WebEyeTrackSpikeSession({
    nowMs: () => clock.now,
    appGitSha: "testsha",
    createEngine: createEngine ?? makeFakeEngine(),
  });
  session.markPreparing();
  await session.loadAndStart({
    seed: 42,
    maxPoints: SPIKE_MAX_POINTS,
    ...frozenFixtures(),
  });
  return session;
}

async function ingestAccepted(
  session: WebEyeTrackSpikeSession,
  timestampMs: number,
) {
  return session.ingest({
    frame: fakeImageData(),
    features: openFaceFeatures(timestampMs),
    result: stubResult(),
    timestampMs,
  });
}

describe("webeyetrack spike helpers", () => {
  it("maps WET normPog [-0.5, 0.5] to plane norm [0,1] with +y down", () => {
    expect(wetNormPogToPlaneNorm([0, 0])).toEqual({ x: 0.5, y: 0.5 });
    expect(wetNormPogToPlaneNorm([-0.5, -0.5])).toEqual({ x: 0, y: 0 });
    expect(wetNormPogToPlaneNorm([0.5, 0.5])).toEqual({ x: 1, y: 1 });
    expect(wetNormPogToPlaneNorm([0.1, 0.2]).y).toBeGreaterThan(
      wetNormPogToPlaneNorm([0.1, 0.1]).y,
    );
  });

  it("builds 25 calibration and 16 validation targets, disjoint and in-bounds", () => {
    expect(WEBEYETRACK_SPIKE_CALIBRATION_TARGETS).toHaveLength(25);
    expect(WEBEYETRACK_SPIKE_VALIDATION_TARGETS).toHaveLength(16);
    const setCalib = new Set(WEBEYETRACK_SPIKE_CALIBRATION_TARGETS.map((t) => `${t.x},${t.y}`));
    const set16 = new Set(WEBEYETRACK_SPIKE_VALIDATION_TARGETS.map((t) => `${t.x},${t.y}`));
    expect([...setCalib].some((k) => set16.has(k))).toBe(false);
    for (const t of [...WEBEYETRACK_SPIKE_CALIBRATION_TARGETS, ...WEBEYETRACK_SPIKE_VALIDATION_TARGETS]) {
      expect(t.x).toBeGreaterThan(0);
      expect(t.x).toBeLessThan(1);
      expect(t.y).toBeGreaterThan(0);
      expect(t.y).toBeLessThan(1);
    }
    const plan = buildWebEyeTrackSpikeTargets(123);
    expect(plan.calibration).toHaveLength(25);
    expect(plan.pass1).toHaveLength(16);
    expect(plan.pass2).toHaveLength(16);
    const adapt = plan.calibration.filter((t) => t.usedForAdapt);
    const record = plan.calibration.filter((t) => !t.usedForAdapt);
    expect(adapt).toHaveLength(SPIKE_ADAPT_DOT_COUNT);
    expect(record).toHaveLength(25 - SPIKE_ADAPT_DOT_COUNT);
    // Adapt dots first, then record-only — WET model fixed before record/validation.
    expect(plan.calibration.slice(0, 9).every((t) => t.usedForAdapt === true)).toBe(true);
    expect(plan.calibration.slice(9).every((t) => t.usedForAdapt === false)).toBe(true);
    for (const t of adapt) expect(isWetSpikeAdaptTarget(t)).toBe(true);
    for (const t of record) expect(isWetSpikeAdaptTarget(t)).toBe(false);
  });

  it("computes median, p90 and MAD stats", () => {
    const vals = [1, 2, 3, 4, 20];
    expect(median(vals)).toBe(3);
    expect(p90(vals)).toBe(20);
    expect(mad(vals)).toBe(1);
  });

  it("export whitelist has fixed keys, small size, no banned payload terms", () => {
    const payload = buildWebEyeTrackSpikeExport({
      bundle: fixtureBundle(),
      nowMs: 2,
    });
    expect(Object.keys(payload)).toEqual([
      "schemaVersion",
      "exportedAtMs",
      "privacy",
      "experiment",
    ]);
    const json = webEyeTrackSpikeExportJson(payload);
    expect(json).not.toMatch(new RegExp(WEB_EYE_TRACK_SPIKE_BANNED_TERM_SOURCE, "i"));
    expect(json).toMatch(/"liveObjects"/);
    expect(json).toMatch(/"liveBytes"/);
    const obj = JSON.parse(json);
    const visit = (v: unknown): void => {
      if (Array.isArray(v)) expect(v.length).toBeLessThanOrEqual(25);
      if (v && typeof v === "object") for (const x of Object.values(v)) visit(x);
    };
    visit(obj);
    expect(Buffer.byteLength(json, "utf8")).toBeLessThan(80 * 1024);
  });

  it("no-network strings in vendored and spike code", () => {
    const roots = [
      "src/vendor/webeyetrack",
      "src/gaze/webEyeTrackSpikeSession.ts",
      "src/gaze/webEyeTrackSpikeTargets.ts",
      "src/gaze/webEyeTrackSpikeExport.ts",
      "src/gaze/webEyeTrackSpikeUi.ts",
      "src/vendor/webeyetrack/adaptSupportBatch.ts",
      "src/components/WebEyeTrackSpikePanel.tsx",
    ];
    const readAllFiles = (p: string): string[] => {
      if (statSync(p).isFile()) return [p];
      return readdirSync(p)
        .flatMap((n) => readAllFiles(join(p, n)))
        .filter((f) => !f.endsWith("LICENSE") && !f.endsWith("VENDOR.md"));
    };
    const files = roots.flatMap((p) => readAllFiles(p));
    for (const f of files) {
      const text = readFileSync(f, "utf8");
      expect(text).not.toMatch(/http:\/\//);
      expect(text).not.toMatch(/https:\/\//);
    }
  });

  it("blazegaze weights hashes match pinned values", () => {
    const hash = (p: string) =>
      createHash("sha256").update(readFileSync(p)).digest("hex");
    expect(hash("public/models/blazegaze/model.json")).toBe(
      "a214f074ccd4724cf4ebf008814a05485e7eaa5faf5aaeb85e66b24a1af55688",
    );
    expect(hash("public/models/blazegaze/group1-shard1of1.bin")).toBe(
      "c030a762a2d21ac0f3c59700a723b2d8790f2003b3f8e72fbe31129fcb234e58",
    );
  });
});

describe("webeyetrack spike session timing and concurrency", () => {
  it("markPreparing returns phase preparing synchronously before any engine is created", () => {
    let factoryCalls = 0;
    const session = new WebEyeTrackSpikeSession({
      nowMs: () => 1,
      appGitSha: "testsha",
      createEngine: (maxPoints) => {
        factoryCalls += 1;
        return makeFakeEngine()(maxPoints);
      },
    });
    const snap = session.markPreparing();
    expect(snap.phase).toBe("preparing");
    expect(snap.message).toBe("Preparing fullscreen…");
    expect(factoryCalls).toBe(0);
    expect(isWetSpikeOverlayActive(snap.phase)).toBe(true);
  });

  it("ends a validation dot after 1000ms wall clock for fast or slow fake steps", async () => {
    for (const stepMs of [1, 50]) {
      const clock = { now: 1_000 };
      const session = await beginSession(clock, makeFakeEngine({ stepMs }));
      // Skip calibration by jumping into validation with a prepared session:
      // finish all 9 calib dots quickly.
      for (let d = 0; d < 25; d += 1) {
        session.notifyTargetDisplayed(clock.now);
        clock.now += SPIKE_CALIB_SETTLE_MS + 1;
        for (let s = 0; s < 5; s += 1) {
          await ingestAccepted(session, clock.now + s);
        }
        clock.now += 10;
      }
      expect(session.getSnapshot().phase).toBe("validation_pass1");
      session.notifyTargetDisplayed(clock.now);
      const shown = clock.now;
      clock.now = shown + SPIKE_VALIDATION_SETTLE_MS + 1;
      for (let i = 0; i < 5; i += 1) {
        await ingestAccepted(session, clock.now + i);
      }
      expect(session.getSnapshot().index).toBe(0);
      expect(session.getSnapshot().collected).toBe(5);
      clock.now = shown + SPIKE_VALIDATION_SETTLE_MS + SPIKE_VALIDATION_RECORD_MS;
      await ingestAccepted(session, clock.now);
      expect(session.getSnapshot().index).toBe(1);
      expect(session.getSnapshot().collected).toBe(0);
    }
  });

  it("skips validation and calibration dots on timeout and counts them", async () => {
    const clock = { now: 5_000 };
    const session = await beginSession(clock);
    session.notifyTargetDisplayed(clock.now);
    clock.now += SPIKE_CALIB_TIMEOUT_MS + 1;
    await ingestAccepted(session, clock.now);
    expect(session.getSnapshot().index).toBe(1);
    expect(session.getSnapshot().bundle).toBeNull();
    // Force remaining calib dots via timeout, then check validation timeout.
    while (session.getSnapshot().phase === "calibration") {
      session.notifyTargetDisplayed(clock.now);
      clock.now += SPIKE_CALIB_TIMEOUT_MS + 1;
      await ingestAccepted(session, clock.now);
    }
    expect(session.getSnapshot().phase).toBe("validation_pass1");
    const skippedAfterCalib = session.getSnapshot();
    expect(skippedAfterCalib.index).toBe(0);

    session.notifyTargetDisplayed(clock.now);
    const shown = clock.now;
    clock.now = shown + SPIKE_VALIDATION_SETTLE_MS + SPIKE_VALIDATION_TIMEOUT_MS;
    await ingestAccepted(session, clock.now);
    expect(session.getSnapshot().index).toBe(1);
    const bundleProbe = (
      session as unknown as { counts: { skippedDots: number } }
    ).counts;
    expect(bundleProbe.skippedDots).toBeGreaterThanOrEqual(10);
  });

  it("does not leak timed-out calibration samples into the next dot fitRows", async () => {
    const clock = { now: 10_000 };
    const session = await beginSession(clock);
    const first = session.getSnapshot().current!;
    session.notifyTargetDisplayed(clock.now);
    const shown = clock.now;
    clock.now = shown + SPIKE_CALIB_SETTLE_MS + 1;
    await ingestAccepted(session, clock.now);
    await ingestAccepted(session, clock.now + 1);
    clock.now = shown + SPIKE_CALIB_TIMEOUT_MS + 1;
    await ingestAccepted(session, clock.now);
    expect(session.getSnapshot().index).toBe(1);
    const second = session.getSnapshot().current!;
    expect(second.id).not.toBe(first.id);

    session.notifyTargetDisplayed(clock.now);
    clock.now += SPIKE_CALIB_SETTLE_MS + 1;
    for (let s = 0; s < 5; s += 1) {
      await ingestAccepted(session, clock.now + s);
    }
    const fitTargets = session.getFitRowTargets();
    expect(fitTargets.every((r) => r.targetId !== first.id)).toBe(true);
    expect(fitTargets.some((r) => r.targetId === second.id)).toBe(true);
    expect(fitTargets.every((r) => r.targetId === second.id)).toBe(true);
  });

  it("drops a second ingest while one is in flight", async () => {
    const clock = { now: 20_000 };
    const session = await beginSession(clock, makeFakeEngine({ delayMs: 40 }));
    session.notifyTargetDisplayed(clock.now);
    clock.now += SPIKE_CALIB_SETTLE_MS + 1;
    const first = ingestAccepted(session, clock.now);
    const second = ingestAccepted(session, clock.now + 1);
    const secondResult = await second;
    expect(secondResult).toBeNull();
    const firstResult = await first;
    expect(firstResult).not.toBeNull();
    expect(
      (session as unknown as { counts: { droppedBusy: number } }).counts.droppedBusy,
    ).toBe(1);
  });

  it("applies the fullscreen plane class while wetspike overlay phases are active", () => {
    for (const phase of [
      "preparing",
      "calibration",
      "validation_pass1",
      "break",
      "validation_pass2",
      "analyzing",
    ] as const) {
      expect(isWetSpikeOverlayActive(phase)).toBe(true);
      expect(shouldUseFullscreenCalibrationPlane("wetspike", true)).toBe(true);
    }
    expect(isWetSpikeOverlayActive("idle")).toBe(false);
    expect(shouldUseFullscreenCalibrationPlane("wetspike", false)).toBe(false);
    expect(shouldUseFullscreenCalibrationPlane("calibration", true)).toBe(false);
    expect(shouldUseFullscreenCalibrationPlane("fullscreen", true)).toBe(true);
  });

  it("skips a calibration dot when adapt throws, clears cache, and advances", async () => {
    const clock = { now: 90_000 };
    const session = await beginSession(
      clock,
      makeFakeEngine({ throwOnAdapt: "disposed tensor reused" }),
    );
    session.notifyTargetDisplayed(clock.now);
    clock.now += SPIKE_CALIB_SETTLE_MS + 1;
    for (let s = 0; s < 5; s += 1) {
      await ingestAccepted(session, clock.now + s);
    }
    const snap = session.getSnapshot();
    expect(snap.index).toBe(1);
    expect(snap.counts.engineErrors).toBe(1);
    expect(snap.counts.skippedDots).toBe(1);
    expect(snap.counts.calibDotsAdapted).toBe(0);
    expect(snap.lastErrorMessage).toMatch(/disposed tensor reused/);
    expect(session.getFitRowTargets()).toHaveLength(0);
  });

  it("signed visual-angle errors are positive when prediction is right/below target", () => {
    const ctx = buildAngularGeometryContext({
      physical: {
        widthMm: 345,
        heightMm: 215,
        viewingDistanceMm: 550,
        confirmed: true,
      },
      frozen: {
        window: {
          outerX: 0,
          outerY: 0,
          outerWidth: 2880,
          outerHeight: 1800,
          innerWidth: 2880,
          innerHeight: 1800,
          scaleFactor: 2,
          fullscreen: true,
          decorations: false,
        },
        plane: { left: 0, top: 0, width: 1440, height: 900 },
        camera: { widthPx: 1280, heightPx: 720 },
        devicePixelRatio: 2,
      },
    });
    const plane = { left: 0, top: 0, width: 1440, height: 900 };
    const dx = signedAxisVisualAngleDegrees({
      fromNorm: { x: 0.5, y: 0.5 },
      toNorm: { x: 0.6, y: 0.5 },
      axis: "x",
      plane,
      ctx,
    });
    const dy = signedAxisVisualAngleDegrees({
      fromNorm: { x: 0.5, y: 0.5 },
      toNorm: { x: 0.5, y: 0.6 },
      axis: "y",
      plane,
      ctx,
    });
    expect(dx).toBeGreaterThan(0);
    expect(dy).toBeGreaterThan(0);
    const exportDot = fixtureBundle().passes[0]!.dots[0]!;
    // Fixture prediction right/below target → positive signed errors.
    expect(exportDot.signedErrDeg.wetRaw.dxDeg).toBeGreaterThan(0);
    expect(exportDot.signedErrDeg.wetRaw.dyDeg).toBeGreaterThan(0);
    const payload = buildWebEyeTrackSpikeExport({
      bundle: fixtureBundle(),
      nowMs: 3,
    });
    const json = webEyeTrackSpikeExportJson(payload);
    expect(json).toMatch(/"dxDeg"/);
    expect(json).toMatch(/"medianPred"/);
    expect(Buffer.byteLength(json, "utf8")).toBeLessThan(80 * 1024);
  });

  it("export with lastErrorMessage containing banned word still saves", () => {
    const bundle = fixtureBundle();
    bundle.lastErrorMessage = "undefined is not an object (evaluating 'info.tensor')";
    const payload = buildWebEyeTrackSpikeExport({ bundle, nowMs: 9 });
    expect(payload.experiment.lastErrorMessage).toBe(
      "undefined is not an object (evaluating 'info.***')",
    );
    const json = webEyeTrackSpikeExportJson(payload);
    expect(json).not.toMatch(new RegExp(WEB_EYE_TRACK_SPIKE_BANNED_TERM_SOURCE, "i"));
  });

  it("records stepWithLandmarks errors without stalling; dot still times out", async () => {
    const clock = { now: 80_000 };
    const session = await beginSession(
      clock,
      makeFakeEngine({ throwOnStep: "tfjs kernel exploded" }),
    );
    session.notifyTargetDisplayed(clock.now);
    const shown = clock.now;
    clock.now = shown + SPIKE_CALIB_SETTLE_MS + 1;
    const snap = await ingestAccepted(session, clock.now);
    expect(snap).not.toBeNull();
    expect(snap!.counts.engineErrors).toBe(1);
    expect(snap!.lastErrorMessage).toBe("tfjs kernel exploded");
    expect(snap!.index).toBe(0);
    expect(snap!.acceptedTotal).toBe(0);

    clock.now = shown + SPIKE_CALIB_TIMEOUT_MS + 1;
    const afterTimeout = await ingestAccepted(session, clock.now);
    expect(afterTimeout!.index).toBe(1);
    expect(afterTimeout!.counts.engineErrors).toBeGreaterThanOrEqual(1);
    expect(afterTimeout!.phase).toBe("calibration");
  });

  it("runs a full simulated protocol and passes the export whitelist", async () => {
    const clock = { now: 100_000 };
    let adaptCalls = 0;
    const session = await beginSession(
      clock,
      makeFakeEngine({
        stepMs: 1,
        onAdapt: () => {
          adaptCalls += 1;
        },
      }),
    );

    const runCalibDot = async () => {
      session.notifyTargetDisplayed(clock.now);
      clock.now += SPIKE_CALIB_SETTLE_MS + 1;
      for (let s = 0; s < 5; s += 1) {
        await ingestAccepted(session, clock.now + s);
      }
      clock.now += 5;
    };
    for (let i = 0; i < 25; i += 1) await runCalibDot();
    expect(session.getSnapshot().phase).toBe("validation_pass1");
    expect(adaptCalls).toBe(SPIKE_ADAPT_DOT_COUNT);
    expect(session.getSnapshot().counts.calibDotsAdapted).toBe(SPIKE_ADAPT_DOT_COUNT);
    // Landmark baseline fit rows for all 25 dots × 5 frames.
    expect(session.getFitRowTargets()).toHaveLength(25 * 5);

    const runValDot = async () => {
      session.notifyTargetDisplayed(clock.now);
      const shown = clock.now;
      clock.now = shown + SPIKE_VALIDATION_SETTLE_MS + 1;
      for (let s = 0; s < 5; s += 1) {
        await ingestAccepted(session, clock.now + s);
      }
      clock.now = shown + SPIKE_VALIDATION_SETTLE_MS + SPIKE_VALIDATION_RECORD_MS;
      await ingestAccepted(session, clock.now);
      clock.now += 5;
    };
    for (let i = 0; i < 16; i += 1) await runValDot();
    expect(session.getSnapshot().phase).toBe("break");

    clock.now += SPIKE_BREAK_MS + 1;
    session.tick();
    expect(session.getSnapshot().phase).toBe("validation_pass2");
    for (let i = 0; i < 16; i += 1) await runValDot();

    const snap = session.getSnapshot();
    expect(snap.phase).toBe("complete");
    expect(snap.bundle).not.toBeNull();
    expect(snap.bundle!.protocol.maxPoints).toBe(SPIKE_MAX_POINTS);
    expect(snap.bundle!.counts.calibDotsAdapted).toBe(SPIKE_ADAPT_DOT_COUNT);
    expect(snap.bundle!.calibration).toHaveLength(25);
    expect(snap.bundle!.calibration.filter((d) => d.usedForAdapt === true)).toHaveLength(9);
    expect(snap.bundle!.calibration.filter((d) => d.usedForAdapt === false)).toHaveLength(16);
    expect(snap.bundle!.memory.afterCalib).not.toBeNull();
    expect(snap.bundle!.memory.afterPass1).not.toBeNull();
    expect(snap.bundle!.memory.afterPass2).not.toBeNull();
    expect(snap.bundle!.passes).toHaveLength(2);
    expect(snap.bundle!.passes[0]!.dots).toHaveLength(16);
    expect(snap.bundle!.passes[1]!.dots).toHaveLength(16);
    // No further adapt after calibration.
    expect(adaptCalls).toBe(SPIKE_ADAPT_DOT_COUNT);

    const payload = buildWebEyeTrackSpikeExport({
      bundle: snap.bundle!,
      nowMs: clock.now,
    });
    expect(Object.keys(payload)).toEqual([
      "schemaVersion",
      "exportedAtMs",
      "privacy",
      "experiment",
    ]);
    const json = webEyeTrackSpikeExportJson(payload);
    expect(json).not.toMatch(new RegExp(WEB_EYE_TRACK_SPIKE_BANNED_TERM_SOURCE, "i"));
    expect(json).toMatch(/"usedForAdapt"/);
    expect(json).toMatch(/"afterCalib"/);
    expect(json).toMatch(/"liveObjects"/);
    expect(json).toMatch(/"liveBytes"/);
    expect(Buffer.byteLength(json, "utf8")).toBeLessThan(80 * 1024);
  });

  it("native export of a complete simulated run returns saved (guard accepts every real field)", async () => {
    const clock = { now: 200_000 };
    const session = await beginSession(clock, makeFakeEngine({ stepMs: 1 }));

    const runCalibDot = async () => {
      session.notifyTargetDisplayed(clock.now);
      clock.now += SPIKE_CALIB_SETTLE_MS + 1;
      for (let s = 0; s < 5; s += 1) {
        await ingestAccepted(session, clock.now + s);
      }
      clock.now += 5;
    };
    for (let i = 0; i < 25; i += 1) await runCalibDot();

    const runValDot = async () => {
      session.notifyTargetDisplayed(clock.now);
      const shown = clock.now;
      clock.now = shown + SPIKE_VALIDATION_SETTLE_MS + 1;
      for (let s = 0; s < 5; s += 1) {
        await ingestAccepted(session, clock.now + s);
      }
      clock.now = shown + SPIKE_VALIDATION_SETTLE_MS + SPIKE_VALIDATION_RECORD_MS;
      await ingestAccepted(session, clock.now);
      clock.now += 5;
    };
    for (let i = 0; i < 16; i += 1) await runValDot();
    clock.now += SPIKE_BREAK_MS + 1;
    session.tick();
    for (let i = 0; i < 16; i += 1) await runValDot();

    const snap = session.getSnapshot();
    expect(snap.phase).toBe("complete");
    const bundle = snap.bundle!;
    expect(bundle.lastErrorMessage).toBeNull();
    expect(bundle.wetAffineMatrix).toEqual([1, 0, 0.02, 0, 1, -0.01]);
    expect(bundle.counts.calibDotsAdapted).toBe(SPIKE_ADAPT_DOT_COUNT);
    expect(bundle.calibration.filter((d) => d.usedForAdapt === true)).toHaveLength(9);
    expect(bundle.calibration.filter((d) => d.usedForAdapt === false)).toHaveLength(16);
    expect(bundle.memory.afterCalib).toEqual(
      expect.objectContaining({
        liveObjects: expect.any(Number),
        liveBytes: expect.any(Number),
      }),
    );
    expect(bundle.memory.afterPass1).toEqual(
      expect.objectContaining({
        liveObjects: expect.any(Number),
        liveBytes: expect.any(Number),
      }),
    );
    expect(bundle.memory.afterPass2).toEqual(
      expect.objectContaining({
        liveObjects: expect.any(Number),
        liveBytes: expect.any(Number),
      }),
    );
    expect(bundle.passes).toHaveLength(2);
    expect(bundle.passes[0]!.dots).toHaveLength(16);
    expect(bundle.passes[1]!.dots).toHaveLength(16);

    let savedContents = "";
    const result = await exportWebEyeTrackSpikeToNativeFile({
      bundle,
      nowMs: clock.now,
      saveFn: async (contents, defaultFilename) => {
        savedContents = contents;
        expect(defaultFilename).toMatch(/^looksy-webeyetrack-spike-\d+\.json$/);
        expect(contents).not.toMatch(
          new RegExp(WEB_EYE_TRACK_SPIKE_BANNED_TERM_SOURCE, "i"),
        );
        return "/tmp/looksy-webeyetrack-spike-guard.json";
      },
    });
    expect(result.status).toBe("saved");
    if (result.status === "saved") {
      expect(result.path).toBe("/tmp/looksy-webeyetrack-spike-guard.json");
    }
    expect(savedContents).toMatch(/"liveObjects"/);
    expect(savedContents).toMatch(/"liveBytes"/);
    expect(savedContents).toMatch(/"usedForAdapt"/);
    expect(savedContents).toMatch(/"wetAffineMatrix"/);
    expect(savedContents).toMatch(/"medianPred"/);
    expect(savedContents).toMatch(/"signedErrDeg"/);
    expect(savedContents).toMatch(/"afterCalib"/);
    expect(savedContents).toMatch(/"afterPass1"/);
    expect(savedContents).toMatch(/"afterPass2"/);
  });
});

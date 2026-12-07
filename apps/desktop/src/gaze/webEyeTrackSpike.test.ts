import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { FaceLandmarkerResult } from "@mediapipe/tasks-vision";
import {
  buildWebEyeTrackSpikeTargets,
  isWetSpikeAdaptTarget,
  SPIKE_ADAPT_DOT_COUNT,
  SPIKE_BREAKS_MS,
  SPIKE_CALIB_SETTLE_MS,
  SPIKE_CALIB_TIMEOUT_MS,
  SPIKE_MAX_POINTS,
  SPIKE_VALIDATION_PASS_COUNT,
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
  fusePlanePoints,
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
  handleWetSpikeSpaceKey,
  isWetSpikeDotOnlyPhase,
  isWetSpikeInfoPhase,
  isWetSpikeOverlayActive,
  isWetSpikeSpaceCaptureActive,
  shouldConfirmWetSpikeSpace,
  shouldUseFullscreenCalibrationPlane,
  wetSpikeAcceptsFrames,
  WET_SPIKE_INSTRUCTION_TEXT,
} from "./webEyeTrackSpikeUi";
import {
  applyAffine2x3Flat,
  fitLsAllAffine2d,
} from "./webEyeTrackSpikeRefit";

const EXPORT_SIZE_LIMIT_BYTES = 200 * 1024;

function nullMethod() {
  return { errDeg: 6.1, errHDeg: 3.1, errVDeg: 2.7, jitterDeg: 0.8 };
}

function fixtureBundle(): WebEyeTrackSpikeBundle {
  const dots = Array.from({ length: 16 }, (_, i) => ({
    targetId: `dot-${i + 1}`,
    targetNorm: { x: 0.2 + (i % 4) * 0.2, y: 0.2 + Math.floor(i / 4) * 0.2 },
    status: "ok" as const,
    acceptedFrames: 20,
    msToConfirm: 120,
    perMethod: {
      wet_raw: nullMethod(),
      wet_kalman: { errDeg: 5.8, errHDeg: 2.9, errVDeg: 2.5, jitterDeg: 0.6 },
      uv_affine_baseline: { errDeg: 7.2, errHDeg: 3.8, errVDeg: 3.2, jitterDeg: 1.1 },
      wet_refit: { errDeg: 4.1, errHDeg: 2.0, errVDeg: 1.8, jitterDeg: 0.5 },
      fused: { errDeg: 5.0, errHDeg: 2.5, errVDeg: 2.2, jitterDeg: 0.7 },
    },
    medianPred: {
      wetModel: { x: 0.21, y: 0.21 },
      wetRaw: { x: 0.22, y: 0.22 },
      wetKalman: { x: 0.215, y: 0.215 },
      baseline: { x: 0.23, y: 0.23 },
      wetRefit: { x: 0.205, y: 0.205 },
      fused: { x: 0.2175, y: 0.2175 },
    },
    signedErrDeg: {
      wetRaw: { dxDeg: 0.4, dyDeg: 0.3 },
      wetKalman: { dxDeg: 0.3, dyDeg: 0.2 },
      baseline: { dxDeg: 0.5, dyDeg: 0.4 },
      wetRefit: { dxDeg: 0.15, dyDeg: 0.1 },
      fused: { dxDeg: 0.25, dyDeg: 0.2 },
    },
  }));
  const summary = {
    wet_raw: { median: 6.1, p90: 7.2, medianH: 3.1, medianV: 2.7, medianJitter: 0.8 },
    wet_kalman: { median: 5.8, p90: 6.9, medianH: 2.9, medianV: 2.5, medianJitter: 0.6 },
    uv_affine_baseline: {
      median: 7.2,
      p90: 8.1,
      medianH: 3.8,
      medianV: 3.2,
      medianJitter: 1.1,
    },
    wet_refit: { median: 4.1, p90: 5.0, medianH: 2.0, medianV: 1.8, medianJitter: 0.5 },
    fused: { median: 5.0, p90: 6.0, medianH: 2.5, medianV: 2.2, medianJitter: 0.7 },
  };
  return {
    schemaVersion: 4,
    createdAtMs: 1,
    appGitSha: "abc123",
    upstreamCommit: "75fbd2f5f784f2eb3a39675a8dcbf1b01c697f1c",
    modelSha256: {
      modelJson: "a214f074ccd4724cf4ebf008814a05485e7eaa5faf5aaeb85e66b24a1af55688",
      group1Shard1of1: "c030a762a2d21ac0f3c59700a723b2d8790f2003b3f8e72fbe31129fcb234e58",
    },
    tfjsBackend: "webgl",
    engineConfigId: null,
    engineConfig: null,
    protocol: {
      kind: "drift",
      calibration: { settleMs: 300, acceptedFrames: 5, timeoutMs: 4000, dotCount: 25 },
      validation: {
        settleMs: 300,
        recordMs: 1000,
        timeoutMs: 3000,
        minAcceptedFrames: 5,
        dotCount: 16,
        passCount: 4,
      },
      breaksMs: [180_000, 180_000, 240_000],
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
    wetRefitMatrix: [1, 0, 0, 0, 1, 0],
    geometricRefitMatrix: [1, 0, 0, 0, 1, 0],
    wetRefitDroppedIds: [],
    refitMethod: "ls_all",
    memory: {
      afterCalib: { liveObjects: 120, liveBytes: 4_000_000 },
      afterPasses: [
        { liveObjects: 122, liveBytes: 4_100_000 },
        { liveObjects: 124, liveBytes: 4_200_000 },
        { liveObjects: 126, liveBytes: 4_300_000 },
        { liveObjects: 128, liveBytes: 4_400_000 },
      ],
    },
    timing: {
      medianStepMs: 11,
      p90StepMs: 18,
      effectiveFps: 28,
      recordWindowFps: 30,
    },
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
    passes: [1, 2, 3, 4].map((pass) => ({
      pass,
      minutesSinceCalibration: pass === 1 ? 0 : pass === 2 ? 3 : pass === 3 ? 6 : 10,
      dots,
      summaryByMethod: summary,
    })),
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
  let stepCount = 0;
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
      stepCount += 1;
      // Vary predictions so post-calib wet_refit has a solvable point cloud.
      const gx = ((stepCount * 7) % 25) / 24;
      const gy = ((stepCount * 11) % 25) / 24;
      const model: [number, number] = [gx - 0.5, gy - 0.5];
      return {
        facialLandmarks: [],
        faceRt: {} as GazeResult["faceRt"],
        faceBlendshapes: [],
        eyePatch: fakeImageData(),
        headVector: [0, 0, 1],
        faceOrigin3D: [0, 0, 0.5],
        metric_transform: {} as GazeResult["metric_transform"],
        gazeState: "open",
        normPogModel: model,
        normPogRaw: model,
        normPog: model,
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
  expect(session.getSnapshot().phase).toBe("instructions");
  session.confirmAttention(clock.now);
  clock.now += 1;
  expect(session.getSnapshot().phase).toBe("calibration");
  return session;
}

/** Show the current dot and press Space after `confirmDelayMs`. */
function showAndConfirm(
  session: WebEyeTrackSpikeSession,
  clock: { now: number },
  confirmDelayMs = 80,
) {
  session.notifyTargetDisplayed(clock.now);
  expect(session.getSnapshot().awaitingConfirm).toBe(true);
  clock.now += confirmDelayMs;
  session.confirmAttention(clock.now);
  expect(session.getSnapshot().awaitingConfirm).toBe(false);
}

async function runCalibDot(
  session: WebEyeTrackSpikeSession,
  clock: { now: number },
) {
  showAndConfirm(session, clock);
  clock.now += SPIKE_CALIB_SETTLE_MS + 1;
  for (let s = 0; s < 5; s += 1) {
    await ingestAccepted(session, clock.now + s);
  }
  clock.now += 5;
}

async function runValDot(
  session: WebEyeTrackSpikeSession,
  clock: { now: number },
) {
  showAndConfirm(session, clock);
  const confirmed = clock.now;
  clock.now = confirmed + SPIKE_VALIDATION_SETTLE_MS + 1;
  for (let s = 0; s < 5; s += 1) {
    await ingestAccepted(session, clock.now + s);
  }
  clock.now = confirmed + SPIKE_VALIDATION_SETTLE_MS + SPIKE_VALIDATION_RECORD_MS;
  await ingestAccepted(session, clock.now);
  clock.now += 5;
}

async function ingestAccepted(
  session: WebEyeTrackSpikeSession,
  timestampMs: number,
) {
  return session.ingest({
    frame: fakeImageData(),    features: openFaceFeatures(timestampMs),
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
    expect(plan.validationPasses).toHaveLength(SPIKE_VALIDATION_PASS_COUNT);
    expect(plan.pass1).toHaveLength(16);
    expect(plan.pass2).toHaveLength(16);
    expect(SPIKE_BREAKS_MS).toEqual([180_000, 180_000, 240_000]);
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
    expect(Buffer.byteLength(json, "utf8")).toBeLessThan(EXPORT_SIZE_LIMIT_BYTES);
  });

  it("fused is the plane-normalized mean of wet_refit and baseline", () => {
    const wetRefit = { x: 0.2, y: 0.4 };
    const baseline = { x: 0.6, y: 0.8 };
    const fused = fusePlanePoints(wetRefit, baseline)!;
    expect(fused.x).toBeCloseTo(0.4, 10);
    expect(fused.y).toBeCloseTo(0.6, 10);
    expect(fusePlanePoints(null, baseline)).toBeNull();
    expect(fusePlanePoints(wetRefit, null)).toBeNull();
    const fixture = fixtureBundle().passes[0]!.dots[0]!;
    expect(fixture.medianPred.fused).toEqual(
      fusePlanePoints(fixture.medianPred.wetRefit, fixture.medianPred.baseline),
    );
  });

  it("no-network strings in vendored and spike code", () => {
    const roots = [
      "src/vendor/webeyetrack",
      "src/gaze/webEyeTrackSpikeSession.ts",
      "src/gaze/webEyeTrackSpikeTargets.ts",
      "src/gaze/webEyeTrackSpikeExport.ts",
      "src/gaze/webEyeTrackSpikeUi.ts",
      "src/gaze/webEyeTrackSpikeRefit.ts",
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
      for (let d = 0; d < 25; d += 1) {
        showAndConfirm(session, clock);
        const confirmed = clock.now;
        clock.now = confirmed + SPIKE_CALIB_SETTLE_MS + 1;
        for (let s = 0; s < 5; s += 1) {
          await ingestAccepted(session, clock.now + s);
        }
        clock.now += 10;
      }
      expect(session.getSnapshot().phase).toBe("validation_pass1");
      showAndConfirm(session, clock);
      const confirmed = clock.now;
      clock.now = confirmed + SPIKE_VALIDATION_SETTLE_MS + 1;
      for (let i = 0; i < 5; i += 1) {
        await ingestAccepted(session, clock.now + i);
      }
      expect(session.getSnapshot().index).toBe(0);
      expect(session.getSnapshot().collected).toBe(5);
      clock.now = confirmed + SPIKE_VALIDATION_SETTLE_MS + SPIKE_VALIDATION_RECORD_MS;
      await ingestAccepted(session, clock.now);
      expect(session.getSnapshot().index).toBe(1);
      expect(session.getSnapshot().collected).toBe(0);
    }
  });

  it("skips validation and calibration dots on timeout and counts them", async () => {
    const clock = { now: 5_000 };
    const session = await beginSession(clock);
    showAndConfirm(session, clock);
    const confirmed = clock.now;
    clock.now = confirmed + SPIKE_CALIB_TIMEOUT_MS + 1;
    await ingestAccepted(session, clock.now);
    expect(session.getSnapshot().index).toBe(1);
    expect(session.getSnapshot().bundle).toBeNull();
    while (session.getSnapshot().phase === "calibration") {
      showAndConfirm(session, clock);
      clock.now = clock.now + SPIKE_CALIB_TIMEOUT_MS + 1;
      await ingestAccepted(session, clock.now);
    }
    expect(session.getSnapshot().phase).toBe("validation_pass1");
    expect(session.getSnapshot().index).toBe(0);

    showAndConfirm(session, clock);
    const valConfirmed = clock.now;
    clock.now = valConfirmed + SPIKE_VALIDATION_SETTLE_MS + SPIKE_VALIDATION_TIMEOUT_MS;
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
    showAndConfirm(session, clock);
    const confirmed = clock.now;
    clock.now = confirmed + SPIKE_CALIB_SETTLE_MS + 1;
    await ingestAccepted(session, clock.now);
    await ingestAccepted(session, clock.now + 1);
    clock.now = confirmed + SPIKE_CALIB_TIMEOUT_MS + 1;
    await ingestAccepted(session, clock.now);
    expect(session.getSnapshot().index).toBe(1);
    const second = session.getSnapshot().current!;
    expect(second.id).not.toBe(first.id);

    showAndConfirm(session, clock);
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
    showAndConfirm(session, clock);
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

  it("wetSpikeAcceptsFrames covers calibration and all validation passes", () => {
    expect(wetSpikeAcceptsFrames("calibration")).toBe(true);
    expect(wetSpikeAcceptsFrames("validation_pass1")).toBe(true);
    expect(wetSpikeAcceptsFrames("validation_pass2")).toBe(true);
    expect(wetSpikeAcceptsFrames("validation_pass3")).toBe(true);
    expect(wetSpikeAcceptsFrames("validation_pass4")).toBe(true);
    expect(wetSpikeAcceptsFrames("break")).toBe(false);
    expect(wetSpikeAcceptsFrames("break_ready")).toBe(false);
    expect(wetSpikeAcceptsFrames("instructions")).toBe(false);
    expect(wetSpikeAcceptsFrames("analyzing")).toBe(false);
    expect(wetSpikeAcceptsFrames("complete")).toBe(false);
  });

  it("CalibrationPanel does not hard-code validation_pass2 in the ingest gate", () => {
    const src = readFileSync("src/components/CalibrationPanel.tsx", "utf8");
    expect(src).not.toContain("validation_pass2");
  });

  it("applies the fullscreen plane class while wetspike overlay phases are active", () => {
    for (const phase of [
      "preparing",
      "instructions",
      "calibration",
      "validation_pass1",
      "break",
      "break_ready",
      "validation_pass2",
      "validation_pass3",
      "validation_pass4",
      "analyzing",
    ] as const) {
      expect(isWetSpikeOverlayActive(phase)).toBe(true);
      expect(shouldUseFullscreenCalibrationPlane("wetspike", true)).toBe(true);
    }
    expect(isWetSpikeOverlayActive("idle")).toBe(false);
    expect(shouldUseFullscreenCalibrationPlane("wetspike", false)).toBe(false);
    expect(shouldUseFullscreenCalibrationPlane("calibration", true)).toBe(false);
    expect(shouldUseFullscreenCalibrationPlane("fullscreen", true)).toBe(true);
    expect(isWetSpikeDotOnlyPhase("calibration")).toBe(true);
    expect(isWetSpikeDotOnlyPhase("validation_pass1")).toBe(true);
    expect(isWetSpikeDotOnlyPhase("break")).toBe(false);
    expect(isWetSpikeInfoPhase("break")).toBe(true);
    expect(isWetSpikeInfoPhase("break_ready")).toBe(true);
    expect(isWetSpikeInfoPhase("instructions")).toBe(true);
    expect(shouldConfirmWetSpikeSpace("break_ready", false)).toBe(true);
    expect(WET_SPIKE_INSTRUCTION_TEXT).toMatch(/press Space/i);
  });

  it("skips a calibration dot when adapt throws, clears cache, and advances", async () => {
    const clock = { now: 90_000 };
    const session = await beginSession(
      clock,
      makeFakeEngine({ throwOnAdapt: "disposed tensor reused" }),
    );
    showAndConfirm(session, clock);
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
    expect(Buffer.byteLength(json, "utf8")).toBeLessThan(EXPORT_SIZE_LIMIT_BYTES);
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
    showAndConfirm(session, clock);
    const confirmed = clock.now;
    clock.now = confirmed + SPIKE_CALIB_SETTLE_MS + 1;
    const snap = await ingestAccepted(session, clock.now);
    expect(snap).not.toBeNull();
    expect(snap!.counts.engineErrors).toBe(1);
    expect(snap!.lastErrorMessage).toBe("tfjs kernel exploded");
    expect(snap!.index).toBe(0);
    expect(snap!.acceptedTotal).toBe(0);

    clock.now = confirmed + SPIKE_CALIB_TIMEOUT_MS + 1;
    const afterTimeout = await ingestAccepted(session, clock.now);
    expect(afterTimeout!.index).toBe(1);
    expect(afterTimeout!.counts.engineErrors).toBeGreaterThanOrEqual(1);
    expect(afterTimeout!.phase).toBe("calibration");
  });

  it("Space during recording is prevented and never confirms; e.repeat never confirms", async () => {
    const clock = { now: 55_000 };
    const session = await beginSession(clock);
    showAndConfirm(session, clock);
    clock.now += SPIKE_CALIB_SETTLE_MS + 1;
    await ingestAccepted(session, clock.now);
    const before = session.getSnapshot();
    expect(before.awaitingConfirm).toBe(false);
    expect(before.phase).toBe("calibration");

    let prevented = false;
    let confirmCalls = 0;
    const duringRecord = handleWetSpikeSpaceKey({
      phase: before.phase,
      awaitingConfirm: before.awaitingConfirm,
      repeat: false,
      preventDefault: () => {
        prevented = true;
      },
      confirm: () => {
        confirmCalls += 1;
        session.confirmAttention(clock.now);
      },
    });
    expect(duringRecord).toEqual({ prevented: true, confirmed: false });
    expect(prevented).toBe(true);
    expect(confirmCalls).toBe(0);
    expect(session.getSnapshot().phase).toBe("calibration");
    expect(session.getSnapshot().index).toBe(before.index);

    let repeatConfirmed = false;
    const repeatResult = handleWetSpikeSpaceKey({
      phase: "instructions",
      awaitingConfirm: false,
      repeat: true,
      preventDefault: () => {},
      confirm: () => {
        repeatConfirmed = true;
      },
    });
    expect(repeatResult).toEqual({ prevented: true, confirmed: false });
    expect(repeatConfirmed).toBe(false);

    let awaitingRepeatConfirmed = false;
    const awaitingRepeat = handleWetSpikeSpaceKey({
      phase: "calibration",
      awaitingConfirm: true,
      repeat: true,
      preventDefault: () => {},
      confirm: () => {
        awaitingRepeatConfirmed = true;
      },
    });
    expect(awaitingRepeat).toEqual({ prevented: true, confirmed: false });
    expect(awaitingRepeatConfirmed).toBe(false);

    expect(isWetSpikeSpaceCaptureActive("calibration")).toBe(true);
    expect(isWetSpikeSpaceCaptureActive("break")).toBe(true);
    expect(isWetSpikeSpaceCaptureActive("break_ready")).toBe(true);
    expect(isWetSpikeSpaceCaptureActive("idle")).toBe(false);
    expect(isWetSpikeSpaceCaptureActive("complete")).toBe(false);
    expect(isWetSpikeSpaceCaptureActive("cancelled")).toBe(false);

    let breakReadyConfirmed = false;
    const breakReady = handleWetSpikeSpaceKey({
      phase: "break_ready",
      awaitingConfirm: false,
      repeat: false,
      preventDefault: () => {},
      confirm: () => {
        breakReadyConfirmed = true;
      },
    });
    expect(breakReady).toEqual({ prevented: true, confirmed: true });
    expect(breakReadyConfirmed).toBe(true);

    let breakDuringCountdown = false;
    const duringBreak = handleWetSpikeSpaceKey({
      phase: "break",
      awaitingConfirm: false,
      repeat: false,
      preventDefault: () => {},
      confirm: () => {
        breakDuringCountdown = true;
      },
    });
    expect(duringBreak).toEqual({ prevented: true, confirmed: false });
    expect(breakDuringCountdown).toBe(false);
  });

  it("Space gating: no samples before confirm; timeout counted from Space; msToConfirm exported", async () => {
    const clock = { now: 50_000 };
    const session = await beginSession(clock);
    session.notifyTargetDisplayed(clock.now);
    const shown = clock.now;
    clock.now = shown + SPIKE_CALIB_SETTLE_MS + SPIKE_CALIB_TIMEOUT_MS + 1;
    await ingestAccepted(session, clock.now);
    // Still on same dot — timeout does not run before Space.
    expect(session.getSnapshot().index).toBe(0);
    expect(session.getSnapshot().awaitingConfirm).toBe(true);
    expect(session.getFitRowTargets()).toHaveLength(0);

    clock.now = shown + 250;
    session.confirmAttention(clock.now);
    expect(session.getSnapshot().awaitingConfirm).toBe(false);
    clock.now += SPIKE_CALIB_SETTLE_MS + 1;
    for (let s = 0; s < 5; s += 1) {
      await ingestAccepted(session, clock.now + s);
    }
    expect(session.getSnapshot().index).toBe(1);
    const calib = (
      session as unknown as { calibDots: Array<{ msToConfirm: number | null }> }
    ).calibDots;
    expect(calib[0]!.msToConfirm).toBe(250);
  });

  it("ls_all affine recovers known transform to 1e-6 and drops no dots", () => {
    // True affine: x' = 1.1 x + 0.05, y' = 0.9 y - 0.02
    const trueFlat = [1.1, 0, 0.05, 0, 0.9, -0.02];
    const points = Array.from({ length: 25 }, (_, i) => {
      const x = 0.1 + (i % 5) * 0.2;
      const y = 0.1 + Math.floor(i / 5) * 0.2;
      const dst = applyAffine2x3Flat(trueFlat, { x, y });
      return { id: `p-${i}`, src: { x, y }, dst };
    });
    const fit = fitLsAllAffine2d({ points });
    expect(fit.droppedIds).toEqual([]);
    expect(fit.keptIds).toHaveLength(25);
    for (let i = 0; i < 6; i += 1) {
      expect(Math.abs(fit.matrixFlat[i]! - trueFlat[i]!)).toBeLessThan(1e-6);
    }
  });

  /** Break must finish countdown AND receive Space before the next pass starts. */
  function advanceBreakToNextPass(
    session: WebEyeTrackSpikeSession,
    clock: { now: number },
    _breakMs: number,
    nextPass: number,
  ) {
    expect(session.getSnapshot().phase).toBe("break");
    session.confirmAttention(clock.now);
    expect(session.getSnapshot().phase).toBe("break");
    const remaining = session.getSnapshot().breakRemainingMs;
    expect(remaining).toBeGreaterThan(0);
    clock.now += remaining - 1;
    session.tick();
    expect(session.getSnapshot().phase).toBe("break");
    clock.now += 2;
    session.tick();
    expect(session.getSnapshot().phase).toBe("break_ready");
    session.tick();
    expect(session.getSnapshot().phase).toBe("break_ready");
    session.confirmAttention(clock.now);
    expect(session.getSnapshot().phase).toBe(`validation_pass${nextPass}`);
  }

  it("runs a full 4-pass drift protocol and stays under the export size limit", async () => {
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

    for (let i = 0; i < 25; i += 1) await runCalibDot(session, clock);
    expect(session.getSnapshot().phase).toBe("validation_pass1");
    expect(adaptCalls).toBe(SPIKE_ADAPT_DOT_COUNT);
    expect(session.getSnapshot().counts.calibDotsAdapted).toBe(SPIKE_ADAPT_DOT_COUNT);
    expect(session.getFitRowTargets()).toHaveLength(25 * 5);

    for (let i = 0; i < 16; i += 1) await runValDot(session, clock);
    advanceBreakToNextPass(session, clock, SPIKE_BREAKS_MS[0]!, 2);
    for (let i = 0; i < 16; i += 1) await runValDot(session, clock);
    advanceBreakToNextPass(session, clock, SPIKE_BREAKS_MS[1]!, 3);
    for (let i = 0; i < 16; i += 1) await runValDot(session, clock);
    advanceBreakToNextPass(session, clock, SPIKE_BREAKS_MS[2]!, 4);
    for (let i = 0; i < 16; i += 1) await runValDot(session, clock);

    const snap = session.getSnapshot();
    expect(snap.phase).toBe("complete");
    expect(snap.bundle).not.toBeNull();
    expect(snap.bundle!.schemaVersion).toBe(4);
    expect(snap.bundle!.engineConfigId).toBeNull();
    expect(snap.bundle!.timing.recordWindowFps).not.toBeNull();
    expect(snap.bundle!.protocol.kind).toBe("drift");
    expect(snap.bundle!.protocol.maxPoints).toBe(SPIKE_MAX_POINTS);
    expect(snap.bundle!.protocol.calibration.settleMs).toBe(300);
    expect(snap.bundle!.protocol.validation.passCount).toBe(4);
    expect(snap.bundle!.protocol.breaksMs).toEqual([180_000, 180_000, 240_000]);
    expect(snap.bundle!.counts.calibDotsAdapted).toBe(SPIKE_ADAPT_DOT_COUNT);
    expect(snap.bundle!.calibration).toHaveLength(25);
    expect(snap.bundle!.calibration.every((d) => d.msToConfirm != null)).toBe(true);
    expect(snap.bundle!.wetRefitMatrix).not.toBeNull();
    expect(snap.bundle!.wetRefitMatrix).toHaveLength(6);
    expect(snap.bundle!.wetRefitDroppedIds).toEqual([]);
    expect(snap.bundle!.refitMethod).toBe("ls_all");
    expect(snap.bundle!.passes).toHaveLength(4);
    expect(snap.bundle!.passes.every((p) => p.dots.length === 16)).toBe(true);
    expect(snap.bundle!.passes[0]!.minutesSinceCalibration).toBe(0);
    expect(snap.bundle!.passes[0]!.summaryByMethod.wet_refit).toBeDefined();
    expect(snap.bundle!.passes[0]!.summaryByMethod.fused).toBeDefined();
    expect(snap.bundle!.passes[0]!.dots[0]!.medianPred.wetRefit).not.toBeNull();
    expect(snap.bundle!.passes[0]!.dots[0]!.medianPred.fused).not.toBeNull();
    expect(adaptCalls).toBe(SPIKE_ADAPT_DOT_COUNT);

    const payload = buildWebEyeTrackSpikeExport({
      bundle: snap.bundle!,
      nowMs: clock.now,
    });
    const json = webEyeTrackSpikeExportJson(payload);
    expect(json).not.toMatch(new RegExp(WEB_EYE_TRACK_SPIKE_BANNED_TERM_SOURCE, "i"));
    expect(json).toMatch(/"msToConfirm"/);
    expect(json).toMatch(/"wet_refit"/);
    expect(json).toMatch(/"fused"/);
    expect(json).toMatch(/"minutesSinceCalibration"/);
    expect(json).toMatch(/"breaksMs"/);
    expect(json).toMatch(/"wetRefitMatrix"/);
    expect(json).toMatch(/"wetRefitDroppedIds"/);
    expect(Buffer.byteLength(json, "utf8")).toBeLessThan(EXPORT_SIZE_LIMIT_BYTES);
  });

  it("native export of a complete 4-pass simulated run returns saved", async () => {
    const clock = { now: 200_000 };
    const session = await beginSession(clock, makeFakeEngine({ stepMs: 1 }));

    for (let i = 0; i < 25; i += 1) await runCalibDot(session, clock);

    for (let pass = 1; pass <= SPIKE_VALIDATION_PASS_COUNT; pass += 1) {
      expect(session.getSnapshot().phase).toBe(`validation_pass${pass}`);
      for (let i = 0; i < 16; i += 1) await runValDot(session, clock);
      if (pass < SPIKE_VALIDATION_PASS_COUNT) {
        advanceBreakToNextPass(session, clock, SPIKE_BREAKS_MS[pass - 1]!, pass + 1);
      }
    }

    const snap = session.getSnapshot();
    expect(snap.phase).toBe("complete");
    const bundle = snap.bundle!;
    expect(bundle.schemaVersion).toBe(4);
    expect(bundle.lastErrorMessage).toBeNull();
    expect(bundle.wetAffineMatrix).toEqual([1, 0, 0.02, 0, 1, -0.01]);
    expect(bundle.wetRefitMatrix).toHaveLength(6);
    expect(bundle.counts.calibDotsAdapted).toBe(SPIKE_ADAPT_DOT_COUNT);
    expect(bundle.calibration.filter((d) => d.usedForAdapt === true)).toHaveLength(9);
    expect(bundle.calibration.filter((d) => d.usedForAdapt === false)).toHaveLength(16);
    expect(bundle.memory.afterCalib).toEqual(
      expect.objectContaining({
        liveObjects: expect.any(Number),
        liveBytes: expect.any(Number),
      }),
    );
    expect(bundle.memory.afterPasses).toHaveLength(4);
    expect(bundle.passes).toHaveLength(4);
    expect(bundle.passes.map((p) => p.pass)).toEqual([1, 2, 3, 4]);
    expect(bundle.protocol.breaksMs).toEqual([...SPIKE_BREAKS_MS]);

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
        expect(Buffer.byteLength(contents, "utf8")).toBeLessThan(EXPORT_SIZE_LIMIT_BYTES);
        return "/tmp/looksy-webeyetrack-spike-guard.json";
      },
    });
    expect(result.status).toBe("saved");
    if (result.status === "saved") {
      expect(result.path).toBe("/tmp/looksy-webeyetrack-spike-guard.json");
    }
    expect(savedContents).toMatch(/"msToConfirm"/);
    expect(savedContents).toMatch(/"wet_refit"/);
    expect(savedContents).toMatch(/"fused"/);
    expect(savedContents).toMatch(/"minutesSinceCalibration"/);
    expect(savedContents).toMatch(/"wetRefitMatrix"/);
    expect(savedContents).toMatch(/"wetRefitDroppedIds"/);
    expect(savedContents).toMatch(/"liveObjects"/);
    expect(savedContents).toMatch(/"usedForAdapt"/);
  });
});

describe("Task 04.3b spike start session lifecycle", () => {
  it("quick and full spike start with fake engine reach calibration (not cancelled)", async () => {
    for (const protocolKind of ["quick", "drift"] as const) {
      const clock = { now: 1000 };
      const session = new WebEyeTrackSpikeSession({
        nowMs: () => clock.now,
        appGitSha: "testsha",
        protocolKind,
        createEngine: makeFakeEngine(),
      });
      session.markPreparing();
      expect(session.getSnapshot().phase).toBe("preparing");
      // Simulate GazeEngine created after fullscreen — factory set on same instance.
      session.setEngineFactory(makeFakeEngine());
      const started = await session.loadAndStart({
        seed: 7,
        maxPoints: SPIKE_MAX_POINTS,
        protocolKind,
        ...frozenFixtures(),
      });
      expect(started.phase).toBe("instructions");
      expect(started.phase).not.toBe("cancelled");
      session.confirmAttention(clock.now);
      expect(session.getSnapshot().phase).toBe("calibration");
      expect(session.getSnapshot().phase).not.toBe("cancelled");
    }
  });

  it("loadAndStart without markPreparing surfaces a restart message", async () => {
    const session = new WebEyeTrackSpikeSession({
      nowMs: () => 1,
      createEngine: makeFakeEngine(),
    });
    expect(session.getSnapshot().phase).toBe("idle");
    const snap = await session.loadAndStart({
      seed: 1,
      maxPoints: SPIKE_MAX_POINTS,
      ...frozenFixtures(),
    });
    expect(snap.phase).not.toBe("instructions");
    expect(snap.phase).not.toBe("calibration");
    expect(snap.message ?? "").toMatch(/not preparing|restart/i);
  });
});

describe("Task 04.3d C8 full-res MediaPipe + quick export meta", () => {
  it("C8 uses full-resolution MediaPipe input (C4 twin otherwise)", async () => {
    const { ENGINE_BENCHMARK_SUITE, QUICK_CHECK_ENGINE_CONFIGS } = await import(
      "./engine/benchmarkConfigs"
    );
    const c8 = ENGINE_BENCHMARK_SUITE.find((c) => c.id === "C8");
    const c4 = ENGINE_BENCHMARK_SUITE.find((c) => c.id === "C4");
    expect(c8).toBeDefined();
    expect(c4).toBeDefined();
    expect(c8!.config.mediapipeInput).toBe("full");
    expect(c4!.config.mediapipeInput).toBe("downscale_640x360");
    expect(c8!.config.inferenceIntervalMs).toBe(c4!.config.inferenceIntervalMs);
    expect(c8!.config.delegate).toBe(c4!.config.delegate);
    expect(c8!.config.cropReadback).toBe(c4!.config.cropReadback);
    expect(c8!.config.useWetWorker).toBe(c4!.config.useWetWorker);
    expect(ENGINE_BENCHMARK_SUITE.map((c) => c.id)).toEqual([
      "C4",
      "C6",
      "C7",
      "C8",
    ]);
    // C8 is benchmark-only — not in the quick-check selector.
    expect(QUICK_CHECK_ENGINE_CONFIGS.map((c) => c.id)).toEqual(["C4"]);
  });

  it("quick-run export contains engineConfigId and full engine config", async () => {
    const { QUICK_CHECK_ENGINE_CONFIGS } = await import("./engine/benchmarkConfigs");
    const c4 = QUICK_CHECK_ENGINE_CONFIGS[0]!;
    const clock = { now: 50_000 };
    const session = new WebEyeTrackSpikeSession({
      nowMs: () => clock.now,
      appGitSha: "testsha",
      protocolKind: "quick",
      createEngine: makeFakeEngine({ stepMs: 1 }),
    });
    session.markPreparing();
    session.setEngineConfigMeta(c4.id, c4.config);
    await session.loadAndStart({
      seed: 9,
      maxPoints: SPIKE_MAX_POINTS,
      protocolKind: "quick",
      ...frozenFixtures(),
    });
    session.confirmAttention(clock.now);
    clock.now += 1;
    for (let i = 0; i < 25; i += 1) await runCalibDot(session, clock);
    expect(session.getSnapshot().phase).toBe("validation_pass1");
    for (let i = 0; i < 16; i += 1) await runValDot(session, clock);
    const snap = session.getSnapshot();
    expect(snap.phase).toBe("complete");
    expect(snap.bundle).not.toBeNull();
    expect(snap.bundle!.engineConfigId).toBe("C4");
    expect(snap.bundle!.engineConfig).toEqual(c4.config);
    expect(snap.bundle!.refitMethod).toBe("ls_all");
    expect(snap.bundle!.wetRefitDroppedIds).toEqual([]);
    expect(snap.bundle!.timing.recordWindowFps).toBeGreaterThan(0);
    const json = webEyeTrackSpikeExportJson(
      buildWebEyeTrackSpikeExport({ bundle: snap.bundle!, nowMs: clock.now }),
    );
    expect(json).toMatch(/"engineConfigId":"C4"/);
    expect(json).toMatch(/"refitMethod":"ls_all"/);
    expect(json).toMatch(/"recordWindowFps"/);
  });
});

describe("Task 04.3e defaults + recordWindowFps settle exclusion", () => {
  it("default config is C4 for quick check, GazeEngine, and live tracking", async () => {
    const {
      DEFAULT_ENGINE_CONFIG_ID,
      QUICK_CHECK_ENGINE_CONFIGS,
      ENGINE_BENCHMARK_SUITE,
    } = await import("./engine/benchmarkConfigs");
    const { DEFAULT_GAZE_ENGINE_CONFIG } = await import("./engine/types");
    const c4 = ENGINE_BENCHMARK_SUITE.find((c) => c.id === "C4")!;
    expect(DEFAULT_ENGINE_CONFIG_ID).toBe("C4");
    expect(QUICK_CHECK_ENGINE_CONFIGS).toHaveLength(1);
    expect(QUICK_CHECK_ENGINE_CONFIGS[0]!.id).toBe("C4");
    expect(DEFAULT_GAZE_ENGINE_CONFIG).toEqual(c4.config);
    const { TrackingController } = await import("../tracking/trackingController");
    const controller = new TrackingController();
    expect(controller.getInferenceIntervalMs()).toBe(33);
    expect(controller.isMediapipeDownscale()).toBe(true);
  });

  it("recordWindowFps ignores frames from the settle period", async () => {
    const clock = { now: 80_000 };
    const session = new WebEyeTrackSpikeSession({
      nowMs: () => clock.now,
      appGitSha: "testsha",
      protocolKind: "quick",
      createEngine: makeFakeEngine({ stepMs: 1 }),
    });
    session.markPreparing();
    await session.loadAndStart({
      seed: 3,
      maxPoints: SPIKE_MAX_POINTS,
      protocolKind: "quick",
      ...frozenFixtures(),
    });
    session.confirmAttention(clock.now);
    clock.now += 1;
    for (let i = 0; i < 25; i += 1) await runCalibDot(session, clock);
    expect(session.getSnapshot().phase).toBe("validation_pass1");

    // First validation dot: settle-period timestamps must not count.
    showAndConfirm(session, clock);
    const confirmed = clock.now;
    const settleEnd = confirmed + SPIKE_VALIDATION_SETTLE_MS;
    const recordEnd = settleEnd + SPIKE_VALIDATION_RECORD_MS;
    // Gate uses wall clock — advance past settle so ingest runs.
    clock.now = settleEnd + 1;
    // Timestamps still inside settle → ignored for recordWindowFps.
    for (let s = 0; s < 5; s += 1) {
      await ingestAccepted(session, confirmed + 10 + s);
    }
    // Exactly 10 frames inside the 1000 ms record window.
    for (let s = 0; s < 10; s += 1) {
      await ingestAccepted(session, settleEnd + 50 + s * 80);
    }
    clock.now = recordEnd;
    await ingestAccepted(session, recordEnd);
    // Dot should have advanced (11th frame at boundary may also count).
    expect(session.getSnapshot().index).toBeGreaterThanOrEqual(1);

    for (let i = 1; i < 16; i += 1) await runValDot(session, clock);
    const snap = session.getSnapshot();
    expect(snap.phase).toBe("complete");
    // Settle stamps ignored: record-window fps is from record-window frames only.
    // First dot had 10 (or 11 with boundary) frames in 1000 ms → ~10–11 fps;
    // remaining dots via runValDot accept 6 frames → 6 fps. Median of those.
    expect(snap.bundle!.timing.recordWindowFps).toBeGreaterThanOrEqual(6);
    expect(snap.bundle!.timing.recordWindowFps).toBeLessThan(20);
    // If settle frames had been counted, first-dot fps would be ≥15 and could
    // pull the median higher; assert settle stamps did not inflate past 11.
    const counts = (
      session as unknown as { recordWindowAcceptedCounts: number[] }
    ).recordWindowAcceptedCounts;
    expect(counts[0]).toBeLessThanOrEqual(11);
    expect(counts[0]).toBeGreaterThanOrEqual(10);
  });
});

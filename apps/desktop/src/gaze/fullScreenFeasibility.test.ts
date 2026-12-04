import { describe, expect, it } from "vitest";
import { isFitEligibleTargetId } from "./fitCalibration";
import {
  analyzeFullScreenFeasibility,
  pxToVisualDegrees,
} from "./fullScreenFeasibility";
import {
  allowlistFullScreenFeasibility,
  buildFullScreenFeasibilityExport,
  fullScreenFeasibilityExportJson,
} from "./fullScreenFeasibilityExport";
import { FullScreenFeasibilitySession } from "./fullScreenFeasibilitySession";
import {
  fullScreenFeasibilityPlan,
  isJitterBlockId,
  JITTER_FIXATION_MS,
} from "./fullScreenFeasibilityTargets";
import type { RawHeadPoseObservation } from "./fullScreenFeasibility";
import { POSE_CONVENTION_VERSION } from "../tracking/headPoseGeometry";
import { MESH, type FaceFeaturesV1 } from "./types";

function meshForGaze(
  uBias: number,
  vBias: number,
  t = 1,
  pose?: { yaw: number; pitch: number; roll?: number } | null,
): FaceFeaturesV1 {
  const face = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5 }));
  face[MESH.LEFT_EYE_OUTER] = { x: 0.3, y: 0.4 };
  face[MESH.LEFT_EYE_INNER] = { x: 0.4, y: 0.4 };
  face[MESH.LEFT_EYE_UPPER] = { x: 0.35, y: 0.38 };
  face[MESH.LEFT_EYE_LOWER] = { x: 0.35, y: 0.42 };
  face[MESH.RIGHT_EYE_INNER] = { x: 0.6, y: 0.4 };
  face[MESH.RIGHT_EYE_OUTER] = { x: 0.7, y: 0.4 };
  face[MESH.RIGHT_EYE_UPPER] = { x: 0.65, y: 0.38 };
  face[MESH.RIGHT_EYE_LOWER] = { x: 0.65, y: 0.42 };
  face[MESH.LEFT_IRIS_CENTER] = {
    x: 0.3 + 0.1 * (0.5 + uBias),
    y: 0.4 + 0.05 * vBias,
  };
  face[MESH.RIGHT_IRIS_CENTER] = {
    x: 0.6 + 0.1 * (0.5 + uBias),
    y: 0.4 + 0.05 * vBias,
  };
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
    head_pose:
      pose === null
        ? null
        : {
            yaw: pose?.yaw ?? 0,
            pitch: pose?.pitch ?? 0,
            roll: pose?.roll ?? 0,
          },
    face_confidence: 1,
  };
}

function poseForBlock(blockId: string | null | undefined) {
  if (!blockId) return { yaw: 0, pitch: 0 };
  if (blockId.includes("pitch_up")) return { yaw: 0, pitch: 14 };
  if (blockId.includes("pitch_down")) return { yaw: 0, pitch: -14 };
  if (blockId.includes("yaw_left")) return { yaw: -16, pitch: 0 };
  if (blockId.includes("yaw_right")) return { yaw: 16, pitch: 0 };
  return { yaw: 0, pitch: 0 };
}

function makeRaw(seed = 311): {
  raw: RawHeadPoseObservation[];
  targets: ReturnType<typeof fullScreenFeasibilityPlan>;
} {
  const targets = fullScreenFeasibilityPlan({ seed });
  const raw: RawHeadPoseObservation[] = [];
  let t = 1000;
  for (const target of targets) {
    const displayed = t;
    const settleEnds = displayed + 600;
    t = settleEnds + 100;
    const pose = poseForBlock(target.blockId);
    const samples = isJitterBlockId(target.blockId) ? 40 : 3;
    for (let k = 0; k < samples; k += 1) {
      const uObs = target.x - 0.5 + pose.yaw * 0.018;
      const vObs = target.y - 0.5 + pose.pitch * 0.022;
      const face = meshForGaze(uObs, vObs, t, pose);
      raw.push({
        targetId: target.id,
        target: { x: target.x, y: target.y },
        revisitOf: target.revisitOf ?? null,
        blockId: target.blockId ?? null,
        headCue: target.headCue ?? null,
        displayedAtMs: displayed,
        settleEndsAtMs: settleEnds,
        acceptedAtMs: t,
        featureTimestampMs: t,
        render: null,
        face,
      });
      t += isJitterBlockId(target.blockId) ? 250 : 40;
    }
  }
  return { raw, targets };
}

const frozenDisplay = {
  window: {
    outerX: 0,
    outerY: 0,
    outerWidth: 1440,
    outerHeight: 900,
    innerWidth: 1440,
    innerHeight: 900,
    scaleFactor: 2,
    fullscreen: true,
    decorations: false,
  },
  plane: { left: 0, top: 0, width: 1440, height: 900 },
  camera: { widthPx: 1280, heightPx: 720 },
  devicePixelRatio: 2,
};

const physical = {
  widthMm: 345,
  heightMm: 215,
  viewingDistanceMm: 550,
};

describe("Task 03.11 fullscreen gaze feasibility", () => {
  it("plans jitter then pose-diverse train before independent test", () => {
    const plan = fullScreenFeasibilityPlan({ seed: 11 });
    expect(plan.filter((t) => isJitterBlockId(t.blockId))).toHaveLength(3);
    expect(JITTER_FIXATION_MS).toBe(10_000);
    const firstTest = plan.findIndex((t) => t.id.startsWith("test-"));
    const lastTrain = plan.reduce(
      (acc, t, i) => (t.id.startsWith("train-") ? i : acc),
      -1,
    );
    expect(lastTrain).toBeGreaterThan(0);
    expect(firstTest).toBeGreaterThan(lastTrain);
    for (const t of plan.filter((x) => x.id.startsWith("test-"))) {
      expect(isFitEligibleTargetId(t.id)).toBe(false);
    }
  });

  it("converts pixel error to visual degrees from physical geometry", () => {
    const deg = pxToVisualDegrees(100, {
      planeWidthPx: 1440,
      displayWidthMm: 345,
      viewingDistanceMm: 550,
    });
    expect(deg).toBeGreaterThan(1);
    expect(deg!).toBeLessThan(5);
  });

  it("compares UV and head affine on identical pose-diverse train", () => {
    const { raw, targets } = makeRaw(42);
    const bundle = analyzeFullScreenFeasibility({
      raw,
      targets,
      frozenDisplay,
      physicalDisplay: physical,
      experimentSeed: 42,
      meanKeyWidthPx: 70,
      dataSource: "synthetic_fixture",
      nowMs: 1,
    });
    expect(bundle.kind).toBe("full_screen_gaze_feasibility");
    expect(bundle.poseConventionVersion).toBe(POSE_CONVENTION_VERSION);
    expect(bundle.estimators.map((e) => e.id)).toEqual([
      "std_affine_pose_train",
      "head_yaw_pitch_affine",
    ]);
    expect(bundle.estimators[0]!.trainSampleCount).toBe(
      bundle.estimators[1]!.trainSampleCount,
    );
    expect(bundle.jitterDrift).toHaveLength(3);
    expect(bundle.fixationErrors.length).toBeGreaterThan(0);
    expect(bundle.estimators[0]!.heldOutUnits.medianDeg).not.toBeNull();
    expect(bundle.frozenDisplay.devicePixelRatio).toBe(2);
  });

  it("export includes poseConventionVersion and strips coefficients", () => {
    const { raw, targets } = makeRaw(3);
    const bundle = analyzeFullScreenFeasibility({
      raw,
      targets,
      frozenDisplay,
      physicalDisplay: physical,
      experimentSeed: 3,
      dataSource: "synthetic_fixture",
    });
    const json = fullScreenFeasibilityExportJson(
      buildFullScreenFeasibilityExport({ bundle, nowMs: 9 }),
    );
    expect(allowlistFullScreenFeasibility(bundle).poseConventionVersion).toBe(
      POSE_CONVENTION_VERSION,
    );
    expect(json).toMatch(/"poseConventionVersion"/);
    expect(json).toMatch(/"jitterDrift"/);
    expect(json).not.toMatch(/face_landmarks/);
    expect(json).not.toMatch(/betaX/);
    expect(json).not.toMatch(/featNorm/);
  });

  it("session clears raw after complete and records frozen window", () => {
    let now = 0;
    const session = new FullScreenFeasibilitySession({
      samplesPerPoint: 1,
      settleMs: 0,
      minSampleSpacingMs: 0,
      maxIrisMotion: 10,
      poseVerifyMinAbsDeltaDeg: 0,
      nowMs: () => now,
      experimentSeed: 11,
      physicalDisplay: physical,
    });
    session.setPlane({ left: 0, top: 0, width: 1440, height: 900 });
    session.setCameraFrame({ widthPx: 1280, heightPx: 720 });
    session.start({
      frozenWindow: frozenDisplay.window,
      devicePixelRatio: 2,
    });
    const total = session.getSnapshot().targets.length;
    for (let i = 0; i < total; i += 1) {
      now += 1;
      const cur = session.getSnapshot().current!;
      session.notifyTargetDisplayed(now);
      const need = session.getSnapshot().needed;
      for (let k = 0; k < need; k += 1) {
        now += isJitterBlockId(cur.blockId) ? 300 : 1;
        session.ingestFeatures(
          meshForGaze(
            cur.x - 0.5,
            cur.y - 0.5,
            now,
            poseForBlock(cur.blockId),
          ),
          now,
        );
      }
    }
    expect(session.getSnapshot().phase).toBe("complete");
    expect(session.getSnapshot().bundle?.poseConventionVersion).toBe(
      POSE_CONVENTION_VERSION,
    );
    expect(session.getSnapshot().frozenWindow?.fullscreen).toBe(true);
    expect(session.hasRawObservations()).toBe(false);
  });

  it("invalidates when window geometry drifts", () => {
    const session = new FullScreenFeasibilitySession({
      samplesPerPoint: 8,
      settleMs: 0,
      experimentSeed: 2,
      physicalDisplay: physical,
    });
    session.setPlane({ left: 0, top: 0, width: 800, height: 450 });
    session.setCameraFrame({ widthPx: 1280, heightPx: 720 });
    session.start({
      frozenWindow: frozenDisplay.window,
      devicePixelRatio: 2,
    });
    expect(session.getSnapshot().phase).toBe("settling");
    const moved = session.notifyWindowGeometry(
      { ...frozenDisplay.window, outerX: 40 },
      2,
    );
    expect(moved.phase).toBe("invalidated");
  });
});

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
  expectedPoseForBlock,
  fullScreenFeasibilityPlan,
  isJitterBlockId,
  JITTER_FIXATION_MS,
} from "./fullScreenFeasibilityTargets";
import type { RawHeadPoseObservation } from "./fullScreenFeasibility";
import {
  angularErrorDegrees,
  buildAngularGeometryContext,
} from "./physicalDisplayGeometry";
import { evaluateFullscreenFreezeReady } from "../lib/fullscreenLifecycle";
import {
  composeYxzDegrees,
  facialMatrixFromRotation3x3,
  matrixToHeadPose,
  POSE_CONVENTION_VERSION,
} from "../tracking/headPoseGeometry";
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

/** Geometry-derived signs: pitch_up → −pitch; turn left → +yaw. */
function poseForBlock(blockId: string | null | undefined) {
  if (!blockId) return { yaw: 0, pitch: 0 };
  if (blockId.includes("pitch_up")) return { yaw: 0, pitch: -14 };
  if (blockId.includes("pitch_down")) return { yaw: 0, pitch: 14 };
  if (blockId.includes("yaw_left")) return { yaw: 16, pitch: 0 };
  if (blockId.includes("yaw_right")) return { yaw: -16, pitch: 0 };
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
    const samples = isJitterBlockId(target.blockId) ? 45 : 3;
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
    outerWidth: 2880,
    outerHeight: 1800,
    innerWidth: 2880,
    innerHeight: 1800,
    scaleFactor: 2,
    fullscreen: true,
    decorations: false,
  },
  // Logical CSS plane matching inner/scale.
  plane: { left: 0, top: 0, width: 1440, height: 900 },
  camera: { widthPx: 1280, heightPx: 720 },
  devicePixelRatio: 2,
};

const physical = {
  widthMm: 345,
  heightMm: 215,
  viewingDistanceMm: 550,
  confirmed: true,
  keyWidthMm: 18,
};

describe("Task 03.11 fullscreen gaze feasibility", () => {
  it("plans H/V jitter sites and expanded validation before independent test", () => {
    const plan = fullScreenFeasibilityPlan({ seed: 11 });
    const jitter = plan.filter((t) => isJitterBlockId(t.blockId));
    expect(jitter).toHaveLength(5);
    expect(jitter.some((t) => t.y < 0.4)).toBe(true);
    expect(jitter.some((t) => t.y > 0.6)).toBe(true);
    expect(JITTER_FIXATION_MS).toBe(10_000);
    expect(plan.filter((t) => t.id.startsWith("val-")).length).toBeGreaterThanOrEqual(
      10,
    );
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

  it("uses geometry-derived pitch signs (up = negative pitch)", () => {
    expect(expectedPoseForBlock("train_pitch_up").sign).toBe(-1);
    expect(expectedPoseForBlock("train_pitch_down").sign).toBe(1);
  });

  it("pose cue signs match anatomy from composeYxzDegrees nose direction", () => {
    // Pure rotations; nose = R·(0,0,1). +x ⇒ subject's left (unmirrored);
    // −y ⇒ chin down.
    const cases: Array<{
      kind: "pitch_up" | "pitch_down" | "yaw_left" | "yaw_right";
      yaw: number;
      pitch: number;
      anatomic: "left" | "right" | "chin_up" | "chin_down";
    }> = [
      { kind: "yaw_left", yaw: 15, pitch: 0, anatomic: "left" },
      { kind: "yaw_right", yaw: -15, pitch: 0, anatomic: "right" },
      { kind: "pitch_down", yaw: 0, pitch: 15, anatomic: "chin_down" },
      { kind: "pitch_up", yaw: 0, pitch: -15, anatomic: "chin_up" },
    ];
    for (const c of cases) {
      const R = composeYxzDegrees(c.yaw, c.pitch, 0);
      const noseX = R[0]![0]! * 0 + R[0]![1]! * 0 + R[0]![2]! * 1;
      const noseY = R[1]![0]! * 0 + R[1]![1]! * 0 + R[1]![2]! * 1;
      if (c.anatomic === "left") expect(noseX).toBeGreaterThan(0);
      if (c.anatomic === "right") expect(noseX).toBeLessThan(0);
      if (c.anatomic === "chin_down") expect(noseY).toBeLessThan(0);
      if (c.anatomic === "chin_up") expect(noseY).toBeGreaterThan(0);
      const pose = matrixToHeadPose(facialMatrixFromRotation3x3(R));
      expect(pose).not.toBeNull();
      const axis = c.kind.startsWith("yaw") ? pose!.yaw : pose!.pitch;
      const derivedSign = (Math.sign(axis) || 0) as 1 | -1 | 0;
      expect(expectedPoseForBlock(`train_${c.kind}`).sign).toBe(derivedSign);
    }
  });

  it("ray-based angular error uses both axes and differs off-center", () => {
    const ctx = buildAngularGeometryContext({
      physical,
      frozen: frozenDisplay,
    });
    expect(ctx.quality).toBe("ray_based");
    const center = angularErrorDegrees({
      targetNorm: { x: 0.5, y: 0.5 },
      predNorm: { x: 0.55, y: 0.5 },
      plane: frozenDisplay.plane,
      ctx,
    });
    const corner = angularErrorDegrees({
      targetNorm: { x: 0.9, y: 0.9 },
      predNorm: { x: 0.95, y: 0.9 },
      plane: frozenDisplay.plane,
      ctx,
    });
    expect(center).not.toBeNull();
    expect(corner).not.toBeNull();
    // Same CSS Δx at corner is not identical visual angle to center.
    expect(Math.abs(center! - corner!)).toBeGreaterThan(1e-4);
    const unconfirmed = buildAngularGeometryContext({
      physical: { ...physical, confirmed: false },
      frozen: frozenDisplay,
    });
    expect(unconfirmed.quality).toBe("unsupported");
    const partial = buildAngularGeometryContext({
      physical,
      frozen: {
        ...frozenDisplay,
        plane: { left: 100, top: 80, width: 800, height: 450 },
      },
    });
    expect(partial.quality).toBe("approximate_partial_plane");
  });

  it("legacy pxToVisualDegrees remains for scale smoke only", () => {
    const deg = pxToVisualDegrees(100, {
      planeWidthPx: 1440,
      displayWidthMm: 345,
      viewingDistanceMm: 550,
    });
    expect(deg).toBeGreaterThan(1);
    expect(deg!).toBeLessThan(5);
  });

  it("refuses freeze until fullscreen plane fills the viewport", () => {
    const win = frozenDisplay.window;
    const notReady = evaluateFullscreenFreezeReady({
      confirmedWindow: win,
      previousWindow: win,
      plane: { left: 40, top: 80, width: 800, height: 450 },
      devicePixelRatio: 2,
    });
    expect(notReady.ok).toBe(false);
    const ready = evaluateFullscreenFreezeReady({
      confirmedWindow: win,
      previousWindow: win,
      plane: frozenDisplay.plane,
      devicePixelRatio: 2,
    });
    expect(ready.ok).toBe(true);
  });

  it("compares UV and head affine with full protocol + repeatability", () => {
    const { raw, targets } = makeRaw(42);
    const bundle = analyzeFullScreenFeasibility({
      raw,
      targets,
      frozenDisplay,
      physicalDisplay: physical,
      experimentSeed: 42,
      dataSource: "synthetic_fixture",
      nowMs: 1,
    });
    expect(bundle.kind).toBe("full_screen_gaze_feasibility");
    expect(bundle.poseConventionVersion).toBe(POSE_CONVENTION_VERSION);
    expect(bundle.angularGeometry.quality).toBe("ray_based");
    expect(bundle.estimators.map((e) => e.id)).toEqual([
      "std_affine_pose_train",
      "head_yaw_pitch_affine",
    ]);
    expect(bundle.estimators[0]!.trainSampleCount).toBe(
      bundle.estimators[1]!.trainSampleCount,
    );
    expect(bundle.estimators[0]!.baselineCenter).toBeDefined();
    expect(bundle.jitterDrift).toHaveLength(5);
    expect(bundle.signalGain).toHaveLength(2);
    expect(bundle.protocol.points.length).toBe(targets.length);
    expect(bundle.jitterProtocol.targetCount).toBe(5);
    expect(bundle.repeatabilitySummaries.length).toBe(2);
    expect(bundle.matchedPoseShiftSummaries.length).toBe(2);
    for (const s of bundle.repeatabilitySummaries) {
      expect(s.estimatorId === "std_affine_pose_train" || s.estimatorId === "head_yaw_pitch_affine").toBe(true);
      if (s.available && s.validLocationCount > 0) {
        expect(s.medianPredDeltaDeg).not.toBeNull();
        expect(s.p90PredDeltaDeg).not.toBeNull();
        expect(s.medianPredDeltaKeys).not.toBeNull();
      }
    }
    for (const s of bundle.matchedPoseShiftSummaries) {
      if (s.available && s.pairCount > 0) {
        expect(s.medianPredDeltaDeg).not.toBeNull();
        expect(s.p90PredDeltaDeg).not.toBeNull();
      }
    }
    expect(bundle.fixationPoseAchievements.length).toBeGreaterThan(0);
    expect(bundle.meanKeyWidthPx).not.toBeNull();
    expect(bundle.estimators[0]!.heldOutUnits.angularQuality).toBe("ray_based");
  });

  it("equal CSS pixel deltas differ in degrees off-axis vs center / vertical", () => {
    const ctx = buildAngularGeometryContext({
      physical,
      frozen: frozenDisplay,
    });
    const centerH = angularErrorDegrees({
      targetNorm: { x: 0.5, y: 0.5 },
      predNorm: { x: 0.55, y: 0.5 },
      plane: frozenDisplay.plane,
      ctx,
    });
    const cornerH = angularErrorDegrees({
      targetNorm: { x: 0.9, y: 0.9 },
      predNorm: { x: 0.95, y: 0.9 },
      plane: frozenDisplay.plane,
      ctx,
    });
    const centerV = angularErrorDegrees({
      targetNorm: { x: 0.5, y: 0.5 },
      predNorm: { x: 0.5, y: 0.55 },
      plane: frozenDisplay.plane,
      ctx,
    });
    expect(centerH).not.toBeNull();
    expect(cornerH).not.toBeNull();
    expect(centerV).not.toBeNull();
    expect(Math.abs(centerH! - cornerH!)).toBeGreaterThan(1e-4);
    // Non-square mm/px (345×215 on 1440×900) ⇒ equal CSS Δx vs Δy differ in degrees.
    expect(Math.abs(centerH! - centerV!)).toBeGreaterThan(1e-4);
  });

  it("export includes poseConventionVersion, gain, and strips coefficients", () => {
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
    expect(json).toMatch(/"signalGain"/);
    expect(json).toMatch(/"repeatabilitySummaries"/);
    expect(json).toMatch(/"matchedPoseShifts"/);
    expect(json).toMatch(/"jitterProtocol"/);
    expect(json).not.toMatch(/face_landmarks/);
    expect(json).not.toMatch(/betaX/);
    expect(json).not.toMatch(/featNorm/);
  });

  it("session clears raw after complete; matched pose gate uses neutral baseline", () => {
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
    session.setPlane(frozenDisplay.plane);
    session.setCameraFrame({ widthPx: 1280, heightPx: 720 });
    const prep = session.beginPreparing();
    expect(prep.phase).toBe("preparing");
    session.commitStart({
      frozenWindow: frozenDisplay.window,
      frozenPlane: frozenDisplay.plane,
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

  it("accepts +yaw and rejects −yaw with wrong-direction on train_yaw_left", () => {
    let now = 0;
    const session = new FullScreenFeasibilitySession({
      // Keep >1 so an accepted frame leaves poseFeedback before point completes.
      samplesPerPoint: 2,
      settleMs: 0,
      minSampleSpacingMs: 0,
      maxIrisMotion: 10,
      poseVerifyMinAbsDeltaDeg: 6,
      nowMs: () => now,
      experimentSeed: 11,
      physicalDisplay: physical,
    });
    session.setPlane(frozenDisplay.plane);
    session.setCameraFrame({ widthPx: 1280, heightPx: 720 });
    session.beginPreparing();
    session.commitStart({
      frozenWindow: frozenDisplay.window,
      frozenPlane: frozenDisplay.plane,
      devicePixelRatio: 2,
    });

    const advanceToYawLeft = () => {
      while (true) {
        const snap = session.getSnapshot();
        const cur = snap.current;
        if (!cur) throw new Error("session ended before train_yaw_left");
        if (cur.blockId === "train_yaw_left") return cur;
        now += 1;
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
    };

    const yawLeft = advanceToYawLeft();
    expect(yawLeft.blockId).toBe("train_yaw_left");
    now += 1;
    session.notifyTargetDisplayed(now);

    now += 1;
    let snap = session.ingestFeatures(
      meshForGaze(yawLeft.x - 0.5, yawLeft.y - 0.5, now, {
        yaw: -8,
        pitch: 0,
      }),
      now,
    );
    expect(snap.current?.id).toBe(yawLeft.id);
    expect(snap.poseFeedback?.primaryOk).toBe(false);
    expect(snap.poseFeedback?.message).toBe(
      "Wrong direction — turn left (Δyaw -8.0°)",
    );

    now += 1;
    snap = session.ingestFeatures(
      meshForGaze(yawLeft.x - 0.5, yawLeft.y - 0.5, now, {
        yaw: 8,
        pitch: 0,
      }),
      now,
    );
    expect(snap.current?.id).toBe(yawLeft.id);
    expect(snap.poseFeedback?.primaryOk).toBe(true);
    expect(snap.poseFeedback?.message).toMatch(/^Pose ok/);
    expect(snap.collected).toBe(1);
  });

  it("invalidates when window geometry drifts (incl. inner size)", () => {
    const session = new FullScreenFeasibilitySession({
      samplesPerPoint: 8,
      settleMs: 0,
      experimentSeed: 2,
      physicalDisplay: physical,
    });
    session.setPlane(frozenDisplay.plane);
    session.setCameraFrame({ widthPx: 1280, heightPx: 720 });
    session.start({
      frozenWindow: frozenDisplay.window,
      devicePixelRatio: 2,
    });
    expect(session.getSnapshot().phase).toBe("settling");
    const moved = session.notifyWindowGeometry(
      { ...frozenDisplay.window, innerWidth: frozenDisplay.window.innerWidth + 40 },
      2,
    );
    expect(moved.phase).toBe("invalidated");
    const failClosed = new FullScreenFeasibilitySession({
      samplesPerPoint: 8,
      settleMs: 0,
      experimentSeed: 3,
      physicalDisplay: physical,
    });
    failClosed.setPlane(frozenDisplay.plane);
    failClosed.setCameraFrame({ widthPx: 1280, heightPx: 720 });
    failClosed.start({
      frozenWindow: frozenDisplay.window,
      devicePixelRatio: 2,
    });
    expect(
      failClosed.notifyWindowGeometry(null, 2).phase,
    ).toBe("invalidated");
  });
});

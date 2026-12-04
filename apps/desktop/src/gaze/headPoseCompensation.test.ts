import { describe, expect, it } from "vitest";
import { isFitEligibleTargetId } from "./fitCalibration";
import {
  analyzeHeadPoseCompensation,
  type RawHeadPoseObservation,
} from "./headPoseCompensation";
import {
  allowlistHeadPose,
  buildHeadPoseExport,
  headPoseExportJson,
} from "./headPoseExport";
import { HeadPoseSession } from "./headPoseSession";
import { headPosePlan } from "./headPoseTargets";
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
  const head =
    pose === null
      ? null
      : {
          yaw: pose?.yaw ?? uBias * 8,
          pitch: pose?.pitch ?? vBias * 8,
          roll: pose?.roll ?? 0,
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
    head_pose: head,
    face_confidence: 1,
  };
}

function makeRaw(seed = 309): {
  raw: RawHeadPoseObservation[];
  targets: ReturnType<typeof headPosePlan>;
} {
  const targets = headPosePlan({ seed });
  const raw: RawHeadPoseObservation[] = [];
  let t = 1000;
  for (const target of targets) {
    const displayed = t;
    const settleEnds = displayed + 600;
    t = settleEnds + 100;
    const pose =
      target.blockId === "head_pitch_up"
        ? { yaw: 0, pitch: 12 }
        : target.blockId === "head_pitch_down"
          ? { yaw: 0, pitch: -12 }
          : target.blockId === "head_yaw_left"
            ? { yaw: -15, pitch: 0 }
            : target.blockId === "head_yaw_right"
              ? { yaw: 15, pitch: 0 }
              : { yaw: 0, pitch: 0 };
    for (let k = 0; k < 3; k += 1) {
      // Simulate residual iris coupling with pitch on vertical for head blocks.
      const vExtra =
        target.blockId?.startsWith("head_pitch") ? pose.pitch * 0.01 : 0;
      const face = meshForGaze(
        target.x - 0.5,
        target.y - 0.5 + vExtra,
        t,
        pose,
      );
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
      t += 40;
    }
  }
  return { raw, targets };
}

describe("Task 03.9 head-pose compensation", () => {
  it("keeps train before test blocks and excludes test ids from fit", () => {
    for (const seed of [1, 309, 9991]) {
      const plan = headPosePlan({ seed });
      const idx = (id: string) => plan.findIndex((t) => t.id === id);
      const train = plan.filter((t) => t.blockId === "neutral_train");
      const tests = plan.filter((t) => t.id.startsWith("test-"));
      const vals = plan.filter((t) => t.blockId === "validation");
      expect(train).toHaveLength(9);
      expect(tests.length).toBeGreaterThan(0);
      expect(vals).toHaveLength(4);
      expect(idx(tests[0]!.id)).toBeGreaterThan(
        idx(train[train.length - 1]!.id),
      );
      expect(idx(vals[0]!.id)).toBeGreaterThan(idx(tests[tests.length - 1]!.id));
      for (const t of tests) {
        expect(isFitEligibleTargetId(t.id)).toBe(false);
        if (t.revisitOf) {
          expect(idx(t.id)).toBeGreaterThan(idx(t.revisitOf));
        }
      }
    }
    expect(isFitEligibleTargetId("cal-1")).toBe(true);
    expect(isFitEligibleTargetId("test-pitch-up-cal-1")).toBe(false);
  });

  it("compares control and head-affine on shared observations", () => {
    const { raw, targets } = makeRaw(42);
    const bundle = analyzeHeadPoseCompensation({
      raw,
      targets,
      frozenPlane: { left: 0, top: 0, width: 800, height: 450 },
      frozenCameraFrame: { widthPx: 1280, heightPx: 720 },
      experimentSeed: 42,
      meanKeyWidthPx: 70,
      rejectTallies: [
        {
          targetId: targets[0]!.id,
          reasons: { unstable_fixation: 1 },
          rejectCount: 1,
        },
      ],
      dataSource: "synthetic_fixture",
      nowMs: 1,
    });
    expect(bundle.estimators.map((e) => e.id)).toEqual([
      "std_affine_control",
      "head_yaw_pitch_affine",
    ]);
    expect(bundle.estimators.every((e) => e.available)).toBe(true);
    expect(new Set(bundle.estimators.map((e) => e.sharedObservationCount)).size).toBe(
      1,
    );
    expect(bundle.protocol.totalRejected).toBe(1);
    expect(bundle.headPoseSensitivity).toHaveLength(2);
    expect(
      bundle.headPoseSensitivity.every((s) => s.signedDyVsPitchPairCount > 0),
    ).toBe(true);
    expect(bundle.notes.some((n) => n.includes("no λ sweep"))).toBe(true);
    for (const e of bundle.estimators) {
      expect(e.trainSampleCount).toBeGreaterThanOrEqual(6);
    }
  });

  it("does not let test-block features change train-only fit size", () => {
    const base = makeRaw(7);
    const pert = makeRaw(7);
    for (const o of pert.raw) {
      if (o.targetId.startsWith("test-") || o.targetId.startsWith("val-")) {
        o.face = meshForGaze(3, 3, o.featureTimestampMs, {
          yaw: 40,
          pitch: -40,
        });
      }
    }
    const a = analyzeHeadPoseCompensation({
      raw: base.raw,
      targets: base.targets,
      frozenPlane: { left: 0, top: 0, width: 800, height: 450 },
      frozenCameraFrame: { widthPx: 1280, heightPx: 720 },
      experimentSeed: 7,
      dataSource: "synthetic_fixture",
    });
    const b = analyzeHeadPoseCompensation({
      raw: pert.raw,
      targets: pert.targets,
      frozenPlane: { left: 0, top: 0, width: 800, height: 450 },
      frozenCameraFrame: { widthPx: 1280, heightPx: 720 },
      experimentSeed: 7,
      dataSource: "synthetic_fixture",
    });
    expect(a.estimators.map((e) => e.trainSampleCount)).toEqual(
      b.estimators.map((e) => e.trainSampleCount),
    );
  });

  it("export allowlist strips raw / coefficients", () => {
    const { raw, targets } = makeRaw(3);
    const bundle = analyzeHeadPoseCompensation({
      raw,
      targets,
      frozenPlane: { left: 0, top: 0, width: 800, height: 450 },
      frozenCameraFrame: { widthPx: 1280, heightPx: 720 },
      experimentSeed: 3,
      dataSource: "synthetic_fixture",
    });
    const json = headPoseExportJson(
      buildHeadPoseExport({ bundle, nowMs: 9 }),
    );
    expect(Object.keys(allowlistHeadPose(bundle))).not.toContain("raw");
    expect(json).not.toMatch(/face_landmarks/);
    expect(json).not.toMatch(/featNorm/);
    expect(json).not.toMatch(/betaX/);
    expect(json).toMatch(/"headPoseSensitivity"/);
    expect(json).toMatch(/"protocol"/);
  });

  it("session clears raw after complete", () => {
    let now = 0;
    const session = new HeadPoseSession({
      samplesPerPoint: 1,
      settleMs: 0,
      minSampleSpacingMs: 0,
      maxIrisMotion: 10,
      nowMs: () => now,
      experimentSeed: 11,
    });
    session.setPlane({ left: 0, top: 0, width: 640, height: 360 });
    session.setCameraFrame({ widthPx: 1280, heightPx: 720 });
    session.start();
    const total = session.getSnapshot().targets.length;
    for (let i = 0; i < total; i += 1) {
      now += 1;
      const cur = session.getSnapshot().current!;
      session.notifyTargetDisplayed(now);
      now += 1;
      const pose =
        cur.blockId === "head_pitch_up"
          ? { yaw: 0, pitch: 10 }
          : { yaw: 0, pitch: 0 };
      session.ingestFeatures(
        meshForGaze(cur.x - 0.5, cur.y - 0.5, now, pose),
        now,
      );
    }
    expect(session.getSnapshot().phase).toBe("complete");
    expect(session.getSnapshot().bundle?.experimentSeed).toBe(11);
    expect(session.hasRawObservations()).toBe(false);
  });
});

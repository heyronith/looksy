import { describe, expect, it } from "vitest";
import { isFitEligibleTargetId } from "./fitCalibration";
import {
  analyzeHeadPoseCompensation,
  assessTrainDesignConditioning,
  fitPrimaryHeadPoseModels,
  MIN_DESIGN_SINGULAR_RATIO,
  MIN_TRAIN_POSE_SPAN_DEG,
  type RawHeadPoseObservation,
} from "./headPoseCompensation";
import type { HeadPoseFeatures } from "./headPoseAffine";
import {
  allowlistHeadPose,
  buildHeadPoseExport,
  headPoseExportJson,
} from "./headPoseExport";
import { HeadPoseSession } from "./headPoseSession";
import {
  headPosePlan,
  isHeadPoseTrainBlockId,
} from "./headPoseTargets";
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

function poseForBlock(
  blockId: string | null | undefined,
): { yaw: number; pitch: number } {
  switch (blockId) {
    case "train_pitch_up":
    case "test_pitch_up":
      return { yaw: 0, pitch: 14 };
    case "train_pitch_down":
    case "test_pitch_down":
      return { yaw: 0, pitch: -14 };
    case "train_yaw_left":
    case "test_yaw_left":
      return { yaw: -16, pitch: 0 };
    case "train_yaw_right":
    case "test_yaw_right":
      return { yaw: 16, pitch: 0 };
    default:
      return { yaw: 0, pitch: 0 };
  }
}

/** UV corrupted by known independent yaw/pitch nuisance (recovery fixture). */
function makeRecoveryRaw(
  seed = 309,
  options?: { degeneratePose?: boolean; collinearYawPitch?: boolean },
): {
  raw: RawHeadPoseObservation[];
  targets: ReturnType<typeof headPosePlan>;
} {
  const targets = headPosePlan({ seed });
  const raw: RawHeadPoseObservation[] = [];
  let t = 1000;
  const yawNuisance = 0.018;
  const pitchNuisance = 0.022;
  for (const target of targets) {
    const displayed = t;
    const settleEnds = displayed + 600;
    t = settleEnds + 100;
    let pose = options?.degeneratePose
      ? { yaw: 0, pitch: 0 }
      : poseForBlock(target.blockId);
    if (options?.collinearYawPitch && !options.degeneratePose) {
      // Non-constant but collinear: pitch := yaw (both spans large).
      const amp =
        pose.yaw !== 0 ? pose.yaw : pose.pitch !== 0 ? pose.pitch : 0;
      pose = { yaw: amp, pitch: amp };
    }
    for (let k = 0; k < 3; k += 1) {
      // True gaze UV from target; observed UV += known pose nuisance.
      const uTrue = target.x - 0.5;
      const vTrue = target.y - 0.5;
      const uObs = uTrue + yawNuisance * pose.yaw;
      const vObs = vTrue + pitchNuisance * pose.pitch;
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
      t += 40;
    }
  }
  return { raw, targets };
}

function makeRaw(seed = 309): {
  raw: RawHeadPoseObservation[];
  targets: ReturnType<typeof headPosePlan>;
} {
  return makeRecoveryRaw(seed);
}

describe("Task 03.9 head-pose compensation", () => {
  it("includes pose-diverse train before independent test; excludes test from fit", () => {
    for (const seed of [1, 309, 9991]) {
      const plan = headPosePlan({ seed });
      const idx = (id: string) => plan.findIndex((t) => t.id === id);
      const neutral = plan.filter((t) => t.blockId === "neutral_train");
      const trainPose = plan.filter((t) => t.id.startsWith("train-"));
      const tests = plan.filter((t) => t.id.startsWith("test-"));
      const vals = plan.filter((t) => t.blockId === "validation");
      expect(neutral).toHaveLength(9);
      expect(trainPose.length).toBe(20); // 5 probes × 4 poses
      expect(tests.length).toBeGreaterThan(0);
      expect(vals).toHaveLength(4);
      expect(idx(trainPose[0]!.id)).toBeGreaterThan(
        idx(neutral[neutral.length - 1]!.id),
      );
      expect(idx(tests[0]!.id)).toBeGreaterThan(
        idx(trainPose[trainPose.length - 1]!.id),
      );
      expect(idx(vals[0]!.id)).toBeGreaterThan(idx(tests[tests.length - 1]!.id));
      for (const t of trainPose) {
        expect(isHeadPoseTrainBlockId(t.blockId)).toBe(true);
        expect(isFitEligibleTargetId(t.id)).toBe(true);
      }
      for (const t of tests) {
        expect(isFitEligibleTargetId(t.id)).toBe(false);
        if (t.revisitOf) {
          expect(idx(t.id)).toBeGreaterThan(idx(t.revisitOf));
        }
      }
    }
    expect(isFitEligibleTargetId("cal-1")).toBe(true);
    expect(isFitEligibleTargetId("train-pitch-up-cal-1")).toBe(true);
    expect(isFitEligibleTargetId("test-pitch-up-cal-1")).toBe(false);
  });

  it("trains both primary estimators on identical pose-diverse observations", () => {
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
      "std_affine_pose_train",
      "head_yaw_pitch_affine",
      "std_affine_neutral_only",
    ]);
    const primary = bundle.estimators.filter(
      (e) => e.trainSet === "pose_diverse",
    );
    expect(primary).toHaveLength(2);
    expect(primary.every((e) => e.available)).toBe(true);
    expect(primary[0]!.trainSampleCount).toBe(primary[1]!.trainSampleCount);
    expect(primary[0]!.trainSampleCount!).toBeGreaterThan(
      bundle.estimators.find((e) => e.id === "std_affine_neutral_only")!
        .trainSampleCount!,
    );
    expect(bundle.trainPoseCoverage.sufficient).toBe(true);
    expect(bundle.trainPoseCoverage.design.wellConditioned).toBe(true);
    expect(bundle.trainPoseCoverage.trainSampleCount).toBe(
      primary[0]!.trainSampleCount,
    );
    expect(bundle.trainPoseCoverage.yawSpan!).toBeGreaterThanOrEqual(
      MIN_TRAIN_POSE_SPAN_DEG,
    );
    expect(bundle.trainPoseCoverage.pitchSpan!).toBeGreaterThanOrEqual(
      MIN_TRAIN_POSE_SPAN_DEG,
    );
    expect(bundle.trainPoseCoverage.testPoseSufficient).toBe(true);
    expect(bundle.fixationPoseAchievements.length).toBeGreaterThan(20);
    const poseTestFix = bundle.fixationPoseAchievements.find((f) =>
      f.blockId.startsWith("test_pitch"),
    )!;
    expect(poseTestFix.matchedNeutralTargetId).toBeTruthy();
    expect(Math.abs(poseTestFix.deltaPitchVsMatchedNeutral!)).toBeGreaterThan(
      5,
    );
    expect(bundle.protocol.totalRejected).toBe(1);
    expect(bundle.matchedPoseShiftSummaries.length).toBe(3);
    expect(bundle.headPoseSensitivity).toHaveLength(3);
    expect(
      bundle.headPoseSensitivity
        .filter((s) => s.available)
        .every(
          (s) =>
            s.errorAggregation === "fixation_mean" &&
            s.signedDyVsPitchFixationCount > 0,
        ),
    ).toBe(true);
    expect(bundle.notes.some((n) => n.includes("no λ sweep"))).toBe(true);
  });

  it("recovers from known head-pose-induced UV distortion on held-out test", () => {
    const { raw, targets } = makeRecoveryRaw(77);
    const bundle = analyzeHeadPoseCompensation({
      raw,
      targets,
      frozenPlane: { left: 0, top: 0, width: 800, height: 450 },
      frozenCameraFrame: { widthPx: 1280, heightPx: 720 },
      experimentSeed: 77,
      dataSource: "synthetic_fixture",
    });
    const uv = bundle.estimators.find((e) => e.id === "std_affine_pose_train")!;
    const head = bundle.estimators.find(
      (e) => e.id === "head_yaw_pitch_affine",
    )!;
    expect(uv.available && head.available).toBe(true);
    expect(uv.trainSampleCount).toBe(head.trainSampleCount);
    expect(uv.headTestHeldOut.medianPx!).toBeGreaterThan(20);
    expect(head.headTestHeldOut.medianPx!).toBeLessThan(
      uv.headTestHeldOut.medianPx! * 0.35,
    );
    expect(head.headTestHeldOut.medianPx!).toBeLessThan(8);
    const uvShift = bundle.matchedPoseShiftSummaries.find(
      (s) => s.estimatorId === "std_affine_pose_train",
    )!;
    const headShift = bundle.matchedPoseShiftSummaries.find(
      (s) => s.estimatorId === "head_yaw_pitch_affine",
    )!;
    expect(uvShift.medianPredDeltaMagPx!).toBeGreaterThan(20);
    expect(headShift.medianPredDeltaMagPx!).toBeLessThan(
      uvShift.medianPredDeltaMagPx! * 0.35,
    );
  });

  it("flags constant/degenerate train pose as insufficient coverage", () => {
    const { raw, targets } = makeRecoveryRaw(5, { degeneratePose: true });
    const bundle = analyzeHeadPoseCompensation({
      raw,
      targets,
      frozenPlane: { left: 0, top: 0, width: 800, height: 450 },
      frozenCameraFrame: { widthPx: 1280, heightPx: 720 },
      experimentSeed: 5,
      dataSource: "synthetic_fixture",
    });
    expect(bundle.trainPoseCoverage.sufficient).toBe(false);
    expect(bundle.trainPoseCoverage.unavailableReason).toMatch(/Insufficient/);
    expect(
      bundle.estimators
        .filter((e) => e.trainSet === "pose_diverse")
        .every((e) => e.available === false),
    ).toBe(true);
  });

  it("flags non-constant collinear yaw/pitch as ill-conditioned design", () => {
    const { raw, targets } = makeRecoveryRaw(19, { collinearYawPitch: true });
    const bundle = analyzeHeadPoseCompensation({
      raw,
      targets,
      frozenPlane: { left: 0, top: 0, width: 800, height: 450 },
      frozenCameraFrame: { widthPx: 1280, heightPx: 720 },
      experimentSeed: 19,
      dataSource: "synthetic_fixture",
    });
    // Spans can still clear the 8° gate while columns remain collinear.
    expect(bundle.trainPoseCoverage.yawSpan!).toBeGreaterThanOrEqual(
      MIN_TRAIN_POSE_SPAN_DEG,
    );
    expect(bundle.trainPoseCoverage.pitchSpan!).toBeGreaterThanOrEqual(
      MIN_TRAIN_POSE_SPAN_DEG,
    );
    expect(bundle.trainPoseCoverage.design.wellConditioned).toBe(false);
    expect(bundle.trainPoseCoverage.design.minSingularRatio!).toBeLessThan(
      MIN_DESIGN_SINGULAR_RATIO,
    );
    expect(bundle.trainPoseCoverage.sufficient).toBe(false);
    expect(bundle.trainPoseCoverage.unavailableReason).toMatch(
      /nonidentifiable|Ill-conditioned|rank/i,
    );
    expect(
      bundle.estimators
        .filter((e) => e.trainSet === "pose_diverse")
        .every((e) => e.available === false),
    ).toBe(true);

    const collinearFeats: HeadPoseFeatures[] = Array.from(
      { length: 20 },
      (_, i) => {
        const a = (i - 10) * 2;
        return {
          u: (i % 5) * 0.1,
          v: (i % 3) * 0.05,
          yaw: a,
          pitch: a,
          note: "collinear",
        };
      },
    );
    const diag = assessTrainDesignConditioning(collinearFeats);
    expect(diag.wellConditioned).toBe(false);
    expect(diag.numericalRank).toBeLessThan(4);
  });

  it("aggregates head-test and late-neutral errors at fixation level", () => {
    const { raw, targets } = makeRaw(21);
    // Duplicate late-neutral frames with one large outlier frame per fixation —
    // frame-level median would be pulled differently than fixation-mean median.
    const late = raw.filter((o) => o.blockId === "test_neutral_late");
    for (const o of late) {
      raw.push({
        ...o,
        face: meshForGaze(2.5, 2.5, o.featureTimestampMs + 1, {
          yaw: 0,
          pitch: 0,
        }),
        acceptedAtMs: o.acceptedAtMs + 1,
        featureTimestampMs: o.featureTimestampMs + 1,
      });
    }
    const bundle = analyzeHeadPoseCompensation({
      raw,
      targets,
      frozenPlane: { left: 0, top: 0, width: 800, height: 450 },
      frozenCameraFrame: { widthPx: 1280, heightPx: 720 },
      experimentSeed: 21,
      dataSource: "synthetic_fixture",
    });
    for (const s of bundle.headPoseSensitivity.filter((x) => x.available)) {
      expect(s.errorAggregation).toBe("fixation_mean");
      expect(s.notes.some((n) => n.includes("fixation-level mean"))).toBe(
        true,
      );
      expect(s.headTestMedianPx).not.toBeNull();
      expect(s.lateNeutralMedianPx).not.toBeNull();
      expect(s.headMinusLateNeutralMedianPx).toBeCloseTo(
        s.headTestMedianPx! - s.lateNeutralMedianPx!,
        6,
      );
    }
  });

  it("keeps coefficients/norm unchanged when test and val features are perturbed", () => {
    const base = makeRaw(13);
    const pert = makeRaw(13);
    for (const o of pert.raw) {
      if (
        o.targetId.startsWith("test-") ||
        o.targetId.startsWith("val-")
      ) {
        o.face = meshForGaze(3, 3, o.featureTimestampMs, {
          yaw: 40,
          pitch: -40,
        });
      }
    }
    const frame = { widthPx: 1280, heightPx: 720 };
    const a = fitPrimaryHeadPoseModels({
      raw: base.raw,
      frozenCameraFrame: frame,
    });
    const b = fitPrimaryHeadPoseModels({
      raw: pert.raw,
      frozenCameraFrame: frame,
    });
    expect(a.trainSampleCount).toBe(b.trainSampleCount);
    expect(a.uvModel.uvNorm).toEqual(b.uvModel.uvNorm);
    expect(a.uvModel.betaX).toEqual(b.uvModel.betaX);
    expect(a.uvModel.betaY).toEqual(b.uvModel.betaY);
    expect(a.headModel.featNorm).toEqual(b.headModel.featNorm);
    expect(a.headModel.betaX).toEqual(b.headModel.betaX);
    expect(a.headModel.betaY).toEqual(b.headModel.betaY);

    const ba = analyzeHeadPoseCompensation({
      raw: base.raw,
      targets: base.targets,
      frozenPlane: { left: 0, top: 0, width: 800, height: 450 },
      frozenCameraFrame: frame,
      experimentSeed: 13,
      dataSource: "synthetic_fixture",
    });
    const bb = analyzeHeadPoseCompensation({
      raw: pert.raw,
      targets: pert.targets,
      frozenPlane: { left: 0, top: 0, width: 800, height: 450 },
      frozenCameraFrame: frame,
      experimentSeed: 13,
      dataSource: "synthetic_fixture",
    });
    expect(
      ba.estimators.map((e) => e.trainSampleCount),
    ).toEqual(bb.estimators.map((e) => e.trainSampleCount));
    // Held-out head-test medians must change after test perturbation.
    const aHead = ba.estimators.find((e) => e.id === "head_yaw_pitch_affine")!;
    const bHead = bb.estimators.find((e) => e.id === "head_yaw_pitch_affine")!;
    expect(aHead.headTestHeldOut.medianPx).not.toBeCloseTo(
      bHead.headTestHeldOut.medianPx ?? -1,
      3,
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
    const allowed = allowlistHeadPose(bundle);
    expect(Object.keys(allowed)).toContain("trainPoseCoverage");
    expect(Object.keys(allowed)).toContain("fixationPoseAchievements");
    expect(Object.keys(allowed)).toContain("matchedPoseShifts");
    expect(Object.keys(allowed)).not.toContain("raw");
    expect(json).not.toMatch(/face_landmarks/);
    expect(json).not.toMatch(/featNorm/);
    expect(json).not.toMatch(/betaX/);
    expect(json).toMatch(/"headPoseSensitivity"/);
    expect(json).toMatch(/"trainPoseCoverage"/);
    expect(json).toMatch(/"fixationPoseAchievements"/);
    expect(json).toMatch(/"minSingularRatio"/);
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
      const pose = poseForBlock(cur.blockId);
      session.ingestFeatures(
        meshForGaze(cur.x - 0.5, cur.y - 0.5, now, pose),
        now,
      );
    }
    expect(session.getSnapshot().phase).toBe("complete");
    expect(session.getSnapshot().bundle?.experimentSeed).toBe(11);
    expect(session.getSnapshot().bundle?.trainPoseCoverage.sufficient).toBe(
      true,
    );
    expect(session.hasRawObservations()).toBe(false);
  });
});

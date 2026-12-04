import { describe, expect, it } from "vitest";
import { isFitEligibleTargetId } from "./fitCalibration";
import {
  fitIndependentAxisLinear,
  predictIndependentAxis,
} from "./independentAxisLinear";
import { extractMinimalIris } from "./minimalIrisAffine";
import { analyzeStableGaze, type RawStableObservation } from "./stableGaze";
import {
  allowlistStableGaze,
  buildStableGazeExport,
  stableGazeExportJson,
} from "./stableGazeExport";
import { StableGazeSession } from "./stableGazeSession";
import { stableGazePlan } from "./stableGazeTargets";
import { MESH, type FaceFeaturesV1 } from "./types";

function meshForGaze(uBias: number, vBias: number, t = 1): FaceFeaturesV1 {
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
    head_pose: { yaw: uBias * 10, pitch: vBias * 10, roll: 0 },
    face_confidence: 1,
  };
}

function makeRaw(seed = 308): {
  raw: RawStableObservation[];
  targets: ReturnType<typeof stableGazePlan>;
} {
  const targets = stableGazePlan({ seed });
  const raw: RawStableObservation[] = [];
  let t = 1000;
  for (const target of targets) {
    const displayed = t;
    const settleEnds = displayed + 600;
    t = settleEnds + 100;
    for (let k = 0; k < 4; k += 1) {
      const face = meshForGaze(target.x - 0.5, target.y - 0.5, t);
      // Late block: inject head/eyelid drift for covariate coverage.
      if (target.blockId === "late" && face.head_pose) {
        face.head_pose = {
          yaw: face.head_pose.yaw + 4,
          pitch: face.head_pose.pitch + 2,
          roll: 1,
        };
        face.left_eye_openness = 0.75;
        face.right_eye_openness = 0.78;
      }
      raw.push({
        targetId: target.id,
        target: { x: target.x, y: target.y },
        revisitOf: target.revisitOf ?? null,
        blockId: target.blockId ?? null,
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

describe("Task 03.8 stable gaze", () => {
  it("places late blocks after early sources and keeps val last", () => {
    for (const seed of [1, 308, 99991]) {
      const plan = stableGazePlan({ seed });
      const idx = (id: string) => plan.findIndex((t) => t.id === id);
      expect(plan.every((t) => t.blockId)).toBe(true);
      for (const t of plan) {
        if (!t.revisitOf) continue;
        expect(idx(t.revisitOf)).toBeGreaterThanOrEqual(0);
        expect(idx(t.id)).toBeGreaterThan(idx(t.revisitOf));
      }
      const early = plan.filter((t) => t.blockId === "early");
      const late = plan.filter((t) => t.blockId === "late");
      const vals = plan.filter((t) => t.blockId === "validation");
      expect(early).toHaveLength(9);
      expect(late).toHaveLength(9);
      expect(vals).toHaveLength(4);
      expect(idx(late[0]!.id)).toBeGreaterThan(idx(early[early.length - 1]!.id));
      expect(idx(vals[0]!.id)).toBeGreaterThan(idx(late[late.length - 1]!.id));
    }
  });

  it("excludes late-* from fit eligibility", () => {
    expect(isFitEligibleTargetId("cal-1-1")).toBe(true);
    expect(isFitEligibleTargetId("late-cal-1-1")).toBe(false);
    expect(isFitEligibleTargetId("val-1")).toBe(false);
    expect(isFitEligibleTargetId("revisit-cal-1-1-1")).toBe(false);
  });

  it("fits independent-axis maps that ignore cross-axis UV", () => {
    const samples = [];
    const uv = [];
    for (let i = 0; i < 9; i += 1) {
      const x = (i % 3) / 2;
      const y = Math.floor(i / 3) / 2;
      samples.push({
        targetId: `cal-${i}`,
        target: { x, y },
        features: {
          timestamp_ms: i,
          validity: "valid" as const,
          vector: [x, y],
          leftIris: null,
          rightIris: null,
          notes: [],
        },
      });
      // u tracks x; v tracks y (plus constant offset)
      uv.push({ u: (x - 0.5) * 0.4, v: (y - 0.5) * 0.3, note: "test" });
    }
    const model = fitIndependentAxisLinear({ samples, uv });
    const left = predictIndependentAxis(model, {
      u: -0.2,
      v: 0.9,
      note: "test",
    });
    const right = predictIndependentAxis(model, {
      u: 0.2,
      v: 0.9,
      note: "test",
    });
    // Changing only u should move x, not y (same v).
    expect(Math.abs(left.y - right.y)).toBeLessThan(1e-9);
    expect(Math.abs(left.x - right.x)).toBeGreaterThan(0.05);
  });

  it("evaluates shared estimators without putting val/late into fit", () => {
    const { raw, targets } = makeRaw(42);
    const bundle = analyzeStableGaze({
      raw,
      targets,
      frozenPlane: { left: 0, top: 0, width: 800, height: 450 },
      frozenCameraFrame: { widthPx: 1280, heightPx: 720 },
      experimentSeed: 42,
      meanKeyWidthPx: 70,
      dataSource: "synthetic_fixture",
      nowMs: 1,
    });
    expect(bundle.estimators.map((e) => e.id)).toEqual([
      "legacy_v1_control",
      "eye_width_indep_axis",
      "eye_width_std_affine",
    ]);
    const ns = new Set(bundle.estimators.map((e) => e.sharedObservationCount));
    expect(ns.size).toBe(1);
    expect(bundle.blockRepeatability.length).toBe(9);
    expect(
      bundle.blockRepeatability.every((r) => (r.gapMs ?? 0) > 0),
    ).toBe(true);
    expect(bundle.notes.some((n) => n.includes("no λ sweep"))).toBe(true);
    // Sanity: eye-width UV extracts on fixture.
    expect(
      extractMinimalIris(raw[0]!.face, "eye_width_v", {
        widthPx: 1280,
        heightPx: 720,
      }),
    ).not.toBeNull();
  });

  it("export allowlist excludes raw face / coefficients", () => {
    const { raw, targets } = makeRaw(7);
    const bundle = analyzeStableGaze({
      raw,
      targets,
      frozenPlane: { left: 0, top: 0, width: 800, height: 450 },
      frozenCameraFrame: { widthPx: 1280, heightPx: 720 },
      experimentSeed: 7,
      dataSource: "synthetic_fixture",
    });
    const polluted = {
      ...bundle,
      rawFaceFeatures: raw.map((r) => r.face),
    } as typeof bundle & { rawFaceFeatures: FaceFeaturesV1[] };
    const allowed = allowlistStableGaze(polluted);
    expect(
      Object.keys(allowed).includes("rawFaceFeatures" as never),
    ).toBe(false);
    const json = stableGazeExportJson(
      buildStableGazeExport({ bundle: polluted, nowMs: 9 }),
    );
    expect(json).not.toMatch(/face_landmarks/);
    expect(json).not.toMatch(/uvNorm/);
    expect(json).not.toMatch(/betaX/);
    expect(json).toMatch(/"experimentSeed"/);
    expect(json).toMatch(/"blockRepeatability"/);
  });

  it("session clears raw faces after complete", () => {
    let now = 0;
    const session = new StableGazeSession({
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
      session.ingestFeatures(meshForGaze(cur.x - 0.5, cur.y - 0.5, now), now);
    }
    expect(session.getSnapshot().phase).toBe("complete");
    expect(session.getSnapshot().bundle?.experimentSeed).toBe(11);
    expect(session.hasRawObservations()).toBe(false);
  });
});

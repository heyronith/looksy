import { describe, expect, it } from "vitest";
import { CalibrationSession } from "./calibrationSession";
import { MESH, type FaceFeaturesV1 } from "./types";

/** irisAlongEye ∈ [0,1] places both irises along their eye segments (feature mean_u). */
function goodFace(timestampMs: number, irisAlongEye = 0.5): FaceFeaturesV1 {
  const face = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5 }));
  face[MESH.LEFT_EYE_OUTER] = { x: 0.3, y: 0.4 };
  face[MESH.LEFT_EYE_INNER] = { x: 0.4, y: 0.4 };
  face[MESH.RIGHT_EYE_INNER] = { x: 0.6, y: 0.4 };
  face[MESH.RIGHT_EYE_OUTER] = { x: 0.7, y: 0.4 };
  face[MESH.LEFT_IRIS_CENTER] = { x: 0.3 + 0.1 * irisAlongEye, y: 0.4 };
  face[MESH.RIGHT_IRIS_CENTER] = { x: 0.6 + 0.1 * irisAlongEye, y: 0.4 };
  return {
    schema_version: 1,
    timestamp_ms: timestampMs,
    face_landmarks: face,
    left_eye: [],
    right_eye: [],
    left_iris: [face[MESH.LEFT_IRIS_CENTER]!],
    right_iris: [face[MESH.RIGHT_IRIS_CENTER]!],
    left_eye_openness: 0.9,
    right_eye_openness: 0.9,
    head_pose: { yaw: 0, pitch: 0, roll: 0 },
    face_confidence: 1,
  };
}

describe("CalibrationSession sampling protocol", () => {
  it("does not accept samples during settling after target display", () => {
    let now = 1000;
    const session = new CalibrationSession({
      samplesPerPoint: 2,
      settleMs: 500,
      minSampleSpacingMs: 50,
      nowMs: () => now,
    });
    session.start();
    expect(session.getSnapshot().awaitingDisplay).toBe(true);
    session.notifyTargetDisplayed(1000);
    expect(session.getSnapshot().phase).toBe("settling");

    now = 1200; // still settling
    session.ingestFeatures(goodFace(10), now);
    expect(session.getSnapshot().collected).toBe(0);
    expect(session.getSnapshot().phase).toBe("settling");

    now = 1600; // settled
    session.ingestFeatures(goodFace(100), now);
    expect(session.getSnapshot().collected).toBe(1);
    expect(session.getSnapshot().phase).toBe("point_collecting");
  });

  it("rejects premature completion from burst frames without settle/spacing", () => {
    let now = 0;
    const session = new CalibrationSession({
      samplesPerPoint: 3,
      settleMs: 600,
      minSampleSpacingMs: 80,
      nowMs: () => now,
    });
    session.start();
    session.notifyTargetDisplayed(0);
    // Burst of 3 frames within settle window must not complete the point.
    for (let i = 0; i < 3; i += 1) {
      now = 50 + i;
      session.ingestFeatures(goodFace(i + 1), now);
    }
    expect(session.getSnapshot().collected).toBe(0);
    expect(session.getSnapshot().index).toBe(0);
  });

  it("enforces unique timestamps and minimum spacing", () => {
    let now = 1000;
    const session = new CalibrationSession({
      samplesPerPoint: 3,
      settleMs: 100,
      minSampleSpacingMs: 80,
      nowMs: () => now,
    });
    session.start();
    session.notifyTargetDisplayed(1000);
    now = 1200;
    session.ingestFeatures(goodFace(200), now);
    expect(session.getSnapshot().collected).toBe(1);

    // Stale / duplicate feature timestamp
    now = 1400;
    session.ingestFeatures(goodFace(200), now);
    expect(session.getSnapshot().collected).toBe(1);
    expect(session.getSnapshot().rejectedForPoint).toBeGreaterThan(0);

    // Too close in feature time
    now = 1500;
    session.ingestFeatures(goodFace(240), now);
    expect(session.getSnapshot().collected).toBe(1);

    now = 1600;
    session.ingestFeatures(goodFace(300), now);
    expect(session.getSnapshot().collected).toBe(2);
  });

  it("rejects unstable fixation jumps", () => {
    let now = 0;
    const session = new CalibrationSession({
      samplesPerPoint: 4,
      settleMs: 50,
      minSampleSpacingMs: 10,
      maxIrisMotion: 0.05,
      maxRejectsPerPoint: 1,
      nowMs: () => now,
    });
    session.start();
    session.notifyTargetDisplayed(0);
    now = 100;
    session.ingestFeatures(goodFace(100, 0.5), now);
    expect(session.getSnapshot().collected).toBe(1);
    now = 200;
    session.ingestFeatures(goodFace(200, 0.0), now); // Δmean_u ≈ 0.5
    expect(session.getSnapshot().collected).toBe(1);
    expect(session.getSnapshot().phase).toBe("point_failed");
    expect(session.getSnapshot().message).toMatch(/unstable_fixation/);
  });

  it("applies the same settle gate after a target transition", () => {
    let now = 0;
    const session = new CalibrationSession({
      samplesPerPoint: 1,
      settleMs: 400,
      minSampleSpacingMs: 10,
      includeExtras: false,
      nowMs: () => now,
    });
    session.start();
    session.notifyTargetDisplayed(0);
    now = 500;
    session.ingestFeatures(goodFace(10), now);
    // Point completed → next target awaiting display
    expect(session.getSnapshot().index).toBe(1);
    expect(session.getSnapshot().awaitingDisplay).toBe(true);
    expect(session.getSnapshot().collected).toBe(0);
    now = 2000;
    session.ingestFeatures(goodFace(20), now);
    expect(session.getSnapshot().index).toBe(1);
    session.notifyTargetDisplayed(2000);
    now = 2500;
    session.ingestFeatures(goodFace(30), now);
    // samplesPerPoint=1 completes the point and advances again
    expect(session.getSnapshot().index).toBe(2);
    expect(session.getSnapshot().awaitingDisplay).toBe(true);
  });

  it("cancels without producing a model", () => {
    const session = new CalibrationSession({ samplesPerPoint: 2, settleMs: 0 });
    session.start();
    session.notifyTargetDisplayed(0);
    session.ingestFeatures(goodFace(1), 1);
    session.cancel();
    expect(session.getSnapshot().phase).toBe("cancelled");
    expect(session.getSnapshot().model).toBeNull();
  });

  it("retries a failed point and resets settle", () => {
    let now = 0;
    const session = new CalibrationSession({
      samplesPerPoint: 2,
      settleMs: 200,
      maxRejectsPerPoint: 2,
      nowMs: () => now,
    });
    session.start();
    session.notifyTargetDisplayed(0);
    now = 300;
    session.ingestFeatures(null, now);
    session.ingestFeatures(null, now);
    expect(session.getSnapshot().phase).toBe("point_failed");
    session.retryPoint();
    expect(session.getSnapshot().awaitingDisplay).toBe(true);
    expect(session.getSnapshot().collected).toBe(0);
  });
});

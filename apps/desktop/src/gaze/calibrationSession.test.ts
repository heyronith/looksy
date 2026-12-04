import { describe, expect, it } from "vitest";
import { CalibrationSession } from "./calibrationSession";
import { MESH, type FaceFeaturesV1 } from "./types";

/** irisAlongEye ∈ [0,1] places both irises along their eye segments. */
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

describe("CalibrationSession clock consistency", () => {
  it("reports ~600ms settling after display using one monotonic clock (UI pattern)", () => {
    let now = 12_000; // performance.now()-like page offset, not Date.now()
    const session = new CalibrationSession({
      samplesPerPoint: 2,
      settleMs: 600,
      nowMs: () => now,
    });
    session.start();
    // Mimic CalibrationPanel: notify + snapshot with the same clock.
    session.notifyTargetDisplayed(now);
    const immediate = session.getSnapshot();
    expect(immediate.phase).toBe("settling");
    expect(immediate.settleRemainingMs).toBeGreaterThan(550);
    expect(immediate.settleRemainingMs).toBeLessThanOrEqual(600);

    now = 12_300;
    expect(session.getSnapshot().phase).toBe("settling");
    expect(session.getSnapshot().settleRemainingMs).toBeGreaterThan(250);
    expect(session.getSnapshot().settleRemainingMs).toBeLessThan(350);

    now = 12_600;
    const after = session.getSnapshot();
    expect(after.phase).toBe("point_collecting");
    expect(after.settleRemainingMs).toBe(0);
  });

  it("does not accept samples before settle ends; rejects pre-settle feature timestamps", () => {
    let now = 1000;
    const session = new CalibrationSession({
      samplesPerPoint: 2,
      settleMs: 600,
      minSampleSpacingMs: 50,
      nowMs: () => now,
    });
    session.start();
    session.notifyTargetDisplayed(1000);

    now = 1200;
    session.ingestFeatures(goodFace(1100), now);
    expect(session.getSnapshot().collected).toBe(0);
    expect(session.getSnapshot().phase).toBe("settling");

    // Wall clock past settle, but frame was captured during settle.
    now = 1700;
    session.ingestFeatures(goodFace(1500), now); // 1500 < 1000+600
    expect(session.getSnapshot().collected).toBe(0);
    expect(session.getSnapshot().rejectedForPoint).toBeGreaterThan(0);

    session.ingestFeatures(goodFace(1700), now);
    expect(session.getSnapshot().collected).toBe(1);
    expect(session.getSnapshot().phase).toBe("point_collecting");
  });

  it("supports cancel, retry, and next-target settle reset on one clock", () => {
    let now = 5000;
    const session = new CalibrationSession({
      samplesPerPoint: 1,
      settleMs: 200,
      minSampleSpacingMs: 10,
      nowMs: () => now,
    });
    session.start();
    session.notifyTargetDisplayed(5000);
    now = 5300;
    session.ingestFeatures(goodFace(5300), now);
    expect(session.getSnapshot().index).toBe(1);
    expect(session.getSnapshot().awaitingDisplay).toBe(true);

    session.notifyTargetDisplayed(5400);
    expect(session.getSnapshot().settleRemainingMs).toBeGreaterThan(150);

    session.cancel();
    expect(session.getSnapshot().phase).toBe("cancelled");
    expect(session.getSnapshot().model).toBeNull();

    session.start();
    session.notifyTargetDisplayed(6000);
    now = 6100;
    session.ingestFeatures(null, now);
    // force fail via rejects
    const failSession = new CalibrationSession({
      samplesPerPoint: 2,
      settleMs: 50,
      maxRejectsPerPoint: 1,
      nowMs: () => now,
    });
    failSession.start();
    failSession.notifyTargetDisplayed(now);
    now += 100;
    failSession.ingestFeatures(null, now);
    expect(failSession.getSnapshot().phase).toBe("point_failed");
    failSession.retryPoint();
    expect(failSession.getSnapshot().awaitingDisplay).toBe(true);
    expect(failSession.getSnapshot().collected).toBe(0);
  });
});

describe("CalibrationSession plane freeze", () => {
  it("invalidates an active session when the calibration plane moves", () => {
    let now = 0;
    const session = new CalibrationSession({
      samplesPerPoint: 4,
      settleMs: 100,
      nowMs: () => now,
      planeMoveTolerancePx: 2,
    });
    session.setPlane({ left: 10, top: 20, width: 800, height: 450 });
    session.start();
    expect(session.getSnapshot().frozenPlane).toEqual({
      left: 10,
      top: 20,
      width: 800,
      height: 450,
    });
    session.notifyTargetDisplayed(0);
    now = 200;
    session.ingestFeatures(goodFace(200), now);
    expect(session.getSnapshot().collected).toBe(1);

    session.setPlane({ left: 40, top: 20, width: 800, height: 450 });
    expect(session.getSnapshot().phase).toBe("point_failed");
    expect(session.getSnapshot().message).toMatch(/plane moved/i);
  });

  it("warns after complete if the plane drifts (does not silently keep claiming validity)", () => {
    let now = 0;
    const session = new CalibrationSession({
      samplesPerPoint: 1,
      settleMs: 0,
      minSampleSpacingMs: 1,
      nowMs: () => now,
      // Tiny plan: still many targets; force complete via cancel path for warning test
      planeMoveTolerancePx: 2,
    });
    session.setPlane({ left: 0, top: 0, width: 640, height: 360 });
    session.start();
    // Manually mark complete-like state by finishing one point then moving after fake complete
    session.notifyTargetDisplayed(0);
    now = 10;
    // Collect enough is hard; instead simulate post-complete via finishing then setPlane
    // Complete path: cancel isn't complete. Use start → immediately set phase by finishing all is heavy.
    // Call finish indirectly: ingest until cancelled... Simpler: start, then poke private via setPlane after forcing complete message.
    // Use a session that completes: override by collecting with samplesPerPoint and many rapid points is slow.
    // Direct approach: start, cancel, then we need complete. Let's fit by completing 13 points with settle 0.
    const fast = new CalibrationSession({
      samplesPerPoint: 1,
      settleMs: 0,
      minSampleSpacingMs: 0,
      maxIrisMotion: 10,
      nowMs: () => now,
      planeMoveTolerancePx: 2,
      includeExtras: false,
    });
    fast.setPlane({ left: 0, top: 0, width: 640, height: 360 });
    fast.start();
    const total = fast.getSnapshot().targets.length;
    for (let i = 0; i < total; i += 1) {
      now += 1;
      fast.notifyTargetDisplayed(now);
      now += 1;
      fast.ingestFeatures(goodFace(now), now);
    }
    expect(fast.getSnapshot().phase).toBe("complete");
    expect(fast.getSnapshot().planeDriftWarning).toBe(false);
    expect(fast.getSnapshot().diagnostics).not.toBeNull();
    expect(fast.getSnapshot().diagnostics?.dataSource).toBe("session_held_out");
    expect(fast.getSnapshot().diagnostics?.perTarget.length).toBeGreaterThan(0);
    expect(fast.getSnapshot().fitConfig).toEqual({
      basisKind: "polynomial",
      ridgeLambda: 0.08,
      featureSubset: "combined",
    });
    expect(fast.getSnapshot().model?.basisKind).toBe("polynomial");
    expect(fast.getSnapshot().model?.ridgeLambda).toBe(0.08);
    expect(fast.getSnapshot().model?.featureSubset).toBe("combined");
    fast.setPlane({ left: 0, top: 50, width: 640, height: 360 });
    expect(fast.getSnapshot().planeDriftWarning).toBe(true);
    expect(fast.getSnapshot().message).toMatch(/moved after fitting/i);
  });
});

describe("CalibrationSession sampling protocol", () => {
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
    for (let i = 0; i < 3; i += 1) {
      now = 50 + i;
      session.ingestFeatures(goodFace(i + 1), now);
    }
    expect(session.getSnapshot().collected).toBe(0);
    expect(session.getSnapshot().index).toBe(0);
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
    session.ingestFeatures(goodFace(200, 0.0), now);
    expect(session.getSnapshot().collected).toBe(1);
    expect(session.getSnapshot().phase).toBe("point_failed");
    expect(session.getSnapshot().message).toMatch(/unstable_fixation/);
  });

  it("reflects session rejects in the accuracy report (not always zero)", () => {
    let now = 0;
    const session = new CalibrationSession({
      samplesPerPoint: 1,
      settleMs: 0,
      minSampleSpacingMs: 0,
      maxIrisMotion: 10,
      maxRejectsPerPoint: 100,
      nowMs: () => now,
      includeExtras: false,
    });
    session.setPlane({ left: 0, top: 0, width: 640, height: 360 });
    session.start();
    const total = session.getSnapshot().targets.length;
    for (let i = 0; i < total; i += 1) {
      now += 1;
      session.notifyTargetDisplayed(now);
      now += 1;
      // One unusable frame per target before the good sample.
      session.ingestFeatures(null, now);
      now += 1;
      session.ingestFeatures(goodFace(now), now);
    }
    const snap = session.getSnapshot();
    expect(snap.phase).toBe("complete");
    expect(snap.report).not.toBeNull();
    expect(snap.model?.rejectedSampleCount).toBeGreaterThan(0);
    const rejected =
      (snap.report!.train.rejected ?? 0) + (snap.report!.validation.rejected ?? 0);
    expect(rejected).toBe(total);
    expect(snap.report!.validation.rejected).toBeGreaterThan(0);
  });
});

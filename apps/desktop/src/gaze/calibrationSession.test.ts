import { describe, expect, it } from "vitest";
import { CalibrationSession } from "./calibrationSession";
import { MESH, type FaceFeaturesV1 } from "./types";

function goodFace(): FaceFeaturesV1 {
  const face = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5 }));
  face[MESH.LEFT_EYE_OUTER] = { x: 0.3, y: 0.4 };
  face[MESH.LEFT_EYE_INNER] = { x: 0.4, y: 0.4 };
  face[MESH.RIGHT_EYE_INNER] = { x: 0.6, y: 0.4 };
  face[MESH.RIGHT_EYE_OUTER] = { x: 0.7, y: 0.4 };
  face[MESH.LEFT_IRIS_CENTER] = { x: 0.35, y: 0.4 };
  face[MESH.RIGHT_IRIS_CENTER] = { x: 0.65, y: 0.4 };
  return {
    schema_version: 1,
    timestamp_ms: 1,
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

describe("CalibrationSession", () => {
  it("cancels without producing a model", () => {
    const session = new CalibrationSession({ samplesPerPoint: 2 });
    session.start();
    session.ingestFeatures(goodFace());
    session.cancel();
    const snap = session.getSnapshot();
    expect(snap.phase).toBe("cancelled");
    expect(snap.model).toBeNull();
  });

  it("rejects invalid observations and allows retry", () => {
    const session = new CalibrationSession({
      samplesPerPoint: 2,
      maxRejectsPerPoint: 3,
    });
    session.start();
    session.ingestFeatures(null);
    session.ingestFeatures(null);
    session.ingestFeatures(null);
    expect(session.getSnapshot().phase).toBe("point_failed");
    session.retryPoint();
    expect(session.getSnapshot().phase).toBe("point_collecting");
    expect(session.getSnapshot().collected).toBe(0);
  });
});

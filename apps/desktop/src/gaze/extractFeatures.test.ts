import { describe, expect, it } from "vitest";
import { extractGazeFeatures, isUsableForCalibration } from "./extractFeatures";
import { FEATURE_NAMES, MESH, type FaceFeaturesV1 } from "./types";

function blankFeatures(over: Partial<FaceFeaturesV1> = {}): FaceFeaturesV1 {
  const face = Array.from({ length: 478 }, (_, i) => ({
    x: 0.4 + (i % 10) * 0.01,
    y: 0.4 + Math.floor(i / 10) * 0.002,
  }));
  // Place eye corners + iris centers in sensible positions.
  face[MESH.LEFT_EYE_OUTER] = { x: 0.3, y: 0.4 };
  face[MESH.LEFT_EYE_INNER] = { x: 0.4, y: 0.4 };
  face[MESH.RIGHT_EYE_INNER] = { x: 0.6, y: 0.4 };
  face[MESH.RIGHT_EYE_OUTER] = { x: 0.7, y: 0.4 };
  face[MESH.LEFT_IRIS_CENTER] = { x: 0.35, y: 0.4 };
  face[MESH.RIGHT_IRIS_CENTER] = { x: 0.65, y: 0.4 };

  return {
    schema_version: 1,
    timestamp_ms: 100,
    face_landmarks: face,
    left_eye: [face[MESH.LEFT_EYE_OUTER]!, face[MESH.LEFT_EYE_INNER]!],
    right_eye: [face[MESH.RIGHT_EYE_INNER]!, face[MESH.RIGHT_EYE_OUTER]!],
    left_iris: [face[MESH.LEFT_IRIS_CENTER]!],
    right_iris: [face[MESH.RIGHT_IRIS_CENTER]!],
    left_eye_openness: 0.9,
    right_eye_openness: 0.9,
    head_pose: { yaw: 0, pitch: 0, roll: 0 },
    face_confidence: 0.9,
    ...over,
  };
}

describe("extractGazeFeatures", () => {
  it("builds a fixed-length valid vector from synthetic mesh landmarks", () => {
    const sample = extractGazeFeatures(blankFeatures());
    expect(sample.validity).toBe("valid");
    expect(sample.vector).toHaveLength(FEATURE_NAMES.length);
    expect(isUsableForCalibration(sample)).toBe(true);
    expect(sample.leftIris).toEqual({ x: 0.35, y: 0.4 });
  });

  it("rejects blinks via openness heuristic", () => {
    const sample = extractGazeFeatures(
      blankFeatures({ left_eye_openness: 0.1, right_eye_openness: 0.1 }),
    );
    expect(sample.validity).toBe("blink");
    expect(sample.vector).toBeNull();
  });

  it("rejects missing face", () => {
    expect(extractGazeFeatures(null).validity).toBe("no_face");
  });

  it("rejects missing iris landmarks", () => {
    const f = blankFeatures();
    f.face_landmarks[MESH.LEFT_IRIS_CENTER] = undefined as unknown as {
      x: number;
      y: number;
    };
    f.face_landmarks[MESH.RIGHT_IRIS_CENTER] = undefined as unknown as {
      x: number;
      y: number;
    };
    // Truncate so mesh indices are gone and clear iris arrays.
    f.face_landmarks = f.face_landmarks.slice(0, 100);
    f.left_iris = [];
    f.right_iris = [];
    const sample = extractGazeFeatures(f);
    expect(sample.validity).toBe("missing_iris");
  });
});

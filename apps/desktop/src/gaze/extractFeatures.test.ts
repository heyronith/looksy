import { describe, expect, it } from "vitest";
import {
  extractGazeFeatures,
  irisInEyeGazeCentric,
  isUsableForCalibration,
} from "./extractFeatures";
import { FEATURE_NAMES, MESH, type FaceFeaturesV1 } from "./types";

function blankFeatures(over: Partial<FaceFeaturesV1> = {}): FaceFeaturesV1 {
  const face = Array.from({ length: 478 }, (_, i) => ({
    x: 0.4 + (i % 10) * 0.01,
    y: 0.4 + Math.floor(i / 10) * 0.002,
  }));
  // Place eye corners + iris centers in sensible positions.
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
    f.face_landmarks = f.face_landmarks.slice(0, 100);
    f.left_iris = [];
    f.right_iris = [];
    const sample = extractGazeFeatures(f);
    expect(sample.validity).toBe("missing_iris");
  });

  it("gives conjugate horizontal iris features the same sign (+u = look right)", () => {
    const centered = extractGazeFeatures(blankFeatures())!;
    const lookRight = blankFeatures();
    // Both irises shift right in image (conjugate look-right).
    lookRight.face_landmarks[MESH.LEFT_IRIS_CENTER] = { x: 0.38, y: 0.4 };
    lookRight.face_landmarks[MESH.RIGHT_IRIS_CENTER] = { x: 0.68, y: 0.4 };
    lookRight.left_iris = [lookRight.face_landmarks[MESH.LEFT_IRIS_CENTER]!];
    lookRight.right_iris = [lookRight.face_landmarks[MESH.RIGHT_IRIS_CENTER]!];
    const rightSample = extractGazeFeatures(lookRight);
    expect(rightSample.vector).not.toBeNull();
    const dLu = rightSample.vector![0]! - centered.vector![0]!;
    const dRu = rightSample.vector![2]! - centered.vector![2]!;
    const dMean = rightSample.vector![4]! - centered.vector![4]!;
    expect(dLu).toBeGreaterThan(0);
    expect(dRu).toBeGreaterThan(0);
    expect(dMean).toBeGreaterThan(0);
  });

  it("gives conjugate vertical iris features the same sign (+v = look down)", () => {
    const centered = extractGazeFeatures(blankFeatures())!;
    const lookDown = blankFeatures();
    lookDown.face_landmarks[MESH.LEFT_IRIS_CENTER] = { x: 0.35, y: 0.41 };
    lookDown.face_landmarks[MESH.RIGHT_IRIS_CENTER] = { x: 0.65, y: 0.41 };
    lookDown.left_iris = [lookDown.face_landmarks[MESH.LEFT_IRIS_CENTER]!];
    lookDown.right_iris = [lookDown.face_landmarks[MESH.RIGHT_IRIS_CENTER]!];
    const downSample = extractGazeFeatures(lookDown);
    expect(downSample.vector).not.toBeNull();
    const dLv = downSample.vector![1]! - centered.vector![1]!;
    const dRv = downSample.vector![3]! - centered.vector![3]!;
    expect(dLv).toBeGreaterThan(0);
    expect(dRv).toBeGreaterThan(0);
  });

  it("scales vertical iris by eyelid opening (aspect-aware)", () => {
    const corners = { outer: { x: 0.3, y: 0.4 }, inner: { x: 0.4, y: 0.4 } };
    const iris = { x: 0.35, y: 0.41 };
    const withLid = irisInEyeGazeCentric(iris, corners, 0.02)!;
    const withoutLid = irisInEyeGazeCentric(iris, corners, null)!;
    // Smaller vertical span → larger |v| for the same pixel offset.
    expect(Math.abs(withLid.v)).toBeGreaterThan(Math.abs(withoutLid.v));
  });
});

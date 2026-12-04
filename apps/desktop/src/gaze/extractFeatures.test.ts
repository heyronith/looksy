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

  it("scales vertical iris by eyelid opening (partial closure floors noise)", () => {
    const corners = { outer: { x: 0.3, y: 0.4 }, inner: { x: 0.4, y: 0.4 } };
    const iris = { x: 0.35, y: 0.41 };
    const openLids = { upper: { x: 0.35, y: 0.38 }, lower: { x: 0.35, y: 0.42 } };
    const withLid = irisInEyeGazeCentric(iris, corners, openLids, null)!;
    const withoutLid = irisInEyeGazeCentric(iris, corners, null, null)!;
    // Smaller vertical span → larger |v| for the same offset.
    expect(Math.abs(withLid.v)).toBeGreaterThan(Math.abs(withoutLid.v));

    // Near-closed lids floor vs eye width — must not explode |v|.
    const tinyLids = {
      upper: { x: 0.35, y: 0.3999 },
      lower: { x: 0.35, y: 0.4001 },
    };
    const floored = irisInEyeGazeCentric(iris, corners, tinyLids, null)!;
    expect(Number.isFinite(floored.v)).toBe(true);
    expect(Math.abs(floored.v)).toBeLessThan(2);
    expect(floored.note.toLowerCase()).toMatch(/floor/);
  });

  it("uses pixel-isotropic geometry under different camera aspects", () => {
    const corners = { outer: { x: 0.3, y: 0.4 }, inner: { x: 0.4, y: 0.4 } };
    const lids = { upper: { x: 0.35, y: 0.38 }, lower: { x: 0.35, y: 0.42 } };
    // Without lids, v falls back to horizontal span → aspect enters via W/H.
    const iris = { x: 0.35, y: 0.41 };
    const square = irisInEyeGazeCentric(iris, corners, null, {
      widthPx: 640,
      heightPx: 640,
    })!;
    const wide = irisInEyeGazeCentric(iris, corners, null, {
      widthPx: 1280,
      heightPx: 720,
    })!;
    expect(square.note.toLowerCase()).toMatch(/pixel/);
    expect(wide.note.toLowerCase()).toMatch(/pixel/);
    // v = (Δy·H) / (Δx·W) → square vs 16:9 differ.
    expect(Math.abs(wide.v)).not.toBeCloseTo(Math.abs(square.v), 3);
    // Pixel-space also differs from the dimensionless per-axis convention.
    const noFrame = irisInEyeGazeCentric(iris, corners, null, null)!;
    expect(Math.abs(wide.v)).not.toBeCloseTo(Math.abs(noFrame.v), 3);

    // Same aspect ratio at different resolutions → identical u/v (scale cancels).
    const irisRight = { x: 0.36, y: 0.4 };
    const a = irisInEyeGazeCentric(irisRight, corners, lids, {
      widthPx: 640,
      heightPx: 360,
    })!;
    const b = irisInEyeGazeCentric(irisRight, corners, lids, {
      widthPx: 1920,
      heightPx: 1080,
    })!;
    expect(a.u).toBeCloseTo(b.u, 10);
    expect(a.v).toBeCloseTo(b.v, 10);
  });

  it("handles tilted eyes in pixel space without mixed-axis hypot on norms", () => {
    // Eye corners tilted ~26°: Δx=0.08, Δy=0.04 in normalized coords.
    const corners = { outer: { x: 0.3, y: 0.38 }, inner: { x: 0.38, y: 0.42 } };
    const mid = {
      x: (corners.outer.x + corners.inner.x) / 2,
      y: (corners.outer.y + corners.inner.y) / 2,
    };
    const lids = {
      upper: { x: mid.x, y: mid.y - 0.02 },
      lower: { x: mid.x, y: mid.y + 0.02 },
    };
    const iris = { x: mid.x + 0.02, y: mid.y };
    const noFrame = irisInEyeGazeCentric(iris, corners, lids, null)!;
    const framed = irisInEyeGazeCentric(iris, corners, lids, {
      widthPx: 1280,
      heightPx: 720,
    })!;
    expect(Number.isFinite(noFrame.u)).toBe(true);
    expect(Number.isFinite(framed.u)).toBe(true);
    // Absent frame: per-axis convention note; with frame: pixel-space.
    expect(noFrame.note.toLowerCase()).toMatch(/normalized|per-axis/);
    expect(framed.note.toLowerCase()).toMatch(/pixel/);
    // Mixed-axis hypot on norms would inflate horizSpan; pixel path differs.
    expect(Math.abs(framed.u - noFrame.u)).toBeGreaterThan(1e-6);
  });

  it("rejects degenerate horizontal eye span", () => {
    const corners = { outer: { x: 0.35, y: 0.4 }, inner: { x: 0.3500001, y: 0.4 } };
    const iris = { x: 0.35, y: 0.4 };
    expect(irisInEyeGazeCentric(iris, corners, null, null)).toBeNull();
    expect(
      irisInEyeGazeCentric(iris, corners, null, {
        widthPx: 640,
        heightPx: 360,
      }),
    ).toBeNull();
  });

  it("notes absent camera frame explicitly in sample notes", () => {
    const noFrame = extractGazeFeatures(blankFeatures());
    expect(noFrame.notes.some((n) => /frame size unavailable/i.test(n))).toBe(
      true,
    );
    const withFrame = extractGazeFeatures(blankFeatures(), {
      frame: { widthPx: 1280, heightPx: 720 },
    });
    expect(
      withFrame.notes.some((n) => /1280×720/i.test(n) || /1280x720/i.test(n)),
    ).toBe(true);
  });
});

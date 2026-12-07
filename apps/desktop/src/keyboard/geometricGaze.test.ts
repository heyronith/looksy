import { describe, expect, it } from "vitest";
import type { FaceFeaturesV1 } from "../tracking/types";
import {
  applyGeometricRefit,
  binocularIrisGazeDeg,
  estimateGeometricPlaneNorm,
  fitGeometricRefitAffine,
  irisLocalGazeDeg,
  rayHitPlaneNorm,
} from "./geometricGaze";

function eyeRing(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
): { x: number; y: number }[] {
  return [
    { x: cx - rx, y: cy },
    { x: cx + rx, y: cy },
    { x: cx, y: cy - ry },
    { x: cx, y: cy + ry },
  ];
}

describe("geometric gaze (05.6f)", () => {
  it("maps iris toward the right corner to positive yaw", () => {
    const eye = eyeRing(0.4, 0.5, 0.05, 0.03);
    const iris = [{ x: 0.44, y: 0.5 }];
    const g = irisLocalGazeDeg(eye, iris)!;
    expect(g.yawDeg).toBeGreaterThan(0);
  });

  it("ray-casts toward screen center for zero yaw/pitch", () => {
    const hit = rayHitPlaneNorm({
      eyeMm: { x: 150, y: 100, z: 550 },
      yawDeg: 0,
      pitchDeg: 0,
      plane: { left: 0, top: 0, width: 1000, height: 800 },
      mmPerPxX: 0.3,
      mmPerPxY: 0.3,
    })!;
    expect(hit.x).toBeCloseTo(150 / 300, 5);
    expect(hit.y).toBeCloseTo(100 / 240, 5);
  });

  it("estimates a plane-norm from synthetic features", () => {
    const features: FaceFeaturesV1 = {
      schema_version: 1,
      timestamp_ms: 0,
      face_landmarks: [
        { x: 0.5, y: 0.5 },
        { x: 0.51, y: 0.5 },
      ],
      left_eye: eyeRing(0.42, 0.48, 0.04, 0.02),
      right_eye: eyeRing(0.58, 0.48, 0.04, 0.02),
      left_iris: [{ x: 0.42, y: 0.48 }],
      right_iris: [{ x: 0.58, y: 0.48 }],
      left_eye_openness: 1,
      right_eye_openness: 1,
      head_pose: { yaw: 0, pitch: 0, roll: 0 },
      face_confidence: 1,
    };
    expect(binocularIrisGazeDeg(features)).not.toBeNull();
    const norm = estimateGeometricPlaneNorm({
      features,
      distanceMm: 550,
      physical: {
        widthMm: 300,
        heightMm: 200,
        viewingDistanceMm: 550,
        confirmed: true,
      },
      plane: { left: 0, top: 0, width: 1000, height: 800 },
      ctx: {
        quality: "ray_based",
        mmPerPxX: 0.3,
        mmPerPxY: 0.25,
        eyeMm: { x: 150, y: 100, z: 550 },
        note: "test",
      },
    });
    expect(norm).not.toBeNull();
    expect(norm!.x).toBeGreaterThan(0);
    expect(norm!.x).toBeLessThan(1);
  });

  it("fits and applies a geometric refit affine", () => {
    const matrix = fitGeometricRefitAffine([
      { id: "a", raw: { x: 0.1, y: 0.1 }, target: { x: 0.2, y: 0.15 } },
      { id: "b", raw: { x: 0.5, y: 0.5 }, target: { x: 0.55, y: 0.5 } },
      { id: "c", raw: { x: 0.9, y: 0.8 }, target: { x: 0.85, y: 0.75 } },
    ]);
    expect(matrix).not.toBeNull();
    expect(matrix).toHaveLength(6);
    const out = applyGeometricRefit({ x: 0.5, y: 0.5 }, matrix);
    expect(out.x).toBeCloseTo(0.55, 1);
  });
});

/** Synthetic face landmarks / meters for acceptance builds only. */

import type { FaceFeaturesV1, LandmarkPoint } from "../tracking/types";

/** 478-point mesh with a plausible face oval centred at (cx, cy). */
export function syntheticLandmarks478(
  cx = 0.5,
  cy = 0.42,
  rx = 0.1,
  ry = 0.14,
): LandmarkPoint[] {
  const pts: LandmarkPoint[] = [];
  for (let i = 0; i < 478; i++) {
    const a = (i / 478) * Math.PI * 2;
    pts.push({
      x: cx + Math.cos(a) * rx,
      y: cy + Math.sin(a) * ry,
      z: 0,
    });
  }
  pts[468] = { x: cx - rx * 0.4, y: cy - ry * 0.12, z: 0 };
  pts[473] = { x: cx + rx * 0.4, y: cy - ry * 0.12, z: 0 };
  return pts;
}

export function syntheticFaceFeatures(
  timestampMs = performance.now(),
  cx = 0.5,
  cy = 0.42,
): FaceFeaturesV1 {
  return {
    schema_version: 1,
    timestamp_ms: timestampMs,
    face_landmarks: syntheticLandmarks478(cx, cy),
    left_eye: [],
    right_eye: [],
    left_iris: [],
    right_iris: [],
    left_eye_openness: 0.9,
    right_eye_openness: 0.9,
    head_pose: { yaw: 0, pitch: 0, roll: 0 },
    face_confidence: 1,
  };
}

/** Synthetic face landmarks / meters for acceptance builds only. */

import type { FaceFeaturesV1, LandmarkPoint } from "../tracking/types";

/** 478-point mesh with a plausible face oval centred in frame. */
export function syntheticLandmarks478(): LandmarkPoint[] {
  const pts: LandmarkPoint[] = [];
  for (let i = 0; i < 478; i++) {
    const a = (i / 478) * Math.PI * 2;
    pts.push({
      x: 0.5 + Math.cos(a) * 0.12,
      y: 0.42 + Math.sin(a) * 0.16,
      z: 0,
    });
  }
  pts[468] = { x: 0.44, y: 0.4, z: 0 };
  pts[473] = { x: 0.56, y: 0.4, z: 0 };
  return pts;
}

export function syntheticFaceFeatures(timestampMs = performance.now()): FaceFeaturesV1 {
  return {
    schema_version: 1,
    timestamp_ms: timestampMs,
    face_landmarks: syntheticLandmarks478(),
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

import type { FaceFeaturesV1, LandmarkPoint } from "./types";

export class FeatureValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FeatureValidationError";
  }
}

function requireFinitePoint(p: LandmarkPoint, ctx: string): void {
  if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) {
    throw new FeatureValidationError(`${ctx} coordinates must be finite`);
  }
  if (p.z !== undefined && !Number.isFinite(p.z)) {
    throw new FeatureValidationError(`${ctx}.z must be finite when present`);
  }
}

/** Reject malformed landmark payloads before they reach UI or future pipelines. */
export function validateFaceFeaturesV1(features: FaceFeaturesV1): FaceFeaturesV1 {
  if (features.schema_version !== 1) {
    throw new FeatureValidationError("schema_version must be 1");
  }
  if (!Number.isFinite(features.timestamp_ms) || features.timestamp_ms < 0) {
    throw new FeatureValidationError("timestamp_ms must be a non-negative finite number");
  }
  for (const [name, pts] of [
    ["face_landmarks", features.face_landmarks],
    ["left_eye", features.left_eye],
    ["right_eye", features.right_eye],
    ["left_iris", features.left_iris],
    ["right_iris", features.right_iris],
  ] as const) {
    if (!Array.isArray(pts)) {
      throw new FeatureValidationError(`${name} must be an array`);
    }
    pts.forEach((p, i) => requireFinitePoint(p, `${name}[${i}]`));
  }
  for (const [name, value] of [
    ["left_eye_openness", features.left_eye_openness],
    ["right_eye_openness", features.right_eye_openness],
    ["face_confidence", features.face_confidence],
  ] as const) {
    if (value !== null && (!Number.isFinite(value) || value < 0 || value > 1)) {
      throw new FeatureValidationError(`${name} must be null or in [0, 1]`);
    }
  }
  if (features.head_pose) {
    const { yaw, pitch, roll } = features.head_pose;
    if (![yaw, pitch, roll].every(Number.isFinite)) {
      throw new FeatureValidationError("head_pose angles must be finite");
    }
  }
  return features;
}

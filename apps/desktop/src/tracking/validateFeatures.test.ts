import { describe, expect, it } from "vitest";
import { FeatureValidationError, validateFaceFeaturesV1 } from "./validateFeatures";
import type { FaceFeaturesV1 } from "./types";

function sample(overrides: Partial<FaceFeaturesV1> = {}): FaceFeaturesV1 {
  return {
    schema_version: 1,
    timestamp_ms: 100,
    face_landmarks: [{ x: 0.5, y: 0.5 }],
    left_eye: [],
    right_eye: [],
    left_iris: [],
    right_iris: [],
    left_eye_openness: 0.9,
    right_eye_openness: 0.8,
    head_pose: { yaw: 1, pitch: 2, roll: 3 },
    face_confidence: null,
    ...overrides,
  };
}

describe("validateFaceFeaturesV1", () => {
  it("accepts finite landmark payloads", () => {
    expect(validateFaceFeaturesV1(sample()).face_landmarks).toHaveLength(1);
  });

  it("rejects non-finite landmark coordinates", () => {
    expect(() =>
      validateFaceFeaturesV1(
        sample({ face_landmarks: [{ x: Number.NaN, y: 0.2 }] }),
      ),
    ).toThrow(FeatureValidationError);
  });

  it("rejects openness outside [0, 1]", () => {
    expect(() =>
      validateFaceFeaturesV1(sample({ left_eye_openness: 1.5 })),
    ).toThrow(FeatureValidationError);
  });
});

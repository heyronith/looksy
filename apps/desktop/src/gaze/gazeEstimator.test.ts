import { describe, expect, it } from "vitest";
import { estimateGaze, toGazeSampleV1 } from "./gazeEstimator";
import type { CalibrationModelV1 } from "./types";
import { MESH, type FaceFeaturesV1 } from "./types";

function features(): FaceFeaturesV1 {
  const face = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5 }));
  face[MESH.LEFT_EYE_OUTER] = { x: 0.3, y: 0.4 };
  face[MESH.LEFT_EYE_INNER] = { x: 0.4, y: 0.4 };
  face[MESH.RIGHT_EYE_INNER] = { x: 0.6, y: 0.4 };
  face[MESH.RIGHT_EYE_OUTER] = { x: 0.7, y: 0.4 };
  face[MESH.LEFT_IRIS_CENTER] = { x: 0.35, y: 0.4 };
  face[MESH.RIGHT_IRIS_CENTER] = { x: 0.65, y: 0.4 };
  return {
    schema_version: 1,
    timestamp_ms: 42,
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

function model(): CalibrationModelV1 {
  // Constant (0.5, 0.5) predictor: bias only (affine expand still runs; betas pad with 0).
  const dim = 15; // bias + 14 features
  return {
    schema_version: 1,
    created_at_ms: 1,
    featureSchemaVersion: 2,
    ridgeLambda: 0.1,
    basisKind: "affine",
    featureSubset: "combined",
    basisNames: ["bias"],
    betaX: [0.5, ...Array(dim - 1).fill(0)],
    betaY: [0.5, ...Array(dim - 1).fill(0)],
    featureNames: [],
    featureNorm: {
      mean: Array(dim).fill(0),
      std: Array(dim).fill(1),
      eps: 1e-6,
    },
    trainPointCount: 9,
    trainSampleCount: 72,
    rejectedSampleCount: 0,
    trainRmse: 0.2,
    quality: "marginal",
  };
}

describe("estimateGaze uncertainty", () => {
  it("keeps uncertainty null and does not copy train RMSE", () => {
    const est = estimateGaze({
      features: features(),
      model: model(),
      calibrationPlane: { left: 0, top: 0, width: 800, height: 450 },
      keyboardPlane: { left: 0, top: 400, width: 800, height: 200 },
    });
    expect(est.valid).toBe(true);
    expect(est.uncertainty).toBeNull();
    expect(est.mappingFrame).toBe("settings_window_local");
    const sample = toGazeSampleV1(est, 42);
    expect(sample?.uncertainty ?? null).toBeNull();
  });

  it("refuses floating-keyboard cross-window mapping", () => {
    const est = estimateGaze({
      features: features(),
      model: model(),
      calibrationPlane: { left: 0, top: 0, width: 800, height: 450 },
      keyboardPlane: { left: 0, top: 0, width: 800, height: 200 },
      crossWindow: true,
    });
    expect(est.keyboard).toBeNull();
    expect(est.reason).toMatch(/floating keyboard/i);
  });
});

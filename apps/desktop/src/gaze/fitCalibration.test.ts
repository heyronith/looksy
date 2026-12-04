import { describe, expect, it } from "vitest";
import { expandBasis } from "./basis";
import { buildAccuracyReport } from "./evaluateCalibration";
import { extractGazeFeatures } from "./extractFeatures";
import { applyModel, fitCalibrationModel, withValidationQuality } from "./fitCalibration";
import { FEATURE_NAMES, MESH, type CollectedSample, type FaceFeaturesV1 } from "./types";

function meshForGaze(uBias: number, vBias: number): FaceFeaturesV1 {
  const face = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5 }));
  face[MESH.LEFT_EYE_OUTER] = { x: 0.3, y: 0.4 };
  face[MESH.LEFT_EYE_INNER] = { x: 0.4, y: 0.4 };
  face[MESH.RIGHT_EYE_INNER] = { x: 0.6, y: 0.4 };
  face[MESH.RIGHT_EYE_OUTER] = { x: 0.7, y: 0.4 };
  // Iris slides along the eye to encode target direction.
  face[MESH.LEFT_IRIS_CENTER] = { x: 0.3 + 0.1 * (0.5 + uBias), y: 0.4 + 0.05 * vBias };
  face[MESH.RIGHT_IRIS_CENTER] = { x: 0.6 + 0.1 * (0.5 + uBias), y: 0.4 + 0.05 * vBias };
  return {
    schema_version: 1,
    timestamp_ms: 1,
    face_landmarks: face,
    left_eye: [],
    right_eye: [],
    left_iris: [face[MESH.LEFT_IRIS_CENTER]!],
    right_iris: [face[MESH.RIGHT_IRIS_CENTER]!],
    left_eye_openness: 0.95,
    right_eye_openness: 0.95,
    head_pose: { yaw: uBias * 10, pitch: vBias * 10, roll: 0 },
    face_confidence: 1,
  };
}

function sampleAt(id: string, x: number, y: number): CollectedSample {
  const features = extractGazeFeatures(meshForGaze(x - 0.5, y - 0.5));
  if (!features.vector) throw new Error("expected valid features");
  return { targetId: id, features, target: { x, y } };
}

describe("fitCalibrationModel", () => {
  it("fits a non-affine basis and predicts near training targets", () => {
    const train: CollectedSample[] = [];
    const grid = [0.1, 0.5, 0.9];
    let i = 0;
    for (const y of grid) {
      for (const x of grid) {
        i += 1;
        // Multiple samples per point.
        for (let k = 0; k < 3; k += 1) train.push(sampleAt(`cal-${i}`, x, y));
      }
    }
    const model = fitCalibrationModel(train, { ridgeLambda: 0.05 });
    expect(model.basisKind).toBe("polynomial");
    expect(model.basisNames[0]).toBe("bias");
    expect(model.basisNames.length).toBeGreaterThan(FEATURE_NAMES.length + 1);
    expect(expandBasis(train[0]!.features.vector!).values).toHaveLength(
      model.basisNames.length,
    );

    const pred = applyModel(model, train[0]!.features.vector!);
    expect(Math.hypot(pred.x - 0.1, pred.y - 0.1)).toBeLessThan(0.15);
  });

  it("reports validation separately from train and beats constant-center baseline on synthetic data", () => {
    const train: CollectedSample[] = [];
    const grid = [0.1, 0.5, 0.9];
    let i = 0;
    for (const y of grid) {
      for (const x of grid) {
        i += 1;
        for (let k = 0; k < 4; k += 1) train.push(sampleAt(`cal-${i}`, x, y));
      }
    }
    const validation = [
      sampleAt("val-1", 0.25, 0.25),
      sampleAt("val-1", 0.25, 0.25),
      sampleAt("val-2", 0.75, 0.25),
      sampleAt("val-2", 0.75, 0.25),
      sampleAt("val-3", 0.25, 0.75),
      sampleAt("val-3", 0.25, 0.75),
      sampleAt("val-4", 0.75, 0.75),
      sampleAt("val-4", 0.75, 0.75),
    ];
    let model = fitCalibrationModel(train);
    const report = buildAccuracyReport({
      model,
      trainSamples: train,
      validationSamples: validation,
      calibrationPlane: { left: 0, top: 0, width: 800, height: 450 },
      meanKeyWidthPx: 70,
    });
    model = withValidationQuality(model, report.validation.medianNorm);
    expect(report.validation.n).toBe(8);
    expect(report.validation.medianNorm).not.toBeNull();
    expect(report.baselineCenter.medianNorm).not.toBeNull();
    expect(report.validation.medianNorm!).toBeLessThan(
      report.baselineCenter.medianNorm!,
    );
    expect(report.keyWidthUnits.available).toBe(true);
    expect(["usable_research", "marginal", "insufficient"]).toContain(model.quality);
  });
});

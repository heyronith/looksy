import { describe, expect, it } from "vitest";
import { buildAccuracyReport, formatAccuracySummary } from "./evaluateCalibration";
import { extractGazeFeatures } from "./extractFeatures";
import { fitCalibrationModel } from "./fitCalibration";
import { MESH, type CollectedSample, type FaceFeaturesV1 } from "./types";

function meshForGaze(uBias: number, vBias: number): FaceFeaturesV1 {
  const face = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5 }));
  face[MESH.LEFT_EYE_OUTER] = { x: 0.3, y: 0.4 };
  face[MESH.LEFT_EYE_INNER] = { x: 0.4, y: 0.4 };
  face[MESH.RIGHT_EYE_INNER] = { x: 0.6, y: 0.4 };
  face[MESH.RIGHT_EYE_OUTER] = { x: 0.7, y: 0.4 };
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

function syntheticTrain(): CollectedSample[] {
  const train: CollectedSample[] = [];
  const grid = [0.1, 0.5, 0.9];
  let i = 0;
  for (const y of grid) {
    for (const x of grid) {
      i += 1;
      for (let k = 0; k < 3; k += 1) train.push(sampleAt(`cal-${i}`, x, y));
    }
  }
  return train;
}

describe("buildAccuracyReport units", () => {
  it("scales pixel errors with non-square calibration plane dimensions", () => {
    const train = syntheticTrain();
    const model = fitCalibrationModel(train);
    const validation = [sampleAt("val-1", 0.25, 0.25), sampleAt("val-2", 0.75, 0.75)];

    const wide = buildAccuracyReport({
      model,
      trainSamples: train,
      validationSamples: validation,
      calibrationPlane: { left: 0, top: 0, width: 1000, height: 400 },
      meanKeyWidthPx: null,
    });
    const tall = buildAccuracyReport({
      model,
      trainSamples: train,
      validationSamples: validation,
      calibrationPlane: { left: 0, top: 0, width: 400, height: 1000 },
      meanKeyWidthPx: null,
    });

    // Same normalized errors → different pixel magnitudes when aspect differs.
    expect(wide.validation.medianNorm).toBeCloseTo(tall.validation.medianNorm!, 5);
    expect(wide.validation.planeWidthPx).toBe(1000);
    expect(tall.validation.planeHeightPx).toBe(1000);
    expect(wide.keyWidthUnits.available).toBe(false);
    expect(formatAccuracySummary(wide)).toMatch(/key-widths unavailable/);
  });

  it("computes key-width units from CSS pixel key width, not normalized cal units", () => {
    const train = syntheticTrain();
    const model = fitCalibrationModel(train);
    const validation = [sampleAt("val-1", 0.25, 0.25)];
    const report = buildAccuracyReport({
      model,
      trainSamples: train,
      validationSamples: validation,
      calibrationPlane: { left: 0, top: 0, width: 800, height: 450 },
      meanKeyWidthPx: 80,
    });
    expect(report.keyWidthUnits.available).toBe(true);
    expect(report.keyWidthUnits.meanKeyWidthPx).toBe(80);
    if (report.validation.medianPx != null) {
      expect(report.keyWidthUnits.validationMedianKeys).toBeCloseTo(
        report.validation.medianPx / 80,
      );
    }
  });
});

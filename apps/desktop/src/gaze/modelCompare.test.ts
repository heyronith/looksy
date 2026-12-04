import { describe, expect, it } from "vitest";
import { extractGazeFeatures } from "./extractFeatures";
import { applyModel, fitCalibrationModel } from "./fitCalibration";
import { maskFeatureVector } from "./featureMasks";
import {
  compareCalibrationModels,
  selectBestCandidate,
} from "./modelCompare";
import {
  isCvEligible,
  targetGroupedCrossValidate,
} from "./targetGroupedCv";
import { MESH, type CollectedSample, type FaceFeaturesV1 } from "./types";

function meshForGaze(uBias: number, vBias: number, t = 1): FaceFeaturesV1 {
  const face = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5 }));
  face[MESH.LEFT_EYE_OUTER] = { x: 0.3, y: 0.4 };
  face[MESH.LEFT_EYE_INNER] = { x: 0.4, y: 0.4 };
  face[MESH.RIGHT_EYE_INNER] = { x: 0.6, y: 0.4 };
  face[MESH.RIGHT_EYE_OUTER] = { x: 0.7, y: 0.4 };
  face[MESH.LEFT_IRIS_CENTER] = {
    x: 0.3 + 0.1 * (0.5 + uBias),
    y: 0.4 + 0.05 * vBias,
  };
  face[MESH.RIGHT_IRIS_CENTER] = {
    x: 0.6 + 0.1 * (0.5 + uBias),
    y: 0.4 + 0.05 * vBias,
  };
  return {
    schema_version: 1,
    timestamp_ms: t,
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

function sampleAt(id: string, x: number, y: number, t = 1): CollectedSample {
  const features = extractGazeFeatures(meshForGaze(x - 0.5, y - 0.5, t));
  if (!features.vector) throw new Error("expected valid features");
  return { targetId: id, features, target: { x, y } };
}

function makeTrainVal() {
  const train: CollectedSample[] = [];
  const grid = [0.1, 0.5, 0.9];
  let i = 0;
  let t = 0;
  for (const y of grid) {
    for (const x of grid) {
      i += 1;
      for (let k = 0; k < 4; k += 1) {
        t += 40;
        train.push(sampleAt(`cal-${i}`, x, y, t));
      }
    }
  }
  const validation = [
    sampleAt("val-1", 0.25, 0.25, t + 40),
    sampleAt("val-1", 0.25, 0.25, t + 80),
    sampleAt("val-2", 0.75, 0.25, t + 120),
    sampleAt("val-2", 0.75, 0.25, t + 160),
    sampleAt("val-3", 0.25, 0.75, t + 200),
    sampleAt("val-3", 0.25, 0.75, t + 240),
    sampleAt("val-4", 0.75, 0.75, t + 280),
    sampleAt("val-4", 0.75, 0.75, t + 320),
  ];
  return { train, validation };
}

const plane = { left: 0, top: 0, width: 800, height: 450 };

describe("CV-driven candidate selection", () => {
  it("ranks by fit-target CV and ignores held-out for selection", () => {
    const { train, validation } = makeTrainVal();
    const rows = compareCalibrationModels({
      trainSamples: train,
      validationSamples: validation,
      calibrationPlane: plane,
    });
    expect(rows.every((r) => typeof r.foldsAttempted === "number")).toBe(true);
    expect(rows.every((r) => typeof r.foldsSucceeded === "number")).toBe(true);
    expect(rows.every((r) => typeof r.eligible === "boolean")).toBe(true);
    expect(rows.every((r) => r.featureSubset != null)).toBe(true);

    const best = selectBestCandidate(rows);
    expect(best).not.toBeNull();
    expect(best!.featureSubset).toMatch(/iris|head|combined/);

    // Selection invariant: perturbing held-out targets must not change best id.
    const perturbedVal = validation.map((s) => ({
      ...s,
      target: { x: 1 - s.target.x, y: 1 - s.target.y },
    }));
    const rows2 = compareCalibrationModels({
      trainSamples: train,
      validationSamples: perturbedVal,
      calibrationPlane: plane,
    });
    const best2 = selectBestCandidate(rows2);
    expect(best2?.id).toBe(best!.id);
    expect(best2?.cvMedianPx).toBe(best!.cvMedianPx);
  });

  it("reports actual fold success counts (incomplete → ineligible)", () => {
    const { train } = makeTrainVal();
    // Only two targets with few samples → foldsAttempted > 0 but some may fail
    // the ≥6 train-row requirement when leaving one out.
    const tiny = train.filter(
      (s) => s.targetId === "cal-1" || s.targetId === "cal-2",
    );
    const cv = targetGroupedCrossValidate({
      trainSamples: tiny,
      calibrationPlane: plane,
      basisKind: "polynomial",
      ridgeLambda: 0.08,
    });
    expect(cv.foldsAttempted).toBe(2);
    // Each fold leaves only 4 samples → skipped (not succeeded).
    expect(cv.foldsSucceeded).toBe(0);
    expect(cv.foldCoverage).toBe(0);
    expect(isCvEligible(cv)).toBe(false);

    const full = targetGroupedCrossValidate({
      trainSamples: train,
      calibrationPlane: plane,
    });
    expect(full.foldsAttempted).toBeGreaterThanOrEqual(2);
    expect(full.foldsSucceeded).toBe(full.foldsAttempted);
    expect(isCvEligible(full)).toBe(true);
  });

  it("persists feature subset and applies masked fit consistently", () => {
    const { train } = makeTrainVal();
    const irisModel = fitCalibrationModel(train, {
      featureSubset: "iris",
      basisKind: "affine",
      ridgeLambda: 0.08,
    });
    expect(irisModel.featureSubset).toBe("iris");

    const vec = train[0]!.features.vector!;
    const masked = maskFeatureVector(vec, "iris");
    const a = applyModel(irisModel, vec);
    const b = applyModel(irisModel, masked, "iris");
    expect(a.x).toBeCloseTo(b.x, 10);
    expect(a.y).toBeCloseTo(b.y, 10);

    // Explicit subset override still works; default uses model.featureSubset.
    const headModel = fitCalibrationModel(train, {
      featureSubset: "head",
      basisKind: "affine",
    });
    expect(headModel.featureSubset).toBe("head");
    const c = applyModel(headModel, vec);
    const d = applyModel(headModel, vec, "head");
    expect(c).toEqual(d);
    // Iris vs head models must disagree on the same input (channels differ).
    expect(Math.hypot(a.x - c.x, a.y - c.y)).toBeGreaterThan(1e-6);
  });

  it("exposes executable selected candidate with subset", () => {
    const { train, validation } = makeTrainVal();
    const rows = compareCalibrationModels({
      trainSamples: train,
      validationSamples: validation,
      calibrationPlane: plane,
    });
    const best = selectBestCandidate(rows)!;
    expect(best.basisKind).toMatch(/affine|polynomial/);
    expect(best.ridgeLambda).toBeGreaterThan(0);
    expect(["iris", "head", "combined"]).toContain(best.featureSubset);
    expect(best.foldsSucceeded).toBe(best.foldsAttempted);
  });
});

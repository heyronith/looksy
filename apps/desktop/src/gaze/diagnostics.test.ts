import { describe, expect, it } from "vitest";
import { buildDiagnosticBundle } from "./buildDiagnostics";
import { buildDiagnosticExport, diagnosticExportJson } from "./diagnosticExport";
import { extractGazeFeatures } from "./extractFeatures";
import { fitCalibrationModel } from "./fitCalibration";
import { runGeometryHypotheses } from "./geometrySanity";
import { compareCalibrationModels } from "./modelCompare";
import { buildPerTargetSummaries } from "./perTargetDiagnostics";
import { probeTemporalSmoothing } from "./temporalSmooth";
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

function sampleAt(
  id: string,
  x: number,
  y: number,
  t = 1,
): CollectedSample {
  const features = extractGazeFeatures(meshForGaze(x - 0.5, y - 0.5, t));
  if (!features.vector) throw new Error("expected valid features");
  return { targetId: id, features, target: { x, y } };
}

function makeTrainVal(): {
  train: CollectedSample[];
  validation: CollectedSample[];
} {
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

describe("Task 03.5 diagnostics (synthetic fixtures — not real-webcam claims)", () => {
  it("builds per-target H/V bias and dispersion", () => {
    const { train, validation } = makeTrainVal();
    const model = fitCalibrationModel(train);
    const rows = buildPerTargetSummaries(model, validation, plane);
    expect(rows.length).toBe(4);
    for (const row of rows) {
      expect(row.n).toBe(2);
      expect(Number.isFinite(row.biasPx.x)).toBe(true);
      expect(Number.isFinite(row.biasPx.y)).toBe(true);
      expect(row.predictions).toHaveLength(2);
    }
  });

  it("runs geometry hypotheses including identity", () => {
    const { train, validation } = makeTrainVal();
    const model = fitCalibrationModel(train);
    const hyps = runGeometryHypotheses(model, validation, plane);
    expect(hyps.find((h) => h.id === "identity")).toBeTruthy();
    expect(hyps.length).toBeGreaterThanOrEqual(6);
    const identity = hyps.find((h) => h.id === "identity")!;
    expect(identity.deltaMedianPx).toBe(0);
  });

  it("compares affine vs polynomial λ sweep on the same held-out set", () => {
    const { train, validation } = makeTrainVal();
    const rows = compareCalibrationModels({
      trainSamples: train,
      validationSamples: validation,
      calibrationPlane: plane,
      meanKeyWidthPx: 70,
    });
    expect(rows.some((r) => r.basisKind === "affine")).toBe(true);
    expect(rows.filter((r) => r.basisKind === "polynomial").length).toBeGreaterThanOrEqual(3);
    expect(rows.every((r) => r.validationMedianPx == null || Number.isFinite(r.validationMedianPx))).toBe(
      true,
    );
  });

  it("probes temporal smoothing latency without claiming swipe transfer", () => {
    const { train, validation } = makeTrainVal();
    const model = fitCalibrationModel(train);
    const probe = probeTemporalSmoothing({
      model,
      validationSamples: validation,
      calibrationPlane: plane,
      windowMs: 200,
    });
    expect(probe.addedLatencyMs).toBe(100);
    expect(probe.note.toLowerCase()).toMatch(/swipe/);
  });

  it("bundles diagnostics and exports privacy-safe JSON only", () => {
    const { train, validation } = makeTrainVal();
    const model = fitCalibrationModel(train, { basisKind: "polynomial" });
    expect(model.basisKind).toBe("polynomial");
    const bundle = buildDiagnosticBundle({
      model,
      trainSamples: train,
      validationSamples: validation,
      calibrationPlane: plane,
      meanKeyWidthPx: 70,
      dataSource: "synthetic_fixture",
      nowMs: 42,
    });
    expect(bundle.dataSource).toBe("synthetic_fixture");
    expect(bundle.perTarget.length).toBe(4);
    expect(bundle.geometryHypotheses.length).toBeGreaterThan(0);
    expect(bundle.modelCompare.length).toBeGreaterThan(0);
    expect(bundle.smoothing).not.toBeNull();

    const exp = buildDiagnosticExport({
      diagnostics: bundle,
      accuracy: null,
      nowMs: 99,
    });
    expect(exp.privacy.includes_video).toBe(false);
    expect(exp.privacy.includes_raw_landmarks).toBe(false);
    expect(exp.privacy.includes_feature_vectors).toBe(false);
    const json = diagnosticExportJson(exp);
    expect(json).not.toMatch(/face_landmarks/);
    expect(json).not.toMatch(/"vector"\s*:/);
    const parsed = JSON.parse(json) as typeof exp;
    expect(parsed.privacy.includes_video).toBe(false);
  });

  it("detects mirror_x when predictions are deliberately mirrored", () => {
    const { train, validation } = makeTrainVal();
    const model = fitCalibrationModel(train);
    // Apply mirror_x to predictions by wrapping apply via hypothesis on swapped targets:
    // If we evaluate identity against mirrored targets, mirror_x should win.
    const mirroredVal = validation.map((s) => ({
      ...s,
      target: { x: 1 - s.target.x, y: s.target.y },
    }));
    const hyps = runGeometryHypotheses(model, mirroredVal, plane);
    const identity = hyps.find((h) => h.id === "identity")!;
    const mirrorX = hyps.find((h) => h.id === "mirror_x")!;
    expect(mirrorX.medianErrorPx).not.toBeNull();
    expect(identity.medianErrorPx).not.toBeNull();
    expect(mirrorX.medianErrorPx!).toBeLessThan(identity.medianErrorPx!);
  });
});

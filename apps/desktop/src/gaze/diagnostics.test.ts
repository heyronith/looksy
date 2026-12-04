import { describe, expect, it } from "vitest";
import { buildDiagnosticBundle } from "./buildDiagnostics";
import { CalibrationSession } from "./calibrationSession";
import {
  buildDiagnosticExport,
  diagnosticExportJson,
} from "./diagnosticExport";
import { extractGazeFeatures } from "./extractFeatures";
import { applyModel, fitCalibrationModel } from "./fitCalibration";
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

function goodFace(timestampMs: number, irisAlongEye = 0.5): FaceFeaturesV1 {
  return meshForGaze(irisAlongEye - 0.5, 0, timestampMs);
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

  it("compares affine/poly/λ/subset via fit-target CV (held-out exploratory)", () => {
    const { train, validation } = makeTrainVal();
    const rows = compareCalibrationModels({
      trainSamples: train,
      validationSamples: validation,
      calibrationPlane: plane,
      meanKeyWidthPx: 70,
    });
    expect(rows.some((r) => r.basisKind === "affine")).toBe(true);
    expect(
      rows.filter((r) => r.basisKind === "polynomial").length,
    ).toBeGreaterThanOrEqual(3);
    expect(
      rows.every(
        (r) =>
          r.cvMedianPx == null || Number.isFinite(r.cvMedianPx),
      ),
    ).toBe(true);
    expect(
      rows.every(
        (r) =>
          r.heldOutMedianPx == null || Number.isFinite(r.heldOutMedianPx),
      ),
    ).toBe(true);
    expect(rows.every((r) => r.foldsAttempted >= r.foldsSucceeded)).toBe(true);
  });

  it("probes temporal smoothing with theoretical lag (not measured delay)", () => {
    const { train, validation } = makeTrainVal();
    const model = fitCalibrationModel(train);
    const probe = probeTemporalSmoothing({
      model,
      validationSamples: validation,
      calibrationPlane: plane,
      windowMs: 200,
    });
    expect(probe.theoreticalLagMs).toBe(100);
    expect(probe.note.toLowerCase()).toMatch(/theoretical|filter lag/);
    expect(probe.note.toLowerCase()).toMatch(/swipe/);
  });

  it("resets smoothing history between consecutive targets with close timestamps", () => {
    const { train } = makeTrainVal();
    const model = fitCalibrationModel(train);
    // Two targets with predictions far apart; timestamps within the window so a
    // shared history would contaminate the second target's first sample.
    const closeValidation: CollectedSample[] = [
      sampleAt("val-a", 0.2, 0.2, 1000),
      sampleAt("val-a", 0.2, 0.2, 1040),
      sampleAt("val-b", 0.8, 0.8, 1080),
      sampleAt("val-b", 0.8, 0.8, 1120),
    ];

    const withReset = probeTemporalSmoothing({
      model,
      validationSamples: closeValidation,
      calibrationPlane: plane,
      windowMs: 200,
    });

    // Contaminated MA would mix val-a's last prediction into val-b's first sample.
    const predA = applyModel(model, closeValidation[1]!.features.vector!);
    const predB0 = applyModel(model, closeValidation[2]!.features.vector!);
    const contaminated = {
      x: (predA.x + predB0.x) / 2,
      y: (predA.y + predB0.y) / 2,
    };
    const contaminatedErr = Math.hypot(
      (contaminated.x - 0.8) * plane.width,
      (contaminated.y - 0.8) * plane.height,
    );
    const resetErr = Math.hypot(
      (predB0.x - 0.8) * plane.width,
      (predB0.y - 0.8) * plane.height,
    );
    expect(contaminatedErr).toBeGreaterThan(resetErr + 50);
    // With per-target reset, smoothed error stays near the reset (raw) regime.
    expect(withReset.smoothedMedianPx).not.toBeNull();
    expect(withReset.smoothedMedianPx!).toBeLessThan(contaminatedErr);
    expect(withReset.rawMedianPx).not.toBeNull();
    expect(Math.abs(withReset.smoothedMedianPx! - withReset.rawMedianPx!)).toBeLessThan(
      1e-6,
    );
  });

  it("strips sample-level predictions from exported JSON (privacy regression)", () => {
    const { train, validation } = makeTrainVal();
    const model = fitCalibrationModel(train, {
      basisKind: "polynomial",
      ridgeLambda: 0.08,
    });
    const bundle = buildDiagnosticBundle({
      model,
      trainSamples: train,
      validationSamples: validation,
      calibrationPlane: plane,
      meanKeyWidthPx: 70,
      dataSource: "synthetic_fixture",
      fitConfig: {
        basisKind: "polynomial",
        ridgeLambda: 0.08,
        featureSubset: "combined",
      },
      nowMs: 42,
    });
    // In-memory scatter data remains available for the UI.
    expect(bundle.perTarget.every((r) => r.predictions.length > 0)).toBe(true);
    expect(bundle.fitConfig).toEqual({
      basisKind: "polynomial",
      ridgeLambda: 0.08,
      featureSubset: "combined",
    });
    expect(bundle.featureSchemaVersion).toBeGreaterThanOrEqual(2);
    expect(bundle.featureAblation.length).toBeGreaterThanOrEqual(3);
    expect(bundle.targetGroupedCv).not.toBeNull();
    expect(bundle.selectedCandidate).not.toBeNull();

    const exp = buildDiagnosticExport({
      diagnostics: bundle,
      accuracy: null,
      nowMs: 99,
    });
    expect(exp.privacy.includes_video).toBe(false);
    expect(exp.privacy.includes_raw_landmarks).toBe(false);
    expect(exp.privacy.includes_feature_vectors).toBe(false);
    expect(exp.privacy.includes_sample_predictions).toBe(false);
    expect(
      exp.diagnostics.perTarget.every(
        (row) => !("predictions" in row),
      ),
    ).toBe(true);
    expect(exp.diagnostics.featureSchemaVersion).toBe(bundle.featureSchemaVersion);
    expect(exp.diagnostics.featureAblation.length).toBe(
      bundle.featureAblation.length,
    );
    expect(exp.diagnostics.targetGroupedCv?.foldsAttempted).toBe(
      bundle.targetGroupedCv?.foldsAttempted,
    );
    expect(exp.diagnostics.selectedCandidate?.id).toBe(
      bundle.selectedCandidate?.id,
    );

    const json = diagnosticExportJson(exp);
    expect(json).not.toMatch(/"predictions"/);
    expect(json).not.toMatch(/face_landmarks/);
    expect(json).not.toMatch(/"betaX"/);
    expect(json).not.toMatch(/"featureNorm"/);
    expect(json).not.toMatch(/"mean":\s*\[/);
    expect(json).toMatch(/"fitConfig"/);
    expect(json).toMatch(/"featureSchemaVersion"/);
    expect(json).toMatch(/"featureAblation"/);
    expect(json).toMatch(/"targetGroupedCv"/);
    expect(json).toMatch(/"selectedCandidate"/);
    expect(json).toMatch(/"foldsSucceeded"/);
    const parsed = JSON.parse(json) as typeof exp;
    expect(parsed.privacy.includes_sample_predictions).toBe(false);
    for (const row of parsed.diagnostics.perTarget) {
      expect(row).not.toHaveProperty("predictions");
      expect(row.n).toBeGreaterThan(0);
      expect(row.biasPx).toBeDefined();
      expect(row.dispersionNorm).toBeDefined();
    }
  });

  it("detects mirror_x when predictions are deliberately mirrored", () => {
    const { train, validation } = makeTrainVal();
    const model = fitCalibrationModel(train);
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

  it("applies selected fit config to the actual session model (Run B executable)", () => {
    let now = 0;
    const run = (
      basisKind: "affine" | "polynomial",
      ridgeLambda: number,
      featureSubset: "iris" | "head" | "combined" = "combined",
    ) => {
      now = 0;
      const fitConfig = { basisKind, ridgeLambda, featureSubset };
      const session = new CalibrationSession({
        samplesPerPoint: 1,
        settleMs: 0,
        minSampleSpacingMs: 0,
        maxIrisMotion: 10,
        nowMs: () => now,
        includeExtras: false,
        fitConfig,
      });
      session.setPlane({ left: 0, top: 0, width: 640, height: 360 });
      session.setCameraFrame({ widthPx: 1280, heightPx: 720 });
      session.start({ fitConfig });
      const total = session.getSnapshot().targets.length;
      for (let i = 0; i < total; i += 1) {
        now += 1;
        session.notifyTargetDisplayed(now);
        now += 1;
        // Vary iris slightly with target index so affine vs poly can differ.
        const along = 0.2 + (i % 5) * 0.15;
        session.ingestFeatures(goodFace(now, along), now);
      }
      const snap = session.getSnapshot();
      expect(snap.phase).toBe("complete");
      expect(snap.model).not.toBeNull();
      expect(snap.fitConfig).toEqual(fitConfig);
      expect(snap.model!.basisKind).toBe(basisKind);
      expect(snap.model!.ridgeLambda).toBe(ridgeLambda);
      expect(snap.model!.featureSubset).toBe(featureSubset);
      expect(snap.diagnostics?.fitConfig).toEqual(fitConfig);
      expect(snap.diagnostics?.selectedCandidate).not.toBeNull();
      return snap.model!;
    };

    const poly = run("polynomial", 0.08);
    const affine = run("affine", 0.08);
    const polyTight = run("polynomial", 0.01);
    const irisOnly = run("polynomial", 0.08, "iris");

    expect(poly.basisKind).toBe("polynomial");
    expect(affine.basisKind).toBe("affine");
    expect(polyTight.ridgeLambda).toBe(0.01);
    expect(irisOnly.featureSubset).toBe("iris");
    // Selection must change the fitted coefficients (not just labels).
    expect(poly.betaX.length).toBeGreaterThan(affine.betaX.length);
    expect(poly.betaX).not.toEqual(polyTight.betaX);
    expect(poly.betaX).not.toEqual(irisOnly.betaX);
  });
});

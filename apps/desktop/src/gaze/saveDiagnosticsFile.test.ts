import { describe, expect, it, vi } from "vitest";
import { buildDiagnosticBundle } from "./buildDiagnostics";
import { extractGazeFeatures } from "./extractFeatures";
import { fitCalibrationModel } from "./fitCalibration";
import {
  defaultDiagnosticsFilename,
  exportDiagnosticsToNativeFile,
} from "./saveDiagnosticsFile";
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

function makeBundle() {
  const train: CollectedSample[] = [];
  const grid = [0.1, 0.5, 0.9];
  let i = 0;
  let t = 0;
  for (const y of grid) {
    for (const x of grid) {
      i += 1;
      for (let k = 0; k < 3; k += 1) {
        t += 40;
        train.push(sampleAt(`cal-${i}`, x, y, t));
      }
    }
  }
  const validation = [
    sampleAt("val-1", 0.25, 0.25, t + 40),
    sampleAt("val-1", 0.25, 0.25, t + 80),
    sampleAt("val-2", 0.75, 0.75, t + 120),
    sampleAt("val-2", 0.75, 0.75, t + 160),
  ];
  const model = fitCalibrationModel(train, {
    basisKind: "polynomial",
    ridgeLambda: 0.08,
  });
  return buildDiagnosticBundle({
    model,
    trainSamples: train,
    validationSamples: validation,
    calibrationPlane: { left: 0, top: 0, width: 800, height: 450 },
    dataSource: "synthetic_fixture",
    fitConfig: {
      basisKind: "polynomial",
      ridgeLambda: 0.08,
      featureSubset: "combined",
    },
    nowMs: 1234,
  });
}

describe("exportDiagnosticsToNativeFile", () => {
  it("reports saved only after the native write returns a path", async () => {
    const diagnostics = makeBundle();
    const saveFn = vi.fn(async (contents: string, name: string) => {
      expect(name).toBe(defaultDiagnosticsFilename(1234));
      expect(contents).not.toMatch(/"predictions"/);
      expect(contents).toMatch(/"includes_sample_predictions": false/);
      return "/tmp/runA-poly-lambda0.08.json";
    });

    const result = await exportDiagnosticsToNativeFile({
      diagnostics,
      accuracy: null,
      nowMs: 1234,
      saveFn,
    });

    expect(saveFn).toHaveBeenCalledOnce();
    expect(result).toEqual({
      status: "saved",
      path: "/tmp/runA-poly-lambda0.08.json",
      payload: expect.objectContaining({
        schema_version: 1,
        exported_at_ms: 1234,
      }),
    });
    if (result.status === "saved") {
      expect(result.payload.privacy.includes_sample_predictions).toBe(false);
      expect(
        result.payload.diagnostics.perTarget.every(
          (row) => !("predictions" in row),
        ),
      ).toBe(true);
    }
  });

  it("surfaces cancellation without claiming success", async () => {
    const diagnostics = makeBundle();
    const result = await exportDiagnosticsToNativeFile({
      diagnostics,
      nowMs: 99,
      saveFn: async () => null,
    });
    expect(result).toEqual({ status: "cancelled" });
  });

  it("surfaces filesystem / permission errors visibly", async () => {
    const diagnostics = makeBundle();
    const result = await exportDiagnosticsToNativeFile({
      diagnostics,
      nowMs: 99,
      saveFn: async () => {
        throw new Error("Could not write diagnostics file to /denied: permission denied");
      },
    });
    expect(result.status).toBe("error");
    if (result.status === "error") {
      expect(result.message).toMatch(/permission denied/i);
    }
  });
});

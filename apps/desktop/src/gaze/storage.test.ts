import { describe, expect, it } from "vitest";
import {
  clearCalibrationLocally,
  loadCalibrationLocally,
  saveCalibrationLocally,
} from "./storage";
import { FEATURE_SCHEMA_VERSION, type CalibrationModelV1 } from "./types";

function memoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, String(v));
    },
    removeItem: (k) => {
      map.delete(k);
    },
    key: (i) => [...map.keys()][i] ?? null,
  };
}

describe("calibration storage", () => {
  it("saves and loads only after explicit write", () => {
    const storage = memoryStorage();
    expect(loadCalibrationLocally(storage)).toBeNull();
    const model: CalibrationModelV1 = {
      schema_version: 1,
      created_at_ms: 1,
      featureSchemaVersion: FEATURE_SCHEMA_VERSION,
      ridgeLambda: 0.1,
      basisKind: "polynomial",
      basisNames: ["bias"],
      betaX: [0.5],
      betaY: [0.5],
      featureNames: [],
      featureNorm: { mean: [1], std: [1e-6], eps: 1e-6 },
      trainPointCount: 9,
      trainSampleCount: 72,
      rejectedSampleCount: 3,
      trainRmse: 0.05,
      quality: "marginal",
    };
    saveCalibrationLocally(model, "test", storage);
    expect(loadCalibrationLocally(storage)?.model.quality).toBe("marginal");
    clearCalibrationLocally(storage);
    expect(loadCalibrationLocally(storage)).toBeNull();
  });

  it("invalidates saves with outdated feature schema", () => {
    const storage = memoryStorage();
    const stale: CalibrationModelV1 = {
      schema_version: 1,
      created_at_ms: 1,
      featureSchemaVersion: 1,
      ridgeLambda: 0.1,
      basisKind: "polynomial",
      basisNames: ["bias"],
      betaX: [0.5],
      betaY: [0.5],
      featureNames: [],
      featureNorm: { mean: [1], std: [1e-6], eps: 1e-6 },
      trainPointCount: 9,
      trainSampleCount: 72,
      rejectedSampleCount: 0,
      trainRmse: 0.05,
      quality: "marginal",
    };
    saveCalibrationLocally(stale, "old", storage);
    expect(loadCalibrationLocally(storage)).toBeNull();
  });
});

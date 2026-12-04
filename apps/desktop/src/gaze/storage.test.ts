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
      featureSubset: "iris",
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
    const loaded = loadCalibrationLocally(storage);
    expect(loaded?.model.quality).toBe("marginal");
    expect(loaded?.model.featureSubset).toBe("iris");
    clearCalibrationLocally(storage);
    expect(loadCalibrationLocally(storage)).toBeNull();
  });

  it("invalidates saves with outdated feature schema (incl. pre-03.10 v2)", () => {
    const storage = memoryStorage();
    for (const version of [1, 2]) {
      const stale: CalibrationModelV1 = {
        schema_version: 1,
        created_at_ms: 1,
        featureSchemaVersion: version,
        ridgeLambda: 0.1,
        basisKind: "polynomial",
        featureSubset: "combined",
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
      saveCalibrationLocally(stale, `old-v${version}`, storage);
      expect(loadCalibrationLocally(storage)).toBeNull();
    }
    expect(FEATURE_SCHEMA_VERSION).toBe(3);
  });

  it("defaults missing featureSubset to combined for compatible saves", () => {
    const storage = memoryStorage();
    const model = {
      schema_version: 1,
      created_at_ms: 1,
      featureSchemaVersion: FEATURE_SCHEMA_VERSION,
      ridgeLambda: 0.1,
      basisKind: "polynomial" as const,
      basisNames: ["bias"],
      betaX: [0.5],
      betaY: [0.5],
      featureNames: [],
      featureNorm: { mean: [1], std: [1e-6], eps: 1e-6 },
      trainPointCount: 9,
      trainSampleCount: 72,
      rejectedSampleCount: 0,
      trainRmse: 0.05,
      quality: "marginal" as const,
    };
    storage.setItem(
      "looksy.calibration.v1",
      JSON.stringify({ model, label: "legacy-subset" }),
    );
    expect(loadCalibrationLocally(storage)?.model.featureSubset).toBe(
      "combined",
    );
  });
});

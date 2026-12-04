import {
  FEATURE_SCHEMA_VERSION,
  type CalibrationModelV1,
  type StoredCalibration,
} from "./types";

const STORAGE_KEY = "looksy.calibration.v1";

/**
 * Persist a calibration model locally only after an explicit user save.
 * Never stores video frames or raw landmark streams.
 */
export function saveCalibrationLocally(
  model: CalibrationModelV1,
  label?: string,
  storage: Storage = localStorage,
): void {
  const payload: StoredCalibration = { model, label };
  storage.setItem(STORAGE_KEY, JSON.stringify(payload));
}

/**
 * Load a local calibration if compatible with the current feature schema.
 * Incompatible / missing featureSchemaVersion → null (caller must recalibrate).
 */
export function loadCalibrationLocally(
  storage: Storage = localStorage,
): StoredCalibration | null {
  const raw = storage.getItem(STORAGE_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as StoredCalibration;
    if (parsed?.model?.schema_version !== 1) return null;
    if (!Array.isArray(parsed.model.betaX) || !Array.isArray(parsed.model.betaY)) {
      return null;
    }
    // Older saves may omit basisKind — treat as polynomial.
    if (!parsed.model.basisKind) {
      parsed.model.basisKind = "polynomial";
    }
    // Feature representation / head-pose Euler labelling — invalidate older calibrations.
    if (
      parsed.model.featureSchemaVersion == null ||
      parsed.model.featureSchemaVersion !== FEATURE_SCHEMA_VERSION
    ) {
      storage.removeItem(STORAGE_KEY);
      return null;
    }
    if (
      !parsed.model.featureNorm ||
      !Array.isArray(parsed.model.featureNorm.mean) ||
      !Array.isArray(parsed.model.featureNorm.std)
    ) {
      storage.removeItem(STORAGE_KEY);
      return null;
    }
    // Compatible v2 saves may omit subset — default to combined.
    if (
      parsed.model.featureSubset !== "iris" &&
      parsed.model.featureSubset !== "head" &&
      parsed.model.featureSubset !== "combined"
    ) {
      parsed.model.featureSubset = "combined";
    }
    return parsed;
  } catch {
    return null;
  }
}

export function clearCalibrationLocally(storage: Storage = localStorage): void {
  storage.removeItem(STORAGE_KEY);
}

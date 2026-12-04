import type { CalibrationModelV1, StoredCalibration } from "./types";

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
    return parsed;
  } catch {
    return null;
  }
}

export function clearCalibrationLocally(storage: Storage = localStorage): void {
  storage.removeItem(STORAGE_KEY);
}

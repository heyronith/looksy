import { describe, expect, it } from "vitest";
import {
  buildSavedKeyboardCalibration,
  deleteKeyboardCalibration,
  geometryMatchesSaved,
  loadKeyboardCalibration,
  memoryKeyboardCalibrationStore,
  saveKeyboardCalibration,
  savedCalibrationPassesAggregateGuard,
  savedKeyboardCalibrationJson,
} from "./savedKeyboardCalibration";
import {
  REFRESH_FAIL_MEDIAN_DEG,
  updateAffineTranslationOnly,
} from "./calibrationRefresh";

describe("saved keyboard calibration (05.3i)", () => {
  it("saves, loads, and rejects biometric fields", async () => {
    const slot = { json: null as string | null };
    const store = memoryKeyboardCalibrationStore(slot);
    const payload = buildSavedKeyboardCalibration({
      wetRefitMatrix: [1, 0, 0.01, 0, 1, -0.02],
      plane: { left: 0, top: 0, width: 1710, height: 1073 },
      physical: {
        widthMm: 345,
        heightMm: 215,
        viewingDistanceMm: 550,
        confirmed: true,
      },
      camera: { widthPx: 1280, heightPx: 720 },
      appVersion: "0.1.0",
      keyboardCheckMedianDeg: 1.4,
      refreshMedianDeg: 0.8,
    });
    const json = savedKeyboardCalibrationJson(payload);
    expect(savedCalibrationPassesAggregateGuard(json)).toBe(true);
    await saveKeyboardCalibration(payload, store);
    const loaded = await loadKeyboardCalibration(store);
    expect(loaded?.wetRefitMatrix[2]).toBeCloseTo(0.01);
    expect(loaded?.keyboardCheckMedianDeg).toBe(1.4);

    const poisoned = json.replace('"plane":', '"gazeSample":[1],"plane":');
    expect(savedCalibrationPassesAggregateGuard(poisoned)).toBe(false);

    await deleteKeyboardCalibration(store);
    expect(await loadKeyboardCalibration(store)).toBeNull();
  });

  it("forces full calibration on geometry mismatch", () => {
    const saved = buildSavedKeyboardCalibration({
      wetRefitMatrix: [1, 0, 0, 0, 1, 0],
      plane: { left: 0, top: 0, width: 1710, height: 1073 },
      physical: {
        widthMm: 345,
        heightMm: 215,
        viewingDistanceMm: 550,
        confirmed: true,
      },
      camera: { widthPx: 1280, heightPx: 720 },
      appVersion: "0.1.0",
      keyboardCheckMedianDeg: 1,
    });
    expect(
      geometryMatchesSaved(saved, {
        plane: { left: 0, top: 0, width: 1710, height: 1073 },
        physical: saved.physical as never,
        camera: saved.camera,
      }),
    ).toBe(true);
    expect(
      geometryMatchesSaved(saved, {
        plane: { left: 0, top: 0, width: 1800, height: 1073 },
        physical: {
          widthMm: 345,
          heightMm: 215,
          viewingDistanceMm: 550,
          confirmed: true,
        },
        camera: saved.camera,
      }),
    ).toBe(false);
  });

  it("refresh adjusts only the translation terms", () => {
    const matrix = [1.1, 0.02, 0.0, -0.01, 0.95, 0.0];
    const next = updateAffineTranslationOnly(matrix, [
      { dx: 0.04, dy: -0.02 },
      { dx: 0.06, dy: -0.04 },
      { dx: 0.05, dy: -0.03 },
    ]);
    expect(next[0]).toBe(matrix[0]);
    expect(next[1]).toBe(matrix[1]);
    expect(next[3]).toBe(matrix[3]);
    expect(next[4]).toBe(matrix[4]);
    expect(next[2]).toBeCloseTo(0.05, 5);
    expect(next[5]).toBeCloseTo(-0.03, 5);
  });

  it("flags refresh median above 3° for the recalibrate prompt", () => {
    expect(REFRESH_FAIL_MEDIAN_DEG).toBe(3);
    expect(2.9 > REFRESH_FAIL_MEDIAN_DEG).toBe(false);
    expect(3.1 > REFRESH_FAIL_MEDIAN_DEG).toBe(true);
  });
});

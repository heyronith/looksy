import { describe, expect, it } from "vitest";
import {
  SESSION_QUALITY,
  buildSessionQualityExport,
  computeSessionQualityDrift,
  evaluateSessionQualityWarnings,
  eyeLightingStats,
  faceCentreNorm,
  medianSessionQuality,
  sessionQualityExportIsNumbersOnly,
  type SessionQualitySnapshot,
} from "./sessionQuality";

function snap(
  partial: Partial<SessionQualitySnapshot>,
): SessionQualitySnapshot {
  return {
    faceCentreNormX: null,
    faceCentreNormY: null,
    distanceMm: null,
    yawDeg: null,
    pitchDeg: null,
    eyeBrightness: null,
    eyeContrast: null,
    ...partial,
  };
}

function solidRgba(
  w: number,
  h: number,
  rgb: [number, number, number],
): { data: Uint8ClampedArray; width: number; height: number } {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i += 1) {
    const o = i * 4;
    data[o] = rgb[0];
    data[o + 1] = rgb[1];
    data[o + 2] = rgb[2];
    data[o + 3] = 255;
  }
  return { data, width: w, height: h };
}

describe("session quality (05.6c)", () => {
  it("computes face centre from landmarks", () => {
    expect(
      faceCentreNorm([
        { x: 0.4, y: 0.5 },
        { x: 0.6, y: 0.5 },
      ]),
    ).toEqual({ x: 0.5, y: 0.5 });
    expect(faceCentreNorm([])).toBeNull();
  });

  it("computes brightness and contrast on synthetic eye crops", () => {
    const flat = eyeLightingStats(solidRgba(8, 8, [40, 40, 40]));
    expect(flat).not.toBeNull();
    expect(flat!.brightness).toBeCloseTo(40, 5);
    expect(flat!.contrast).toBeCloseTo(0, 5);

    const mixedData = new Uint8ClampedArray(4 * 4 * 4);
    for (let i = 0; i < 16; i += 1) {
      const o = i * 4;
      const v = i < 8 ? 20 : 180;
      mixedData[o] = v;
      mixedData[o + 1] = v;
      mixedData[o + 2] = v;
      mixedData[o + 3] = 255;
    }
    const stats = eyeLightingStats({
      data: mixedData,
      width: 4,
      height: 4,
    })!;
    expect(stats.brightness).toBeCloseTo(100, 5);
    expect(stats.contrast).toBeGreaterThan(70);
  });

  it("flags distance / face / yaw-pitch drift past thresholds", () => {
    const baseline = snap({
      faceCentreNormX: 0.5,
      faceCentreNormY: 0.5,
      distanceMm: 550,
      yawDeg: 0,
      pitchDeg: 0,
      eyeBrightness: 90,
      eyeContrast: 30,
    });

    const distDrift = computeSessionQualityDrift(
      baseline,
      snap({ ...baseline, distanceMm: 500 }),
    );
    expect(distDrift.distanceChangeFrac!).toBeCloseTo(50 / 550, 5);
    expect(evaluateSessionQualityWarnings(distDrift)?.kind).toBe("moved");
    expect(evaluateSessionQualityWarnings(distDrift)?.message).toMatch(
      /moved since calibrating/i,
    );

    const faceDrift = computeSessionQualityDrift(
      baseline,
      snap({
        ...baseline,
        faceCentreNormX: 0.5 + SESSION_QUALITY.faceCentreMoveFrac + 0.01,
      }),
    );
    expect(evaluateSessionQualityWarnings(faceDrift)?.kind).toBe("moved");

    const yawDrift = computeSessionQualityDrift(
      baseline,
      snap({ ...baseline, yawDeg: SESSION_QUALITY.yawPitchChangeDeg + 1 }),
    );
    expect(evaluateSessionQualityWarnings(yawDrift)?.kind).toBe("moved");
  });

  it("flags low eye brightness / contrast", () => {
    const baseline = snap({
      distanceMm: 550,
      eyeBrightness: 90,
      eyeContrast: 30,
    });
    const dark = computeSessionQualityDrift(
      baseline,
      snap({
        ...baseline,
        eyeBrightness: SESSION_QUALITY.eyeBrightnessMin - 5,
        eyeContrast: 30,
      }),
    );
    expect(evaluateSessionQualityWarnings(dark)?.kind).toBe("low_light");
    expect(evaluateSessionQualityWarnings(dark)?.message).toMatch(
      /Low light on your face/i,
    );

    const flat = computeSessionQualityDrift(
      baseline,
      snap({
        ...baseline,
        eyeBrightness: 90,
        eyeContrast: SESSION_QUALITY.eyeContrastMin - 1,
      }),
    );
    expect(evaluateSessionQualityWarnings(flat)?.kind).toBe("low_light");
  });

  it("prefers moved over low_light when both apply", () => {
    const baseline = snap({
      distanceMm: 550,
      eyeBrightness: 90,
      eyeContrast: 30,
    });
    const both = computeSessionQualityDrift(
      baseline,
      snap({
        distanceMm: 400,
        eyeBrightness: 10,
        eyeContrast: 2,
      }),
    );
    expect(evaluateSessionQualityWarnings(both)?.kind).toBe("moved");
  });

  it("export quality block is numbers-only (no pixel arrays)", () => {
    const baseline = snap({
      faceCentreNormX: 0.48,
      faceCentreNormY: 0.51,
      distanceMm: 550,
      yawDeg: -1.2,
      pitchDeg: 2.1,
      eyeBrightness: 88.4,
      eyeContrast: 24.1,
    });
    const live = snap({
      faceCentreNormX: 0.52,
      faceCentreNormY: 0.5,
      distanceMm: 500,
      yawDeg: 4.5,
      pitchDeg: 2.0,
      eyeBrightness: 40,
      eyeContrast: 10,
    });
    const exported = buildSessionQualityExport(baseline, live);
    expect(exported.warning).toBe("moved");
    expect(exported.thresholds).toEqual({ ...SESSION_QUALITY });
    expect(sessionQualityExportIsNumbersOnly(exported)).toBe(true);

    const withPixels = {
      ...exported,
      live: {
        ...exported.live,
        pixels: Array.from({ length: 128 }, (_, i) => i),
      },
    };
    expect(sessionQualityExportIsNumbersOnly(withPixels)).toBe(false);
  });

  it("medianSessionQuality aggregates calib samples", () => {
    const med = medianSessionQuality([
      snap({ yawDeg: 1, eyeBrightness: 80 }),
      snap({ yawDeg: 3, eyeBrightness: 100 }),
      snap({ yawDeg: 5, eyeBrightness: 90 }),
    ]);
    expect(med?.yawDeg).toBe(3);
    expect(med?.eyeBrightness).toBe(90);
  });
});

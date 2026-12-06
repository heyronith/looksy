import { describe, expect, it } from "vitest";
import {
  distanceFromIrisPx,
  distanceSanityCheck,
  irisDiameterNorm,
  irisDiameterPx,
} from "./glanceLabDistance";
import type { FaceFeaturesV1 } from "../tracking/types";

function featuresWithIrisNorm(leftSpan: number, rightSpan: number): FaceFeaturesV1 {
  return {
    schema_version: 1,
    timestamp_ms: 0,
    face_landmarks: [],
    left_eye: [],
    right_eye: [],
    left_iris: [
      { x: 0.3, y: 0.4 },
      { x: 0.3 + leftSpan, y: 0.4 },
    ],
    right_iris: [
      { x: 0.6, y: 0.4 },
      { x: 0.6 + rightSpan, y: 0.4 },
    ],
    left_eye_openness: 1,
    right_eye_openness: 1,
    head_pose: null,
    face_confidence: null,
  };
}

describe("glance lab distance (05.5 / 05.5a)", () => {
  it("distance formula d = d_cal × iris_px_cal / iris_px", () => {
    expect(
      distanceFromIrisPx({ dCalMm: 550, irisPxCal: 40, irisPx: 40 }),
    ).toBeCloseTo(550, 6);
    expect(
      distanceFromIrisPx({ dCalMm: 550, irisPxCal: 40, irisPx: 20 }),
    ).toBeCloseTo(1100, 6);
    expect(
      distanceFromIrisPx({ dCalMm: 550, irisPxCal: 40, irisPx: 80 }),
    ).toBeCloseTo(275, 6);
    expect(
      distanceFromIrisPx({ dCalMm: 550, irisPxCal: 0, irisPx: 40 }),
    ).toBeNull();
  });

  it("iris diameter from normalized landmarks × camera width", () => {
    expect(
      irisDiameterNorm([
        { x: 0.4, y: 0.5 },
        { x: 0.45, y: 0.5 },
      ]),
    ).toBeCloseTo(0.05, 6);

    const features = featuresWithIrisNorm(0.05, 0.06);
    // mean of 0.05 and 0.06 = 0.055 × 1920
    expect(irisDiameterPx(features, 1920)).toBeCloseTo(0.055 * 1920, 5);
  });

  it("same frame-width convention: 1280 → 1920 yields the same distance", () => {
    const features = featuresWithIrisNorm(0.05, 0.05);
    const cal1280 = irisDiameterPx(features, 1280)!;
    const live1280 = irisDiameterPx(features, 1280)!;
    const d1280 = distanceFromIrisPx({
      dCalMm: 550,
      irisPxCal: cal1280,
      irisPx: live1280,
    });

    const cal1920 = irisDiameterPx(features, 1920)!;
    const live1920 = irisDiameterPx(features, 1920)!;
    const d1920 = distanceFromIrisPx({
      dCalMm: 550,
      irisPxCal: cal1920,
      irisPx: live1920,
    });

    expect(d1280).toBeCloseTo(550, 6);
    expect(d1920).toBeCloseTo(550, 6);
    expect(d1280).toBeCloseTo(d1920!, 6);

    // Mixing pixel spaces (the 05.5 bug) inflates by ~1920/1280.
    const mixed = distanceFromIrisPx({
      dCalMm: 550,
      irisPxCal: cal1280,
      irisPx: live1920,
    })!;
    expect(mixed).toBeCloseTo(550 * (1280 / 1920), 4);
  });

  it("3 s sanity check: ±10% of configured distance", () => {
    expect(
      distanceSanityCheck({ dCalMm: 550, liveMedianMm: 550 }),
    ).toEqual({ ok: true });
    expect(
      distanceSanityCheck({ dCalMm: 550, liveMedianMm: 500 }),
    ).toEqual({ ok: true });
    expect(
      distanceSanityCheck({ dCalMm: 550, liveMedianMm: 494 }),
    ).toEqual({ ok: false, dCalMm: 550, liveMedianMm: 494 });
    expect(
      distanceSanityCheck({ dCalMm: 550, liveMedianMm: 606 }),
    ).toEqual({ ok: false, dCalMm: 550, liveMedianMm: 606 });
    expect(
      distanceSanityCheck({ dCalMm: 550, liveMedianMm: 380 }),
    ).toEqual({ ok: false, dCalMm: 550, liveMedianMm: 380 });
  });
});

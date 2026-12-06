import { describe, expect, it } from "vitest";
import {
  distanceFromIrisPx,
  irisDiameterNorm,
  irisDiameterPx,
} from "./glanceLabDistance";
import type { FaceFeaturesV1 } from "../tracking/types";

describe("glance lab distance (05.5)", () => {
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

    const features: FaceFeaturesV1 = {
      schema_version: 1,
      timestamp_ms: 0,
      face_landmarks: [],
      left_eye: [],
      right_eye: [],
      left_iris: [
        { x: 0.3, y: 0.4 },
        { x: 0.35, y: 0.4 },
      ],
      right_iris: [
        { x: 0.6, y: 0.4 },
        { x: 0.66, y: 0.4 },
      ],
      left_eye_openness: 1,
      right_eye_openness: 1,
      head_pose: null,
      face_confidence: null,
    };
    // mean of 0.05 and 0.06 = 0.055 × 1920
    expect(irisDiameterPx(features, 1920)).toBeCloseTo(0.055 * 1920, 5);
  });
});

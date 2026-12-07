import { describe, expect, it } from "vitest";
import {
  SWIPE_LAB_V2_DISPERSION_KEY_PITCH_SCALE,
  glanceLabKeyPitchDeg,
  medianSampleIntervalMs,
  swipeLabV2DispersionDeg,
} from "./swipeLabV2Fixation";

describe("swipe lab v2 fixation / sample rate (05.6e)", () => {
  it("sets dispersion to 1.25 × key pitch (≈2.7° at ~2.16° pitch)", () => {
    const pitch = 2.16;
    expect(swipeLabV2DispersionDeg(pitch)).toBeCloseTo(
      SWIPE_LAB_V2_DISPERSION_KEY_PITCH_SCALE * pitch,
      5,
    );
    expect(swipeLabV2DispersionDeg(pitch)).toBeCloseTo(2.7, 1);
  });

  it("estimates key pitch from adjacent letter centres", () => {
    const keys = {
      q: { x_deg: -10, y_deg: 0 },
      w: { x_deg: -8, y_deg: 0 },
      e: { x_deg: -6, y_deg: 0 },
      a: { x_deg: -9.5, y_deg: 2 },
      s: { x_deg: -7.5, y_deg: 2 },
      d: { x_deg: -5.5, y_deg: 2 },
    };
    expect(glanceLabKeyPitchDeg(keys)).toBeCloseTo(2, 5);
  });

  it("computes median sample interval", () => {
    expect(medianSampleIntervalMs([])).toBeNull();
    expect(medianSampleIntervalMs([0])).toBeNull();
    expect(medianSampleIntervalMs([0, 33, 66, 99])).toBe(33);
    // intervals 30, 40, 30 → median 30
    expect(medianSampleIntervalMs([0, 30, 70, 100])).toBe(30);
    // intervals 20, 40 → median 30
    expect(medianSampleIntervalMs([0, 20, 60])).toBe(30);
  });
});

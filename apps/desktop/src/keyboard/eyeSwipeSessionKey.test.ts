import { describe, expect, it } from "vitest";
import { eyeSwipeSessionKey } from "./eyeSwipeSessionKey";

describe("eyeSwipeSessionKey (05.3h)", () => {
  it("is stable across equal-valued object identities", () => {
    const a = eyeSwipeSessionKey({
      mode: "free",
      planeLeft: 0,
      planeTop: 0,
      planeWidth: 1710,
      planeHeight: 1073,
      physicalWidthMm: 345,
      physicalHeightMm: 215,
      viewingDistanceMm: 550,
      appGitSha: "abc",
      wetRefitApplied: true,
      wetRefitValidationMedianDeg: 1.2,
    });
    const b = eyeSwipeSessionKey({
      mode: "free",
      planeLeft: 0,
      planeTop: 0,
      planeWidth: 1710,
      planeHeight: 1073,
      physicalWidthMm: 345,
      physicalHeightMm: 215,
      viewingDistanceMm: 550,
      appGitSha: "abc",
      wetRefitApplied: true,
      wetRefitValidationMedianDeg: 1.2,
    });
    expect(a).toBe(b);
  });

  it("changes when plane size changes", () => {
    const a = eyeSwipeSessionKey({
      mode: "free",
      planeLeft: 0,
      planeTop: 0,
      planeWidth: 1710,
      planeHeight: 1073,
      physicalWidthMm: 345,
      physicalHeightMm: 215,
      viewingDistanceMm: 550,
      appGitSha: "abc",
      wetRefitApplied: false,
      wetRefitValidationMedianDeg: null,
    });
    const b = eyeSwipeSessionKey({
      mode: "free",
      planeLeft: 0,
      planeTop: 0,
      planeWidth: 1710,
      planeHeight: 1074,
      physicalWidthMm: 345,
      physicalHeightMm: 215,
      viewingDistanceMm: 550,
      appGitSha: "abc",
      wetRefitApplied: false,
      wetRefitValidationMedianDeg: null,
    });
    expect(a).not.toBe(b);
  });
});

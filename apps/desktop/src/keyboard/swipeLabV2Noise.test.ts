import { describe, expect, it } from "vitest";
import {
  SWIPE_LAB_V2_GATE_MEDIAN_DEG,
  SWIPE_LAB_V2_SIGMA_FLOOR_DEG,
  computeGlanceCheckStats,
  keyLikelihoods,
  keyPosteriors,
  measuredAlignParams,
} from "./swipeLabV2Noise";

describe("swipe lab v2 noise / gate (05.6)", () => {
  it("gate fails when median error > 2.6°", () => {
    const pass = computeGlanceCheckStats(
      Array.from({ length: 12 }, () => ({ dxDeg: 1.0, dyDeg: 1.0 })),
    );
    expect(pass.medianErrDeg).toBeCloseTo(Math.SQRT2, 5);
    expect(pass.gatePass).toBe(true);

    const fail = computeGlanceCheckStats(
      Array.from({ length: 12 }, () => ({ dxDeg: 2.0, dyDeg: 2.0 })),
    );
    expect(fail.medianErrDeg!).toBeGreaterThan(SWIPE_LAB_V2_GATE_MEDIAN_DEG);
    expect(fail.gatePass).toBe(false);
  });

  it("floors σ at 1.0° and sets align σ to the mean", () => {
    const tight = computeGlanceCheckStats([
      { dxDeg: 0.01, dyDeg: -0.01 },
      { dxDeg: -0.01, dyDeg: 0.01 },
      { dxDeg: 0.0, dyDeg: 0.0 },
    ]);
    expect(tight.sigmaXDeg).toBe(SWIPE_LAB_V2_SIGMA_FLOOR_DEG);
    expect(tight.sigmaYDeg).toBe(SWIPE_LAB_V2_SIGMA_FLOOR_DEG);
    expect(tight.alignSigmaDeg).toBe(SWIPE_LAB_V2_SIGMA_FLOOR_DEG);

    const wide = computeGlanceCheckStats(
      [-3, -2, -1, 0, 1, 2, 3].flatMap((d) => [
        { dxDeg: d, dyDeg: d * 0.5 },
      ]),
    );
    expect(wide.sigmaXDeg).toBeGreaterThan(1);
    expect(wide.sigmaYDeg).toBeGreaterThan(1);
    expect(wide.alignSigmaDeg).toBeCloseTo(
      (wide.sigmaXDeg + wide.sigmaYDeg) / 2,
      6,
    );
    expect(measuredAlignParams(wide.alignSigmaDeg).sigma_deg).toBe(
      wide.alignSigmaDeg,
    );
  });

  it("subtracts bias before soft key likelihood", () => {
    const keys = {
      a: { x_deg: 0, y_deg: 0 },
      b: { x_deg: 5, y_deg: 0 },
    };
    // Gaze sits 2° right of a; with bias +2 the corrected point is on a.
    const likes = keyLikelihoods({
      xDeg: 2,
      yDeg: 0,
      keys,
      sigmaXDeg: 1.5,
      sigmaYDeg: 1.5,
      biasDxDeg: 2,
      biasDyDeg: 0,
    });
    const posts = keyPosteriors(likes);
    expect(posts[0]!.id).toBe("a");
    expect(posts[0]!.p).toBeGreaterThan(posts[1]!.p);
  });
});

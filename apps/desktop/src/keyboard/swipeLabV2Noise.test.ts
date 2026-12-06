import { describe, expect, it } from "vitest";
import {
  SWIPE_LAB_V2_GATE_MEDIAN_DEG,
  SWIPE_LAB_V2_SIGMA_FLOOR_DEG,
  computeGlanceCheckStats,
  keyLikelihoods,
  keyPosteriors,
  measuredAlignParams,
} from "./swipeLabV2Noise";
import { computeDxDyNoiseStats, computeGlanceBlockStats } from "./glanceLabStats";
import type { GlanceRecord } from "./glanceLabStats";

describe("swipe lab v2 noise / gate (05.6 / 05.6b)", () => {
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

  it("floors align σ at 1.0° while reporting typing-cell σ", () => {
    const tight = computeGlanceCheckStats([
      { dxDeg: 0.01, dyDeg: -0.01 },
      { dxDeg: -0.01, dyDeg: 0.01 },
      { dxDeg: 0.0, dyDeg: 0.0 },
    ]);
    // Typing-cell σ may be below the floor; decoder align σ is floored.
    expect(tight.alignSigmaDeg).toBe(SWIPE_LAB_V2_SIGMA_FLOOR_DEG);
    expect(measuredAlignParams(tight.alignSigmaDeg).sigma_deg).toBe(
      SWIPE_LAB_V2_SIGMA_FLOOR_DEG,
    );

    const wide = computeGlanceCheckStats(
      [-3, -2, -1, 0, 1, 2, 3].flatMap((d) => [
        { dxDeg: d, dyDeg: d * 0.5 },
      ]),
    );
    expect(wide.sigmaXDeg).toBeGreaterThan(1);
    expect(wide.sigmaYDeg).toBeGreaterThan(0.5);
    expect(wide.alignSigmaDeg).toBeGreaterThanOrEqual(
      SWIPE_LAB_V2_SIGMA_FLOOR_DEG,
    );
  });

  it("subtracts bias before soft key likelihood", () => {
    const keys = {
      a: { x_deg: 0, y_deg: 0 },
      b: { x_deg: 5, y_deg: 0 },
    };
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

  it("same synthetic glances match the glance-lab typing cell numbers", () => {
    const samples = [
      { dxDeg: 0.4, dyDeg: -0.2 },
      { dxDeg: 0.6, dyDeg: -0.1 },
      { dxDeg: 0.5, dyDeg: 0.0 },
      { dxDeg: 0.3, dyDeg: -0.3 },
      { dxDeg: 0.55, dyDeg: -0.15 },
      { dxDeg: 0.45, dyDeg: -0.25 },
    ];
    const gate = computeGlanceCheckStats(
      samples.map((s) => ({ ...s, windowSampleCount: 10 })),
    );
    const shared = computeDxDyNoiseStats(samples);
    const records: GlanceRecord[] = samples.map((s, i) => ({
      targetKey: "a",
      dxDeg: s.dxDeg,
      dyDeg: s.dyDeg,
      nearestKey: i % 2 === 0 ? "a" : "s",
      distanceMm: 550,
      block: "typing",
      widthMode: "pct60",
    }));
    const typingCell = computeGlanceBlockStats(records);

    expect(gate.biasDxDeg).toBeCloseTo(shared.biasDxDeg!, 10);
    expect(gate.biasDyDeg).toBeCloseTo(shared.biasDyDeg!, 10);
    expect(gate.sigmaXDeg).toBeCloseTo(shared.sigmaXDeg!, 10);
    expect(gate.sigmaYDeg).toBeCloseTo(shared.sigmaYDeg!, 10);
    expect(gate.biasDxDeg).toBeCloseTo(typingCell.biasDxDeg!, 10);
    expect(gate.biasDyDeg).toBeCloseTo(typingCell.biasDyDeg!, 10);
    expect(gate.sigmaXDeg).toBeCloseTo(typingCell.sigmaXDeg!, 10);
    expect(gate.sigmaYDeg).toBeCloseTo(typingCell.sigmaYDeg!, 10);
    expect(gate.medianErrDeg).toBeCloseTo(shared.medianErrDeg!, 10);
    expect(gate.samplesPerLetter).toEqual([10, 10, 10, 10, 10, 10]);
  });
});

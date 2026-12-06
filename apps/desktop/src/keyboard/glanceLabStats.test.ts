import { describe, expect, it } from "vitest";
import { MAD_TO_SIGMA, computeGlanceBlockStats } from "./glanceLabStats";
import type { GlanceRecord } from "./glanceLabStats";

describe("glance lab robust σ (05.5)", () => {
  it("σ = 1.4826 × MAD after bias removal on synthetic data", () => {
    // Odd count so median/MAD are exact: values = bias±1 with one outlier.
    const dx = [1, 2, 3, 1, 2, 3, 2, 2, 10]; // median 2; |dev| med = 1
    const records: GlanceRecord[] = dx.map((v, i) => ({
      targetKey: "a",
      dxDeg: v,
      dyDeg: 0,
      nearestKey: i === 8 ? "s" : "a",
      distanceMm: 550,
      block: "typing" as const,
      widthMode: "full" as const,
    }));
    const stats = computeGlanceBlockStats(records);
    expect(stats.biasDxDeg).toBe(2);
    expect(stats.sigmaXDeg).toBeCloseTo(MAD_TO_SIGMA * 1, 6);
    expect(stats.sigmaYDeg).toBe(0);
  });
});

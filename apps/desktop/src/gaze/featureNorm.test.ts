import { describe, expect, it } from "vitest";
import { applyFeatureNorm, fitFeatureNorm } from "./featureNorm";

describe("featureNorm", () => {
  it("standardizes using training stats and floors near-zero variance", () => {
    const rows = [
      [1, 0, 10],
      [1, 0, 20],
      [1, 0, 30],
    ];
    const stats = fitFeatureNorm(rows, 1e-6);
    expect(stats.std[0]).toBe(1); // bias untouched
    expect(stats.std[1]).toBe(1e-6); // zero variance
    expect(stats.std[2]).toBeGreaterThan(1e-6);

    const z = applyFeatureNorm([1, 0, 20], stats);
    expect(z[0]).toBe(1);
    expect(Math.abs(z[2]!)).toBeLessThan(1e-9);
    expect(Number.isFinite(z[1]!)).toBe(true);
  });
});

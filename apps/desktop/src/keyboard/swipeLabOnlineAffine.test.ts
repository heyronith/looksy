import { describe, expect, it } from "vitest";
import {
  IDENTITY_AFFINE_2X3,
  applyOnlineAffine,
  fitHuberRidgeAffineTowardIdentity,
  identityOnlineAffine,
  maybeRefitOnlineAffine,
} from "./swipeLabOnlineAffine";

describe("swipe lab online affine (05.4)", () => {
  it("recovers a small translation with Huber+ridge toward identity", () => {
    const pairs = Array.from({ length: 12 }, (_, i) => {
      const x = -5 + i * 0.8;
      const y = -2 + (i % 4) * 0.7;
      return {
        src: { x, y },
        dst: { x: x + 0.5, y: y - 0.3 },
      };
    });
    const m = fitHuberRidgeAffineTowardIdentity(pairs, {
      huberDeltaDeg: 2,
      ridge: 0.1,
    });
    const p = applyOnlineAffine(m, { x: 0, y: 0 });
    expect(p.x).toBeCloseTo(0.5, 1);
    expect(p.y).toBeCloseTo(-0.3, 1);
    // Linear part pulled toward identity
    expect(m[0]!).toBeCloseTo(1, 0);
    expect(m[4]!).toBeCloseTo(1, 0);
  });

  it("does not refit before the minimum pair count", () => {
    let state = identityOnlineAffine();
    state = maybeRefitOnlineAffine(
      state,
      [{ src: { x: 0, y: 0 }, dst: { x: 1, y: 1 } }],
      8,
    );
    expect(state.matrix).toEqual([...IDENTITY_AFFINE_2X3]);
    expect(state.pairs).toHaveLength(1);
  });
});

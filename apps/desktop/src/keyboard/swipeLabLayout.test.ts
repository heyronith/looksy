import { describe, expect, it } from "vitest";
import {
  SWIPE_LAB_LAYOUT,
  computeSwipeLabGeometryPx,
} from "./swipeLabLayout";

describe("swipe lab 60% layout (05.4)", () => {
  it("keyboard is 60% width, centred, bottom 5% above screen bottom", () => {
    const W = 1710;
    const H = 1073;
    const geo = computeSwipeLabGeometryPx(W, H);
    expect(geo.keyboard.width).toBeCloseTo(W * 0.6, 5);
    expect(geo.keyboard.x).toBeCloseTo((W - geo.keyboard.width) / 2, 5);
    const bottomGap = H - (geo.keyboard.y + geo.keyboard.height);
    expect(bottomGap).toBeCloseTo(H * SWIPE_LAB_LAYOUT.bottomMarginFraction, 5);
  });

  it("key width = 0.6×W÷10 and key height = 0.92×keyWidth", () => {
    const W = 1600;
    const H = 900;
    const geo = computeSwipeLabGeometryPx(W, H);
    const keyPitch = (W * 0.6) / 10;
    const gap = keyPitch * SWIPE_LAB_LAYOUT.keyGapFraction;
    const keyWidth = keyPitch - gap;
    expect(geo.keyWidth).toBeCloseTo(keyPitch, 5);
    expect(geo.keyHeight).toBeCloseTo(
      keyWidth * SWIPE_LAB_LAYOUT.keyHeightOverWidth,
      5,
    );
    for (const k of geo.letters) {
      expect(k.height).toBeCloseTo(geo.keyHeight, 5);
    }
  });

  it("keeps row stagger and prompt above keyboard", () => {
    const geo = computeSwipeLabGeometryPx(1280, 800);
    expect(geo.letters).toHaveLength(26);
    const q = geo.letters.find((k) => k.id === "q")!;
    const a = geo.letters.find((k) => k.id === "a")!;
    const z = geo.letters.find((k) => k.id === "z")!;
    expect(a.x).toBeGreaterThan(q.x);
    expect(z.x).toBeGreaterThan(a.x);
    expect(geo.prompt.height).toBe(geo.keyboard.y);
    expect(geo.prompt.y).toBe(0);
  });
});

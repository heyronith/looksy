import { describe, expect, it } from "vitest";
import {
  GLANCE_LAB_LAYOUT,
  computeGlanceLabGeometryPx,
  glanceLabRowOffsetU,
} from "./glanceLabLayout";

describe("glance lab geometry (05.5)", () => {
  it("row offsets are 0 / 0.25 / 0.75u", () => {
    expect(glanceLabRowOffsetU(0)).toBe(0);
    expect(glanceLabRowOffsetU(1)).toBe(0.25);
    expect(glanceLabRowOffsetU(2)).toBe(0.75);
    expect(GLANCE_LAB_LAYOUT.rowOffsetU).toEqual([0, 0.25, 0.75]);
  });

  it("full width spans 95% and 60% spans 60%, bottom 5% above", () => {
    const W = 1600;
    const H = 1000;
    const full = computeGlanceLabGeometryPx(W, H, "full");
    const pct = computeGlanceLabGeometryPx(W, H, "pct60");
    expect(full.keyboard.width).toBeCloseTo(W * 0.95, 5);
    expect(pct.keyboard.width).toBeCloseTo(W * 0.6, 5);
    expect(full.keyboard.x).toBeCloseTo((W - full.keyboard.width) / 2, 5);
    const bottomGap = H - (full.keyboard.y + full.keyboard.height);
    expect(bottomGap).toBeCloseTo(H * 0.05, 5);
  });

  it("applies row stagger in key units", () => {
    const geo = computeGlanceLabGeometryPx(1280, 800, "full");
    const q = geo.letters.find((k) => k.id === "q")!;
    const a = geo.letters.find((k) => k.id === "a")!;
    const z = geo.letters.find((k) => k.id === "z")!;
    expect(a.x - q.x).toBeCloseTo(0.25 * geo.uPx, 5);
    expect(z.x - q.x).toBeCloseTo(0.75 * geo.uPx, 5);
  });
});

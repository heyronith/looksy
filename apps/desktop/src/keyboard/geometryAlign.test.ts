import { describe, expect, it } from "vitest";
import { alignKeyboardGeometry, GEOMETRY_MISMATCH_PX } from "./geometryAlign";

describe("alignKeyboardGeometry (05.3g)", () => {
  it("reports no mismatch when viewport matches the plane", () => {
    const report = alignKeyboardGeometry({
      plane: { left: 0, top: 0, width: 1280, height: 800 },
      viewportWidth: 1280,
      viewportHeight: 800,
      devicePixelRatio: 2,
    });
    expect(report.mismatch).toBe(false);
    expect(report.localPlane).toEqual({
      left: 0,
      top: 0,
      width: 1280,
      height: 800,
    });
    expect(report.devicePixelRatio).toBe(2);
  });

  it("flags a geometry mismatch and still forces localPlane to plane size", () => {
    const report = alignKeyboardGeometry({
      plane: { left: 10, top: 20, width: 1200, height: 700 },
      viewportWidth: 1280,
      viewportHeight: 800,
      viewportOriginX: 0,
      viewportOriginY: 0,
      devicePixelRatio: 1,
    });
    expect(report.mismatch).toBe(true);
    expect(Math.abs(report.delta.width)).toBeGreaterThan(GEOMETRY_MISMATCH_PX);
    expect(report.localPlane).toEqual({
      left: 0,
      top: 0,
      width: 1200,
      height: 700,
    });
  });

  it("treats a 2 px delta as within tolerance", () => {
    const report = alignKeyboardGeometry({
      plane: { left: 0, top: 0, width: 1280, height: 800 },
      viewportWidth: 1280 + GEOMETRY_MISMATCH_PX,
      viewportHeight: 800,
    });
    expect(report.mismatch).toBe(false);
  });
});

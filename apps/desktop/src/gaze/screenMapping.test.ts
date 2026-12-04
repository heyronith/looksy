import { describe, expect, it } from "vitest";
import {
  assessDisplayPolicy,
  calibrationToKeyboard,
  screenCssToKeyboard,
} from "./screenMapping";

describe("screenMapping", () => {
  it("maps calibration → keyboard without clamping overshoot", () => {
    const cal = { left: 0, top: 0, width: 1000, height: 500 };
    const kb = { left: 100, top: 400, width: 800, height: 200 };
    const onKey = calibrationToKeyboard({ x: 0.5, y: 0.5 }, cal, kb);
    // screen css = (500, 250); keyboard y = (250-400)/200 = -0.75 (above keyboard)
    expect(onKey.x).toBeCloseTo((500 - 100) / 800);
    expect(onKey.y).toBeCloseTo((250 - 400) / 200);
    expect(onKey.y).toBeLessThan(0);

    const overshoot = screenCssToKeyboard({ x: 950, y: 650 }, kb);
    expect(overshoot.x).toBeGreaterThan(1);
    expect(overshoot.y).toBeGreaterThan(1);
  });

  it("rejects extended / multi-origin displays", () => {
    expect(assessDisplayPolicy({ width: 1920, height: 1080, isExtended: true }).supported).toBe(
      false,
    );
    expect(
      assessDisplayPolicy({ width: 1920, height: 1080, availLeft: -1920, availTop: 0 })
        .supported,
    ).toBe(false);
    expect(assessDisplayPolicy({ width: 1920, height: 1080 }).supported).toBe(true);
  });
});

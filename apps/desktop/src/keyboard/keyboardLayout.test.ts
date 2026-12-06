import { describe, expect, it } from "vitest";
import {
  KEYBOARD_LAYOUT,
  actionPadInStrip,
  computeKeyboardGeometryPx,
  hitTestKey,
  rectsOverlap,
} from "./keyboardLayout";
import {
  letterKeyCentresFromGeometry,
  planeNormToDegrees,
  pxToDegrees,
  pxToPlaneNorm,
  resolveAngularCtx,
} from "./pxToDegrees";
import type { PhysicalDisplayConfig } from "../gaze/physicalDisplayGeometry";

describe("keyboardLayout", () => {
  it("letter keys span full width with width/10 and kb ≤ 60% height", () => {
    const geo = computeKeyboardGeometryPx(1000, 800);
    expect(geo.keyWidth).toBe(100);
    expect(geo.keyboardHeight).toBeLessThanOrEqual(
      800 * KEYBOARD_LAYOUT.maxKeyboardHeightFraction + 1,
    );
    expect(geo.letters).toHaveLength(26);
    const topRow = geo.letters.filter((k) =>
      "qwertyuiop".includes(k.id),
    );
    expect(topRow).toHaveLength(10);
    const xs = topRow.map((k) => k.x).sort((a, b) => a - b);
    expect(xs[0]).toBeGreaterThanOrEqual(0);
    expect(xs[9]! + geo.keyWidth).toBeLessThanOrEqual(1000 + 2);
  });

  it("hit-tests key centres", () => {
    const geo = computeKeyboardGeometryPx(1200, 900);
    const a = geo.letters.find((k) => k.id === "a")!;
    expect(hitTestKey(geo, a.cx, a.cy)?.id).toBe("a");
    expect(hitTestKey(geo, 0, 0)).toBeNull();
  });

  it("action strip does not overlap keys and pad sits in the strip", () => {
    const geo = computeKeyboardGeometryPx(1000, 800);
    expect(geo.actionStrip.height).toBeCloseTo(
      geo.keyHeight * KEYBOARD_LAYOUT.actionStripHeightFractionOfKey,
      5,
    );
    for (const k of geo.keys) {
      expect(rectsOverlap(geo.actionStrip, k)).toBe(false);
    }
    const q = geo.letters.find((k) => k.id === "q")!;
    const pad = actionPadInStrip(q, geo);
    expect(pad.y).toBe(geo.actionStrip.y);
    expect(pad.height).toBe(geo.actionStrip.height);
    expect(Math.abs(pad.cx - q.cx)).toBeLessThan(0.5);
  });
});

describe("pxToDegrees", () => {
  it("converts px centres to finite degrees with confirmed display", () => {
    const geo = computeKeyboardGeometryPx(1440, 900);
    const plane = { left: 0, top: 0, width: 1440, height: 900 };
    const physical: PhysicalDisplayConfig = {
      widthMm: 345,
      heightMm: 215,
      viewingDistanceMm: 550,
      confirmed: true,
    };
    const keys = letterKeyCentresFromGeometry({
      letters: geo.letters,
      plane,
      physical,
      ctx: {
        quality: "unsupported",
        mmPerPxX: null,
        mmPerPxY: null,
        eyeMm: null,
        note: "test",
      },
    });
    expect(Object.keys(keys)).toHaveLength(26);
    expect(keys.a!.x_deg).not.toBe(keys.p!.x_deg);
    expect(Number.isFinite(keys.a!.x_deg)).toBe(true);
    expect(Number.isFinite(keys.a!.y_deg)).toBe(true);
    const norm = pxToPlaneNorm(geo.letters[0]!.cx, geo.letters[0]!.cy, plane);
    expect(norm.x).toBeGreaterThan(0);
    expect(norm.x).toBeLessThan(1);
  });

  it("gaze-sample and key-centre conversion agree for the same pixel", () => {
    const geo = computeKeyboardGeometryPx(1440, 900);
    const plane = { left: 0, top: 0, width: 1440, height: 900 };
    const physical: PhysicalDisplayConfig = {
      widthMm: 345,
      heightMm: 215,
      viewingDistanceMm: 550,
      confirmed: true,
    };
    const rawCtx = {
      quality: "unsupported" as const,
      mmPerPxX: null,
      mmPerPxY: null,
      eyeMm: null,
      note: "test",
    };
    const ctx = resolveAngularCtx(physical, plane, rawCtx);
    const keys = letterKeyCentresFromGeometry({
      letters: geo.letters,
      plane,
      physical,
      ctx: rawCtx,
    });
    for (const letter of ["a", "m", "p"] as const) {
      const key = keys[letter]!;
      const fromPx = pxToDegrees(key.cx_px, key.cy_px, plane, ctx);
      const fromNorm = planeNormToDegrees(
        { x: key.norm_x, y: key.norm_y },
        plane,
        ctx,
      );
      expect(fromPx.x_deg).toBeCloseTo(key.x_deg, 10);
      expect(fromPx.y_deg).toBeCloseTo(key.y_deg, 10);
      expect(fromNorm.x_deg).toBeCloseTo(key.x_deg, 10);
      expect(fromNorm.y_deg).toBeCloseTo(key.y_deg, 10);
    }
  });
});

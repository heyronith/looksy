import { describe, expect, it } from "vitest";
import { calibrateFromCardWidthPx, CARD_WIDTH_MM } from "./cardMeasure";
import {
  COLLECTOR_KEY_PITCH_MM,
  COLLECTOR_KEYBOARD_WIDTH_MM,
  collectorKeysDeg,
  computeCollectorKeyboardGeometry,
} from "./collectorKeyboard";
import type { PhysicalDisplayConfig } from "../gaze/physicalDisplayGeometry";
import { GLANCE_LAB_LAYOUT } from "../keyboard/glanceLabLayout";

describe("collector geometry (06.0)", () => {
  it("card calibration yields px/mm and mm/px", () => {
    const cal = calibrateFromCardWidthPx(428);
    expect(cal.pxPerMm).toBeCloseTo(428 / CARD_WIDTH_MM, 8);
    expect(cal.mmPerPx * cal.pxPerMm).toBeCloseTo(1, 10);
  });

  it("physical170 keyboard is 170 mm wide with glance-lab row offsets", () => {
    const mmPerPx = 85.6 / 400;
    const geo = computeCollectorKeyboardGeometry({
      viewportWidthPx: 1440,
      viewportHeightPx: 900,
      mmPerPx,
    });
    expect(geo.mode).toBe("physical170");
    expect(geo.letterAreaWidthMm).toBe(COLLECTOR_KEYBOARD_WIDTH_MM);
    expect(geo.uMm).toBe(COLLECTOR_KEY_PITCH_MM);
    expect(geo.keyboard.widthMm).toBeCloseTo(170, 5);
    expect(geo.uPx).toBeCloseTo(geo.letterAreaWidthPx / 10, 8);

    const q = geo.keys.find((k) => k.id === "q")!;
    const a = geo.keys.find((k) => k.id === "a")!;
    const z = geo.keys.find((k) => k.id === "z")!;
    expect(a.xPx - q.xPx).toBeCloseTo(
      GLANCE_LAB_LAYOUT.rowOffsetU[1]! * geo.uPx,
      5,
    );
    expect(z.xPx - q.xPx).toBeCloseTo(
      GLANCE_LAB_LAYOUT.rowOffsetU[2]! * geo.uPx,
      5,
    );

    const physical: PhysicalDisplayConfig = {
      widthMm: 1440 * mmPerPx,
      heightMm: 900 * mmPerPx,
      viewingDistanceMm: 550,
      confirmed: true,
    };
    const keysDeg = collectorKeysDeg({
      geo,
      plane: { left: 0, top: 0, width: 1440, height: 900 },
      ctx: {
        quality: "unsupported",
        mmPerPxX: null,
        mmPerPxY: null,
        eyeMm: null,
        note: "test",
      },
      physical,
    });
    const pitch =
      Math.hypot(
        keysDeg.w!.x_deg - keysDeg.q!.x_deg,
        keysDeg.w!.y_deg - keysDeg.q!.y_deg,
      );
    expect(pitch).toBeGreaterThan(0.5);
    expect(pitch).toBeLessThan(5);
  });
});

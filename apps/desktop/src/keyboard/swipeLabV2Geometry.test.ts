/**
 * Swipe-lab v2 keyboard width modes (Task 05.6g).
 */

import { describe, expect, it } from "vitest";
import type {
  AngularGeometryContext,
  PhysicalDisplayConfig,
} from "../gaze/physicalDisplayGeometry";
import {
  GLANCE_LAB_LAYOUT,
  computeGlanceLabGeometryPx,
  glanceLabGeometryForSwipeRegions,
  glanceLabKeyCentresDeg,
} from "./glanceLabLayout";
import {
  SWIPE_LAB_V2_DISPERSION_KEY_PITCH_SCALE,
  glanceLabKeyPitchDeg,
  swipeLabV2DispersionDeg,
} from "./swipeLabV2Fixation";
import { SwipeLabV2Session } from "./swipeLabV2Session";
import {
  buildSwipeLabV2Export,
  swipeLabV2ExportIsAllowed,
} from "./swipeLabV2Export";

const PLANE = { left: 0, top: 0, width: 1440, height: 900 };
const PHYSICAL: PhysicalDisplayConfig = {
  widthMm: 345,
  heightMm: 215,
  viewingDistanceMm: 550,
  confirmed: true,
};
const CTX: AngularGeometryContext = {
  quality: "unsupported",
  mmPerPxX: null,
  mmPerPxY: null,
  eyeMm: null,
  note: "test",
};

function keysForMode(mode: "pct60" | "full") {
  const geo = computeGlanceLabGeometryPx(
    PLANE.width,
    PLANE.height,
    mode,
  );
  return {
    geo,
    regionGeo: glanceLabGeometryForSwipeRegions(geo),
    keysDeg: glanceLabKeyCentresDeg({
      geo,
      plane: PLANE,
      ctx: CTX,
      physical: PHYSICAL,
    }),
  };
}

describe("swipe lab v2 keyboard width (05.6g)", () => {
  it("pct60 and full use glance-lab width fractions and different key pitch", () => {
    const pct = keysForMode("pct60");
    const full = keysForMode("full");

    expect(pct.geo.keyboard.width).toBeCloseTo(
      PLANE.width * GLANCE_LAB_LAYOUT.widthFraction.pct60,
      5,
    );
    expect(full.geo.keyboard.width).toBeCloseTo(
      PLANE.width * GLANCE_LAB_LAYOUT.widthFraction.full,
      5,
    );
    expect(pct.geo.widthMode).toBe("pct60");
    expect(full.geo.widthMode).toBe("full");

    // Key pitch in px scales exactly with letter-area width.
    expect(full.geo.uPx / pct.geo.uPx).toBeCloseTo(
      GLANCE_LAB_LAYOUT.widthFraction.full /
        GLANCE_LAB_LAYOUT.widthFraction.pct60,
      8,
    );
    const pitch60 = glanceLabKeyPitchDeg(pct.keysDeg);
    const pitchFull = glanceLabKeyPitchDeg(full.keysDeg);
    expect(pitch60).toBeGreaterThan(0);
    // Angular pitch grows with width (atan is nearly linear at these angles).
    expect(pitchFull).toBeGreaterThan(pitch60);
    expect(pitchFull / pitch60).toBeGreaterThan(1.4);
    expect(pitchFull / pitch60).toBeLessThan(1.7);

    expect(swipeLabV2DispersionDeg(pitch60)).toBeCloseTo(
      SWIPE_LAB_V2_DISPERSION_KEY_PITCH_SCALE * pitch60,
      8,
    );
    expect(swipeLabV2DispersionDeg(pitchFull)).toBeCloseTo(
      SWIPE_LAB_V2_DISPERSION_KEY_PITCH_SCALE * pitchFull,
      8,
    );

    // Region / word-boundary geometry follows the chosen keyboard band.
    expect(pct.regionGeo.keyboard.width).toBe(pct.geo.keyboard.width);
    expect(full.regionGeo.keyboard.width).toBe(full.geo.keyboard.width);
  });

  it("session default is pct60; full mode exports mode + pitch and passes allow-list", () => {
    const defaults = new SwipeLabV2Session({
      plane: PLANE,
      ctx: CTX,
      physical: PHYSICAL,
      cameraWidthPx: 1280,
      cameraHeightPx: 720,
      skipFullscreenGate: true,
      skipGlanceCheck: true,
    });
    const defaultBundle = defaults.buildBundle();
    expect(defaultBundle.keyboardWidthMode).toBe("pct60");
    expect(defaultBundle.keyPitchDeg).toBeGreaterThan(0);
    expect(defaults.getUiState().geometry.widthMode).toBe("pct60");
    defaults.dispose();

    const full = new SwipeLabV2Session({
      plane: PLANE,
      ctx: CTX,
      physical: PHYSICAL,
      cameraWidthPx: 1280,
      cameraHeightPx: 720,
      keyboardWidthMode: "full",
      skipFullscreenGate: true,
      skipGlanceCheck: true,
    });
    const bundle = full.buildBundle();
    expect(bundle.keyboardWidthMode).toBe("full");
    expect(full.getUiState().geometry.widthMode).toBe("full");
    expect(bundle.keyPitchDeg).toBeCloseTo(
      glanceLabKeyPitchDeg(keysForMode("full").keysDeg),
      5,
    );
    const payload = buildSwipeLabV2Export({
      bundle,
      includeTraces: false,
    });
    expect(swipeLabV2ExportIsAllowed(payload)).toEqual({ ok: true });
    expect(payload.experiment.keyboardWidthMode).toBe("full");
    expect(payload.experiment.keyPitchDeg).toBe(bundle.keyPitchDeg);
    full.dispose();
  });
});

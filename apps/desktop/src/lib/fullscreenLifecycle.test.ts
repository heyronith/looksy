import { describe, expect, it } from "vitest";
import { evaluateFullscreenFreezeReady } from "./fullscreenLifecycle";

const fullscreenWindow = {
  outerX: 0,
  outerY: 0,
  outerWidth: 2880,
  outerHeight: 1800,
  innerWidth: 2880,
  innerHeight: 1800,
  scaleFactor: 2,
  fullscreen: true,
  decorations: false,
};

describe("fullscreenLifecycle", () => {
  it("does not freeze decorated or unsettled geometry", () => {
    expect(
      evaluateFullscreenFreezeReady({
        confirmedWindow: { ...fullscreenWindow, decorations: true },
        previousWindow: fullscreenWindow,
        plane: { left: 0, top: 0, width: 1440, height: 900 },
        devicePixelRatio: 2,
      }).ok,
    ).toBe(false);
    expect(
      evaluateFullscreenFreezeReady({
        confirmedWindow: fullscreenWindow,
        previousWindow: { ...fullscreenWindow, outerX: 20 },
        plane: { left: 0, top: 0, width: 1440, height: 900 },
        devicePixelRatio: 2,
      }).ok,
    ).toBe(false);
  });

  it("freezes only when plane fills logical fullscreen viewport", () => {
    const ready = evaluateFullscreenFreezeReady({
      confirmedWindow: fullscreenWindow,
      previousWindow: fullscreenWindow,
      plane: { left: 0, top: 0, width: 1440, height: 900 },
      devicePixelRatio: 2,
    });
    expect(ready.ok).toBe(true);
    if (ready.ok) {
      expect(ready.frozenPlane.width).toBe(1440);
      expect(ready.frozenWindow.fullscreen).toBe(true);
    }
  });
});

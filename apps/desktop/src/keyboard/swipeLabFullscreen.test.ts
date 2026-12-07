import { describe, expect, it } from "vitest";
import type { WindowGeometrySnapshot } from "../lib/windowGeometry";
import { swipeLabFullscreenGate } from "./swipeLabSession";

function geo(partial: Partial<WindowGeometrySnapshot>): WindowGeometrySnapshot {
  return {
    outerX: 0,
    outerY: 0,
    outerWidth: 1710,
    outerHeight: 1073,
    innerWidth: 1710,
    innerHeight: 1073,
    scaleFactor: 1,
    fullscreen: true,
    decorations: false,
    ...partial,
  };
}

describe("swipe lab fullscreen gate (05.4)", () => {
  it("accepts a plane that fills the fullscreen viewport", () => {
    const gate = swipeLabFullscreenGate(
      { left: 0, top: 0, width: 1710, height: 1073 },
      geo({}),
    );
    expect(gate.ok).toBe(true);
    expect(gate.reason).toBeNull();
  });

  it("rejects a smaller plane (e.g. 1040×820 vs 1710×1073)", () => {
    const gate = swipeLabFullscreenGate(
      { left: 0, top: 0, width: 1040, height: 820 },
      geo({}),
    );
    expect(gate.ok).toBe(false);
    expect(gate.reason).toBe("Swipe lab needs fullscreen");
  });

  it("rejects when window geometry is missing", () => {
    const gate = swipeLabFullscreenGate(
      { left: 0, top: 0, width: 1710, height: 1073 },
      null,
    );
    expect(gate.ok).toBe(false);
    expect(gate.reason).toBe("Swipe lab needs fullscreen");
  });
});

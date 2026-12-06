import { describe, expect, it } from "vitest";
import {
  canStartGazePump,
  pumpStartsAfterEngineEpoch,
  resolveGazePumpMode,
} from "./gazePumpGate";

describe("gaze pump gate (05.3i)", () => {
  it("stays idle when wetspike is set before the engine exists", () => {
    expect(
      canStartGazePump({
        runMode: "wetspike",
        quickCheckActive: true,
        hasVideo: true,
        hasEngine: false,
      }),
    ).toBe(false);
    expect(
      resolveGazePumpMode({ runMode: "wetspike", quickCheckActive: true }),
    ).toBe("quick_calib");
  });

  it("starts the pump after the engine epoch (create) for quick and eyeswipe", () => {
    for (const runMode of ["wetspike", "eyeswipe"] as const) {
      const r = pumpStartsAfterEngineEpoch({
        runMode,
        quickCheckActive: runMode === "wetspike",
      });
      expect(r.beforeEngine).toBe(false);
      expect(r.afterEngineEpoch).toBe(true);
    }
  });

  it("does not start without a video element", () => {
    expect(
      canStartGazePump({
        runMode: "eyeswipe",
        quickCheckActive: false,
        hasVideo: false,
        hasEngine: true,
      }),
    ).toBe(false);
  });
});

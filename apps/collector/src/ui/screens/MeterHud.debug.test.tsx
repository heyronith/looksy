/**
 * @vitest-environment happy-dom
 */
import { describe, expect, it } from "vitest";
import { createRef } from "react";
import { createRoot } from "react-dom/client";
import { act } from "react";
import type { MeterSnapshot } from "../../capture/captureController";
import { MeterHud } from "./Overlays";

function baseMeters(): MeterSnapshot {
  return {
    faceOk: true,
    faceCentreNormX: 0.5,
    faceCentreNormY: 0.42,
    faceSizeNorm: 0.28,
    faceSizePx: 280,
    faceBoxNorm: { minX: 0.4, maxX: 0.6, minY: 0.28, maxY: 0.56 },
    distanceMm: 550,
    distanceBaselineMm: 550,
    distanceOk: true,
    distanceFrac: 0.5,
    lighting: "ok",
    eyeBrightness: 140,
    eyeContrast: 40,
    allGreen: true,
    liveHz: 30,
    belowTargetHz: false,
    paused: false,
    pauseReason: null,
    pausedElapsedMs: 0,
    pauseResumeProgress: 0,
    canRebaseline: false,
    mediapipeDelegate: "SYNTHETIC",
    stageTimings: {
      draw: { medianMs: 1, p90Ms: 2, n: 1 },
      detect: { medianMs: 1, p90Ms: 2, n: 1 },
      crop: { medianMs: 1, p90Ms: 2, n: 1 },
      encode: { medianMs: 1, p90Ms: 2, n: 1 },
      store: { medianMs: 1, p90Ms: 2, n: 1 },
    },
    queueDepth: 0,
    maxQueueDepth: 0,
    backpressureEvents: 0,
  };
}

describe("MeterHud debug gate (06.0f)", () => {
  it("hides stage timings and delegate unless debug", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const metersRef = createRef<MeterSnapshot | null>();
    // Mutable ref object for MeterHud
    const ref = { current: baseMeters() as MeterSnapshot | null };
    void metersRef;

    const root = createRoot(host);
    await act(async () => {
      root.render(<MeterHud metersRef={ref} debug={false} />);
    });
    // useMetersUi polls at 200ms — seed and wait one tick
    await act(async () => {
      await new Promise((r) => setTimeout(r, 250));
    });
    expect(host.querySelector("[data-testid=mp-delegate]")).toBeNull();
    expect(host.querySelector("[data-testid=stage-timings]")).toBeNull();

    await act(async () => {
      root.render(<MeterHud metersRef={ref} debug />);
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 250));
    });
    expect(host.querySelector("[data-testid=mp-delegate]")?.textContent).toBe(
      "SYNTHETIC",
    );
    expect(host.querySelector("[data-testid=stage-timings]")).not.toBeNull();

    await act(async () => {
      root.unmount();
    });
    host.remove();
  });
});

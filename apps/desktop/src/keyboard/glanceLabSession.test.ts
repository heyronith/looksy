import { describe, expect, it } from "vitest";
import type { PhysicalDisplayConfig } from "../gaze/physicalDisplayGeometry";
import { resolveAngularCtx } from "./pxToDegrees";
import { GlanceLabSession } from "./glanceLabSession";
import type { FaceFeaturesV1 } from "../tracking/types";
import { irisDiameterPx } from "./glanceLabDistance";

function irisFeatures(span: number): FaceFeaturesV1 {
  return {
    schema_version: 1,
    timestamp_ms: 0,
    face_landmarks: [],
    left_eye: [],
    right_eye: [],
    left_iris: [
      { x: 0.4, y: 0.5 },
      { x: 0.4 + span, y: 0.5 },
    ],
    right_iris: [
      { x: 0.6, y: 0.5 },
      { x: 0.6 + span, y: 0.5 },
    ],
    left_eye_openness: 1,
    right_eye_openness: 1,
    head_pose: null,
    face_confidence: null,
  };
}

function makeSession(irisPxCal: number) {
  const plane = { left: 0, top: 0, width: 1280, height: 800 };
  const physical: PhysicalDisplayConfig = {
    widthMm: 345,
    heightMm: 215,
    viewingDistanceMm: 550,
    confirmed: true,
  };
  const ctx = resolveAngularCtx(physical, plane, {
    quality: "unsupported",
    mmPerPxX: null,
    mmPerPxY: null,
    eyeMm: null,
    note: "test",
  });
  return new GlanceLabSession({
    plane,
    ctx,
    physical,
    appGitSha: "test",
    cameraWidthPx: 1280,
    cameraHeightPx: 720,
    irisPxCal,
    skipFullscreenGate: true,
  });
}

describe("glance lab session (05.5a)", () => {
  it("render-delay timing uses the gaze clock (paint − schedule)", () => {
    const session = makeSession(64);
    session.pushGazePoint({
      tMs: 1000,
      planeNorm: { x: 0.5, y: 0.5 },
      facePresent: true,
      frameWidthPx: 1280,
      features: irisFeatures(0.05),
    });
    expect(session.getUiState().highlightKey).not.toBeNull();
    session.noteHighlightPainted(1018);
    expect(session.getUiState().diagnostics.medianRenderDelayMs).toBeCloseTo(
      18,
      6,
    );
    expect(session.buildBundle().medianRenderDelayMs).toBeCloseTo(18, 6);
    session.dispose();
  });

  it("3 s distance sanity fails when live median is far from configured", () => {
    // Calib iris at 0.05×1280; live iris half as large → ~1100 mm vs 550.
    const calPx = irisDiameterPx(irisFeatures(0.05), 1280)!;
    const session = makeSession(calPx);
    for (let t = 0; t <= 3100; t += 50) {
      session.pushGazePoint({
        tMs: t,
        planeNorm: { x: 0.5, y: 0.5 },
        facePresent: true,
        frameWidthPx: 1280,
        features: irisFeatures(0.025),
      });
    }
    const ui = session.getUiState();
    expect(ui.phase).toBe("distance_failed");
    expect(ui.statusLine).toBe("distance check failed");
    const bundle = session.buildBundle();
    expect(bundle.distance.sanityOk).toBe(false);
    expect(bundle.distance.sanityLiveMedianMm).toBeGreaterThan(900);
    expect(bundle.distance.dCalMm).toBe(550);
    session.dispose();
  });

  it("3 s distance sanity passes near configured distance", () => {
    const features = irisFeatures(0.05);
    const calPx = irisDiameterPx(features, 1280)!;
    const session = makeSession(calPx);
    for (let t = 0; t <= 3100; t += 50) {
      session.pushGazePoint({
        tMs: t,
        planeNorm: { x: 0.5, y: 0.5 },
        facePresent: true,
        frameWidthPx: 1280,
        features,
      });
      if (t === 0) session.noteHighlightPainted(t + 10);
    }
    expect(session.getUiState().phase).not.toBe("distance_failed");
    expect(session.buildBundle().distance.sanityOk).toBe(true);
    session.dispose();
  });
});

import { describe, expect, it } from "vitest";
import type { PhysicalDisplayConfig } from "../gaze/physicalDisplayGeometry";
import { resolveAngularCtx } from "./pxToDegrees";
import {
  GlanceLabSession,
  buildGlanceLabSchedule,
} from "./glanceLabSession";
import type { FaceFeaturesV1 } from "../tracking/types";
import { irisDiameterPx } from "./glanceLabDistance";
import { GLANCE_LAB_TIMING } from "./glanceLabWindows";
import type { GlanceLabWidthMode } from "./glanceLabLayout";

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

function makeSession(
  irisPxCal: number,
  overrides: {
    typingWords?: readonly string[];
    stareLetters?: readonly string[];
    widthModes?: readonly GlanceLabWidthMode[];
    skipDistanceSanity?: boolean;
  } = {},
) {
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
    ...overrides,
  });
}

/** Fake engine: push gaze and paint on every new stepIndex (Host behaviour). */
function runFakeEngine(
  session: GlanceLabSession,
  options: {
    paint?: boolean;
    stepMs?: number;
    maxMs?: number;
    features?: FaceFeaturesV1;
  } = {},
): void {
  const stepMs = options.stepMs ?? 20;
  const maxMs = options.maxMs ?? 600_000;
  const paint = options.paint !== false;
  const features = options.features ?? irisFeatures(0.05);
  let paintedStep = -1;
  for (let t = 0; t <= maxMs; t += stepMs) {
    session.pushGazePoint({
      tMs: t,
      planeNorm: { x: 0.5, y: 0.5 },
      facePresent: true,
      frameWidthPx: 1280,
      features,
    });
    const ui = session.getUiState();
    if (ui.phase === "complete" || ui.phase === "distance_failed") break;
    if (
      paint &&
      ui.highlightKey != null &&
      ui.stepIndex !== paintedStep
    ) {
      paintedStep = ui.stepIndex;
      // Distinct paint time after schedule, same gaze clock.
      session.noteHighlightPainted(t + 8);
    }
  }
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

describe("glance lab double letters (05.5b)", () => {
  it('words "good", "see", and "all" complete with distinct paint times per step', () => {
    const words = ["good", "see", "all"] as const;
    const expectedSteps = words.reduce((n, w) => n + w.length, 0);
    const features = irisFeatures(0.05);
    const calPx = irisDiameterPx(features, 1280)!;
    const session = makeSession(calPx, {
      typingWords: words,
      stareLetters: [],
      widthModes: ["full"],
      skipDistanceSanity: true,
    });
    expect(session.scheduleLength()).toBe(expectedSteps);

    runFakeEngine(session, {
      features,
      maxMs: expectedSteps * (GLANCE_LAB_TIMING.typingHighlightMs + 100),
    });

    expect(session.getUiState().phase).toBe("complete");
    const paints = [...session.getPaintOnsetsMs()];
    expect(paints).toHaveLength(expectedSteps);
    for (let i = 1; i < paints.length; i += 1) {
      expect(paints[i] as number).toBeGreaterThan(paints[i - 1] as number);
    }
    // "good" step 2→3 is o→o; still advanced past glance 2.
    expect(session.buildBundle().glances!.length).toBe(expectedSteps);
    expect(session.buildBundle().paintFallbacks).toBe(0);
    session.dispose();
  });

  it("paint fallback triggers when no animation frame arrives", () => {
    const features = irisFeatures(0.05);
    const calPx = irisDiameterPx(features, 1280)!;
    const session = makeSession(calPx, {
      typingWords: ["see"],
      stareLetters: [],
      widthModes: ["full"],
      skipDistanceSanity: true,
    });

    // Schedule step 0, never paint — advance past fallback window.
    session.pushGazePoint({
      tMs: 0,
      planeNorm: { x: 0.5, y: 0.5 },
      facePresent: true,
      frameWidthPx: 1280,
      features,
    });
    expect(session.getUiState().diagnostics.paintFallbacks).toBe(0);

    session.pushGazePoint({
      tMs: GLANCE_LAB_TIMING.paintFallbackMs,
      planeNorm: { x: 0.5, y: 0.5 },
      facePresent: true,
      frameWidthPx: 1280,
      features,
    });
    expect(session.getUiState().diagnostics.paintFallbacks).toBe(1);
    expect(session.getPaintOnsetsMs()[0]).toBe(0);
    expect(session.buildBundle().paintFallbacks).toBe(1);

    // Finish the rest of "see" via fallback only.
    runFakeEngine(session, {
      paint: false,
      features,
      maxMs: 3 * (GLANCE_LAB_TIMING.typingHighlightMs + 300),
    });
    expect(session.getUiState().phase).toBe("complete");
    expect(session.buildBundle().paintFallbacks).toBe(3);
    session.dispose();
  });

  it("full 150-glance run with a fake engine completes", () => {
    const schedule = buildGlanceLabSchedule();
    expect(schedule.length).toBe(150);

    const features = irisFeatures(0.05);
    const calPx = irisDiameterPx(features, 1280)!;
    const session = makeSession(calPx, { skipDistanceSanity: true });
    expect(session.scheduleLength()).toBe(150);

    runFakeEngine(session, {
      features,
      stepMs: 40,
      maxMs: 400_000,
    });

    expect(session.getUiState().phase).toBe("complete");
    expect(session.buildBundle().glances!.length).toBe(150);
    expect(session.getPaintOnsetsMs()).toHaveLength(150);
    const paints = [...session.getPaintOnsetsMs()];
    for (let i = 1; i < paints.length; i += 1) {
      expect(paints[i] as number).toBeGreaterThan(paints[i - 1] as number);
    }
    session.dispose();
  });

  it("marks repeatLetter on double letters so the Host can blink the ring", () => {
    const features = irisFeatures(0.05);
    const calPx = irisDiameterPx(features, 1280)!;
    const session = makeSession(calPx, {
      typingWords: ["good"],
      stareLetters: [],
      widthModes: ["full"],
      skipDistanceSanity: true,
    });
    session.pushGazePoint({
      tMs: 0,
      planeNorm: { x: 0.5, y: 0.5 },
      facePresent: true,
      frameWidthPx: 1280,
      features,
    });
    expect(session.getUiState().repeatLetter).toBe(false);
    expect(session.getUiState().highlightKey).toBe("g");
    session.noteHighlightPainted(10);

    // Advance through g and first o.
    for (let t = 20; t <= 800; t += 20) {
      session.pushGazePoint({
        tMs: t,
        planeNorm: { x: 0.5, y: 0.5 },
        facePresent: true,
        frameWidthPx: 1280,
        features,
      });
      const ui = session.getUiState();
      if (ui.stepIndex === 1 && ui.highlightKey === "o") {
        session.noteHighlightPainted(t + 5);
      }
    }
    // Land on second o (step 2).
    for (let t = 820; t <= 1600; t += 20) {
      session.pushGazePoint({
        tMs: t,
        planeNorm: { x: 0.5, y: 0.5 },
        facePresent: true,
        frameWidthPx: 1280,
        features,
      });
      const ui = session.getUiState();
      if (ui.stepIndex === 2) {
        expect(ui.highlightKey).toBe("o");
        expect(ui.repeatLetter).toBe(true);
        break;
      }
    }
    session.dispose();
  });
});

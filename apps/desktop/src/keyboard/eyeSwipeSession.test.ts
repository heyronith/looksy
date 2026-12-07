/**
 * Gaze delivery path (Task 05.3a) + diagnostics/accuracy (05.3g).
 */
import { describe, expect, it } from "vitest";
import { EyeSwipeSession } from "./eyeSwipeSession";
import { computeKeyboardGeometryPx } from "./keyboardLayout";
import type { PhysicalDisplayConfig } from "../gaze/physicalDisplayGeometry";
import {
  SPIKE_VALIDATION_RECORD_MS,
  SPIKE_VALIDATION_SETTLE_MS,
} from "../gaze/webEyeTrackSpikeTargets";

function makeSession(
  mode: "free" | "typing_test" = "free",
  overrides: {
    viewportWidth?: number;
    viewportHeight?: number;
    plane?: { left: number; top: number; width: number; height: number };
    skipAccuracyCheck?: boolean;
    wetRefitValidationMedianDeg?: number | null;
  } = {},
) {
  const plane = overrides.plane ?? { left: 0, top: 0, width: 1000, height: 800 };
  const physical: PhysicalDisplayConfig = {
    widthMm: 345,
    heightMm: 215,
    viewingDistanceMm: 550,
    confirmed: true,
  };
  return new EyeSwipeSession({
    viewportWidth: overrides.viewportWidth ?? plane.width,
    viewportHeight: overrides.viewportHeight ?? plane.height,
    plane,
    physical,
    mode,
    appGitSha: "test",
    skipAccuracyCheck: overrides.skipAccuracyCheck ?? true,
    wetRefitValidationMedianDeg: overrides.wetRefitValidationMedianDeg ?? null,
    ctx: {
      quality: "unsupported",
      mmPerPxX: null,
      mmPerPxY: null,
      eyeMm: null,
      note: "test",
    },
  });
}

function reverseCross(
  session: EyeSwipeSession,
  key: { cx: number; cy: number; id: string },
  t0: number,
  plane: { width: number; height: number },
): number {
  let t = t0;
  const toNorm = (x: number, y: number) => ({
    x: x / plane.width,
    y: y / plane.height,
  });
  const hold = (x: number, y: number, ms: number) => {
    const end = t + ms;
    while (t < end) {
      t += 30;
      session.pushGazePoint({
        tMs: t,
        planeNorm: toNorm(x, y),
        facePresent: true,
      });
    }
  };
  // Settle median + dwell (≥250 ms) + off-target grace when changing keys.
  hold(key.cx, key.cy, 700);
  const pad = session.getUiState().pad;
  expect(pad).not.toBeNull();
  hold(pad!.cx, pad!.cy, 220);
  hold(key.cx, key.cy, 200);
  return t;
}

describe("EyeSwipeSession gaze queue (05.3a)", () => {
  it("processes 300 synthetic samples in one burst, in order, with none dropped", () => {
    const session = makeSession();
    const order: number[] = [];
    session.setSampleProcessedHook((tMs) => order.push(tMs));
    for (let i = 0; i < 300; i += 1) {
      session.pushGazePoint({
        tMs: i,
        planeNorm: { x: (i % 50) / 50, y: 0.5 },
        facePresent: true,
      });
    }
    const c = session.getGazeCounters();
    expect(c.gazeEnginePointsEmitted).toBe(300);
    expect(c.samplesProcessed).toBe(300);
    expect(order).toEqual(Array.from({ length: 300 }, (_, i) => i));
    session.dispose();
  });

  it("keeps recording samples and can start the next word while a decode is in flight", async () => {
    const session = makeSession();
    session.markDecoderReadyForTest();
    const geo = computeKeyboardGeometryPx(1000, 800);
    const start = geo.letters.find((k) => k.id === "t")!;
    const end = geo.letters.find((k) => k.id === "e")!;
    const next = geo.letters.find((k) => k.id === "a")!;
    const plane = { width: 1000, height: 800 };

    let releaseDecode: () => void = () => {};
    const decodeGate = new Promise<void>((resolve) => {
      releaseDecode = resolve;
    });
    let decodeStarted = false;
    session.setDecodeImpl(async () => {
      decodeStarted = true;
      await decodeGate;
      return {
        candidates: [
          {
            word: "te",
            score: 1,
            align_cost: 0,
            v1_score: 1,
            neg_log_prob: 1,
          },
        ],
        latencyMs: 5,
      };
    });

    let t = reverseCross(session, start, 0, plane);
    for (let i = 0; i < 4; i += 1) {
      t += 33;
      session.pushGazePoint({
        tMs: t,
        planeNorm: { x: (start.cx + i * 8) / 1000, y: start.cy / 800 },
        facePresent: true,
      });
    }
    t = reverseCross(session, end, t, plane);
    expect(decodeStarted).toBe(true);
    expect(session.isDecodeInFlight()).toBe(true);

    const before = session.getGazeCounters().samplesProcessed;
    // Start next word while decode still pending.
    t = reverseCross(session, next, t, plane);
    const after = session.getGazeCounters().samplesProcessed;
    expect(after).toBeGreaterThan(before);
    expect(session.getUiState().statusLine).toMatch(/swipe from a/);

    releaseDecode();
    await new Promise((r) => setTimeout(r, 20));
    expect(session.isDecodeInFlight()).toBe(false);
    session.dispose();
  });
});

describe("EyeSwipeSession diagnostics (05.3g)", () => {
  it("maps fake engine plane-norm points so gaze dot and hit-test match key centres", () => {
    const session = makeSession();
    const geo = computeKeyboardGeometryPx(1000, 800);
    const g = geo.letters.find((k) => k.id === "g")!;
    const planeNorm = { x: g.cx / 1000, y: g.cy / 800 };
    // Warm the 5-sample median.
    for (let i = 0; i < 8; i += 1) {
      session.pushGazePoint({
        tMs: i * 30,
        planeNorm,
        facePresent: true,
      });
    }
    const ui = session.getUiState();
    expect(ui.gazePx).not.toBeNull();
    expect(ui.gazePx!.x).toBeCloseTo(g.cx, 0);
    expect(ui.gazePx!.y).toBeCloseTo(g.cy, 0);
    expect(ui.diagnostics.keyUnderGaze).toBe("g");
    expect(ui.diagnostics.planeNorm).toEqual(planeNorm);
    session.dispose();
  });

  it("keeps mismatch false when the keyboard root is the calibration plane (MacBook)", () => {
    const plane = { left: 0, top: 0, width: 1710, height: 1073 };
    const session = makeSession("free", {
      plane,
      // Live window may differ; session aligns to the plane root.
      viewportWidth: 1800,
      viewportHeight: 1169,
    });
    const report = session.getGeometryAlign();
    expect(report.mismatch).toBe(false);
    expect(report.plane).toEqual(plane);
    expect(report.viewport).toEqual({
      width: 1710,
      height: 1073,
      originX: 0,
      originY: 0,
    });
    expect(report.delta).toEqual({
      originX: 0,
      originY: 0,
      width: 0,
      height: 0,
    });
    session.dispose();
  });

  it("computes in-keyboard accuracy offsets for G/Q/M", () => {
    const session = makeSession("typing_test", {
      skipAccuracyCheck: false,
      wetRefitValidationMedianDeg: 1.25,
    });
    expect(session.getUiState().phase).toBe("accuracy_check");
    const geo = computeKeyboardGeometryPx(1000, 800);
    const targets = ["g", "q", "m"] as const;
    let t = 0;
    for (const id of targets) {
      const key = geo.letters.find((k) => k.id === id)!;
      const biased = {
        x: (key.cx + 10) / 1000,
        y: (key.cy - 5) / 800,
      };
      // Warm median (≥5 samples) before Space (Task 05.3h).
      for (let i = 0; i < 6; i += 1) {
        t += 30;
        session.pushGazePoint({
          tMs: t,
          planeNorm: biased,
          facePresent: true,
        });
      }
      session.confirmAccuracySpace(t);
      // Advance past settle, then stream record-window samples.
      t += SPIKE_VALIDATION_SETTLE_MS + 1;
      const end = t + SPIKE_VALIDATION_RECORD_MS;
      while (t <= end) {
        session.pushGazePoint({
          tMs: t,
          planeNorm: biased,
          facePresent: true,
        });
        t += 30;
      }
      // Ensure the finish threshold sample is delivered even if the loop stepped past.
      session.pushGazePoint({
        tMs: t,
        planeNorm: biased,
        facePresent: true,
      });
      t += 30;
    }
    const ui = session.getUiState();
    expect(ui.phase).toBe("keyboard");
    const bundle = session.buildTypingTestBundle()!;
    expect(bundle.session.keyboardAccuracyTargets).toHaveLength(3);
    expect(bundle.session.keyboardAccuracyMedianDeg).not.toBeNull();
    expect(bundle.session.wetRefitValidationMedianDeg).toBe(1.25);
    expect(bundle.session.geometryMismatch).toBe(false);
    for (const row of bundle.session.keyboardAccuracyTargets) {
      expect(Math.abs(row.dxDeg)).toBeGreaterThan(0);
    }
    session.dispose();
  });
});

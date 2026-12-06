/**
 * Gaze delivery path (Task 05.3a): ordered queue, non-blocking decode.
 */
import { describe, expect, it } from "vitest";
import { EyeSwipeSession } from "./eyeSwipeSession";
import { computeKeyboardGeometryPx } from "./keyboardLayout";
import type { PhysicalDisplayConfig } from "../gaze/physicalDisplayGeometry";

function makeSession(mode: "free" | "typing_test" = "free") {
  const plane = { left: 0, top: 0, width: 1000, height: 800 };
  const physical: PhysicalDisplayConfig = {
    widthMm: 345,
    heightMm: 215,
    viewingDistanceMm: 550,
    confirmed: true,
  };
  return new EyeSwipeSession({
    viewportWidth: 1000,
    viewportHeight: 800,
    plane,
    physical,
    mode,
    appGitSha: "test",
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

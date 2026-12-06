/**
 * Task 05.3h — decoder timeout, queued decode, sample rate, too-few-samples.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DECODER_INIT_TIMEOUT_MS,
  EyeSwipeSession,
  MIN_ACCURACY_SPACE_SAMPLES,
} from "./eyeSwipeSession";
import type { PhysicalDisplayConfig } from "../gaze/physicalDisplayGeometry";

function makeSession(skipAccuracyCheck = false) {
  const plane = { left: 0, top: 0, width: 1710, height: 1073 };
  const physical: PhysicalDisplayConfig = {
    widthMm: 345,
    heightMm: 215,
    viewingDistanceMm: 550,
    confirmed: true,
  };
  return new EyeSwipeSession({
    plane,
    physical,
    mode: "free",
    appGitSha: "test",
    skipAccuracyCheck,
    devicePixelRatio: 2,
    ctx: {
      quality: "unsupported",
      mmPerPxX: null,
      mmPerPxY: null,
      eyeMm: null,
      note: "test",
    },
  });
}

afterEach(() => {
  vi.useRealTimers();
});

describe("EyeSwipeSession robustness (05.3h)", () => {
  it("logs geometry once per session construction", () => {
    const spy = vi.spyOn(console, "info").mockImplementation(() => {});
    const session = makeSession(true);
    const hits = spy.mock.calls.filter(
      (c) => c[0] === "[eyeswipe] geometry",
    );
    expect(hits).toHaveLength(1);
    expect(hits[0]![1]).toMatchObject({
      mismatch: false,
      plane: { left: 0, top: 0, width: 1710, height: 1073 },
    });
    session.dispose();
    spy.mockRestore();
  });

  it("reports ≥25 Hz with a fake engine at 30 Hz", () => {
    const session = makeSession(true);
    const hz = 30;
    const dt = 1000 / hz;
    for (let i = 0; i < hz; i += 1) {
      session.pushGazePoint({
        tMs: 1000 + i * dt,
        planeNorm: { x: 0.5, y: 0.5 },
        facePresent: true,
      });
    }
    expect(session.getUiState().diagnostics.samplesPerSecond).toBeGreaterThanOrEqual(
      25,
    );
    session.dispose();
  });

  it("surfaces a decoder timeout error", async () => {
    vi.useFakeTimers();
    const session = makeSession(true);
    session.setInitImpl(() => new Promise(() => {}));
    const pending = session.initDecoder(50);
    await vi.advanceTimersByTimeAsync(50);
    await pending;
    expect(session.getUiState().diagnostics.lastError).toMatch(
      /decoder error:.*timed out/i,
    );
    expect(session.getUiState().statusLine).toMatch(/decoder error:/i);
    expect(session.getUiState().diagnostics.decoderReady).toBe(false);
    session.dispose();
  });

  it("queues an ended-word trace until the decoder is ready", async () => {
    const session = makeSession(true);
    let decodeCount = 0;
    session.setDecodeImpl(async () => {
      decodeCount += 1;
      return {
        candidates: [
          {
            word: "hi",
            score: 1,
            align_cost: 0,
            v1_score: 1,
            neg_log_prob: 1,
          },
        ],
        latencyMs: 1,
      };
    });

    // Simulate word_end via private path: push a pending decode by ending a word.
    // Use runDecode indirectly — mark not ready, then queue via setDecode + handle.
    // Easiest: call the same path the gesture uses by finishing a synthetic end.
    const trace = {
      t_ms: [0, 100],
      x_deg: [0, 1],
      y_deg: [0, 0],
    };
    // Access via word_end isn't public; use pending through init gate:
    // Force a word_end by temporarily invoking decode queue: push via
    // (session as any) or markDecoderReady after queueing.
    const samples = [
      {
        tMs: 0,
        xPx: 0,
        yPx: 0,
        xDeg: 0,
        yDeg: 0,
        facePresent: true,
      },
      {
        tMs: 100,
        xPx: 10,
        yPx: 0,
        xDeg: 1,
        yDeg: 0,
        facePresent: true,
      },
    ];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await (session as any).runDecode(trace, samples);
    expect(decodeCount).toBe(0);
    expect(session.getUiState().statusLine).toMatch(/queued/i);

    session.markDecoderReadyForTest();
    await new Promise((r) => setTimeout(r, 20));
    expect(decodeCount).toBe(1);
    expect(session.getUiState().text).toContain("hi");
    session.dispose();
  });

  it("shows too-few-samples when Space is pressed early", () => {
    const session = makeSession(false);
    expect(session.getUiState().phase).toBe("accuracy_check");
    session.confirmAccuracySpace(0);
    expect(session.getUiState().statusLine).toBe(
      `too few samples (n=0)`,
    );
    for (let i = 0; i < MIN_ACCURACY_SPACE_SAMPLES - 1; i += 1) {
      session.pushGazePoint({
        tMs: i * 30,
        planeNorm: { x: 0.5, y: 0.4 },
        facePresent: true,
      });
    }
    session.confirmAccuracySpace(200);
    expect(session.getUiState().statusLine).toMatch(/too few samples/);
    session.pushGazePoint({
      tMs: 300,
      planeNorm: { x: 0.5, y: 0.4 },
      facePresent: true,
    });
    session.confirmAccuracySpace(400);
    expect(session.getUiState().statusLine).not.toMatch(/too few samples/);
    expect(session.getUiState().accuracy?.phase).toBe("settling");
    session.dispose();
  });

  it("exports DECODER_INIT_TIMEOUT_MS as 15s", () => {
    expect(DECODER_INIT_TIMEOUT_MS).toBe(15_000);
  });
});

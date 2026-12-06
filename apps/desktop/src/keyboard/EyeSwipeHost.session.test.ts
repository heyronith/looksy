/**
 * @vitest-environment happy-dom
 *
 * Task 05.3h — one session per keyboard entry despite new prop object identities.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { act } from "react";

const constructed: unknown[] = [];

vi.mock("./eyeSwipeSession", async () => {
  const actual =
    await vi.importActual<typeof import("./eyeSwipeSession")>("./eyeSwipeSession");

  class MockSession {
    constructor(opts: unknown) {
      constructed.push(opts);
    }
    setUiDirtyCallback(): void {}
    getUiState() {
      return {
        text: "",
        candidates: [],
        prompt: null,
        pad: null,
        dwellTargetId: null,
        dwellProgress: 0,
        gazePx: null,
        statusLine: null,
        phase: "accuracy_check" as const,
        accuracy: null,
        diagnostics: {
          decoderReady: false,
          decodeInFlight: false,
          samplesPerSecond: 0,
          facePresent: false,
          planeNorm: null,
          keyUnderGaze: null,
          gesturePhase: "idle",
          wetRefitApplied: true,
          lastError: null,
          geometry: {
            plane: { left: 0, top: 0, width: 1710, height: 1073 },
            viewport: {
              width: 1710,
              height: 1073,
              originX: 0,
              originY: 0,
            },
            devicePixelRatio: 2,
            mismatch: false,
            delta: { originX: 0, originY: 0, width: 0, height: 0 },
            localPlane: { left: 0, top: 0, width: 1710, height: 1073 },
          },
          wetRefitValidationMedianDeg: 1.1,
          calibrationSource: "full" as const,
          refreshMedianDeg: null,
          keyboardAccuracyMedianDeg: null,
        },
      };
    }
    async initDecoder(): Promise<void> {}
    dispose(): void {}
    confirmAccuracySpace(): void {}
    buildTypingTestBundle(): null {
      return null;
    }
  }

  return {
    ...actual,
    EyeSwipeSession: MockSession,
  };
});

import { EyeSwipeHost } from "./EyeSwipeHost";

function baseProps(sessionRef: { current: null }) {
  return {
    mode: "free" as const,
    plane: { left: 0, top: 0, width: 1710, height: 1073 },
    ctx: {
      quality: "unsupported" as const,
      mmPerPxX: null,
      mmPerPxY: null,
      eyeMm: null,
      note: "test",
    },
    physical: {
      widthMm: 345,
      heightMm: 215,
      viewingDistanceMm: 550,
      confirmed: true,
    },
    appGitSha: "test",
    sessionRef,
    showGazeDot: true,
    onToggleGazeDot: () => {},
    onExit: () => {},
    wetRefitApplied: true,
    wetRefitValidationMedianDeg: 1.1,
    skipValidationSplash: true,
  };
}

describe("EyeSwipeHost session identity (05.3h)", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    // React 19 act() support under happy-dom.
    (
      globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
    ).IS_REACT_ACT_ENVIRONMENT = true;
    constructed.length = 0;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  it("constructs the session exactly once across 50 equal-valued re-renders", async () => {
    const sessionRef = { current: null };
    const geoSpy = vi.spyOn(console, "info").mockImplementation(() => {});

    await act(async () => {
      root.render(createElement(EyeSwipeHost, baseProps(sessionRef)));
    });
    // Session constructs sync in the effect; armUi uses setTimeout(0).
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });

    expect(constructed.length).toBe(1);

    for (let i = 0; i < 50; i += 1) {
      const props = {
        ...baseProps(sessionRef),
        // New object identities, same primitive values.
        plane: { left: 0, top: 0, width: 1710, height: 1073 },
        ctx: {
          quality: "unsupported" as const,
          mmPerPxX: null,
          mmPerPxY: null,
          eyeMm: null,
          note: "test",
        },
        physical: {
          widthMm: 345,
          heightMm: 215,
          viewingDistanceMm: 550,
          confirmed: true,
        },
      };
      await act(async () => {
        root.render(createElement(EyeSwipeHost, props));
      });
    }

    expect(constructed.length).toBe(1);
    // MockSession does not log; real session log is covered elsewhere.
    geoSpy.mockRestore();
  });
});

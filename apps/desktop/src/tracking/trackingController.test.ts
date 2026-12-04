import { afterEach, describe, expect, it, vi } from "vitest";
import { TrackingController } from "./trackingController";

async function flush(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await new Promise((r) => setTimeout(r, 0));
}

describe("TrackingController cancellation", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("does not enter tracking after stop during pending getUserMedia", async () => {
    let resolveGum!: (s: MediaStream) => void;
    const track = {
      kind: "video",
      readyState: "live",
      stop: vi.fn(),
      getSettings: () => ({ width: 640, height: 360, deviceId: "cam" }),
      addEventListener: vi.fn(),
    };
    const stream = {
      getTracks: () => [track],
      getVideoTracks: () => [track],
      getAudioTracks: () => [],
      removeTrack: vi.fn(),
    } as unknown as MediaStream;

    const gum = vi.fn().mockImplementation(
      () =>
        new Promise<MediaStream>((resolve) => {
          resolveGum = resolve;
        }),
    );

    vi.stubGlobal("navigator", {
      mediaDevices: {
        getUserMedia: gum,
        enumerateDevices: vi.fn().mockResolvedValue([]),
      },
    });

    const controller = new TrackingController();
    const landmarker = (
      controller as unknown as {
        landmarker: { isReady: () => boolean; init: () => Promise<void> };
      }
    ).landmarker;
    landmarker.isReady = () => true;
    landmarker.init = async () => undefined;

    const video = {
      readyState: 2,
      videoWidth: 640,
      videoHeight: 360,
      srcObject: null,
      muted: false,
      playsInline: false,
      currentTime: 0,
      play: vi.fn().mockResolvedValue(undefined),
      pause: vi.fn(),
    } as unknown as HTMLVideoElement;

    const startPromise = controller.start(video);
    for (let i = 0; i < 20 && gum.mock.calls.length === 0; i += 1) {
      await flush();
    }
    expect(gum).toHaveBeenCalled();

    await controller.stop();
    resolveGum(stream);
    await startPromise;

    expect(controller.getSnapshot().state).toBe("idle");
    expect(track.stop).toHaveBeenCalled();
    expect(controller.getSnapshot().features).toBeNull();
    await controller.dispose();
  });

  it("cancels during model init before camera acquisition", async () => {
    let resolveInit!: () => void;
    const getUserMedia = vi.fn();
    vi.stubGlobal("navigator", {
      mediaDevices: {
        getUserMedia,
        enumerateDevices: vi.fn().mockResolvedValue([]),
      },
    });

    const controller = new TrackingController();
    const landmarker = (
      controller as unknown as {
        landmarker: {
          isReady: () => boolean;
          init: () => Promise<void>;
          close: () => Promise<void>;
        };
      }
    ).landmarker;
    landmarker.isReady = () => false;
    landmarker.init = () =>
      new Promise<void>((resolve) => {
        resolveInit = resolve;
      });
    landmarker.close = async () => undefined;

    const video = {
      play: vi.fn(),
      pause: vi.fn(),
      srcObject: null,
    } as unknown as HTMLVideoElement;

    const startPromise = controller.start(video);
    for (let i = 0; i < 20 && controller.getSnapshot().state !== "loading"; i += 1) {
      await flush();
    }
    expect(controller.getSnapshot().state).toBe("loading");

    await controller.stop();
    resolveInit();
    await startPromise;

    expect(getUserMedia).not.toHaveBeenCalled();
    expect(controller.getSnapshot().state).toBe("idle");
    await controller.dispose();
  });
});

import { afterEach, describe, expect, it, vi } from "vitest";
import { TrackingController } from "./trackingController";
import type { FaceFeaturesV1 } from "./types";

async function flush(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await new Promise((r) => setTimeout(r, 0));
}

type MockTrack = {
  kind: string;
  readyState: MediaStreamTrackState;
  stop: ReturnType<typeof vi.fn>;
  getSettings: () => { width: number; height: number; deviceId: string };
  addEventListener: ReturnType<typeof vi.fn>;
  removeEventListener: ReturnType<typeof vi.fn>;
  emitEnded: () => void;
};

function createMockTrack(): MockTrack {
  const listeners = new Map<string, Set<() => void>>();
  const track: MockTrack = {
    kind: "video",
    readyState: "live",
    stop: vi.fn(() => {
      track.readyState = "ended";
      for (const fn of [...(listeners.get("ended") ?? [])]) fn();
    }),
    getSettings: () => ({ width: 640, height: 360, deviceId: "cam" }),
    addEventListener: vi.fn((type: string, fn: () => void) => {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(fn);
    }),
    removeEventListener: vi.fn((type: string, fn: () => void) => {
      listeners.get(type)?.delete(fn);
    }),
    emitEnded: () => {
      track.readyState = "ended";
      for (const fn of [...(listeners.get("ended") ?? [])]) fn();
    },
  };
  return track;
}

function stubNavigator(getUserMedia: ReturnType<typeof vi.fn>) {
  vi.stubGlobal("navigator", {
    mediaDevices: {
      getUserMedia,
      enumerateDevices: vi.fn().mockResolvedValue([
        { kind: "videoinput", deviceId: "cam", label: "Cam" },
      ]),
    },
  });
}

function mockVideo(): HTMLVideoElement {
  return {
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
}

function wireLandmarkerReady(controller: TrackingController): void {
  const landmarker = (
    controller as unknown as {
      landmarker: {
        isReady: () => boolean;
        init: () => Promise<void>;
        close: () => Promise<void>;
        detect: () => FaceFeaturesV1 | null;
      };
    }
  ).landmarker;
  landmarker.isReady = () => true;
  landmarker.init = async () => undefined;
  landmarker.close = async () => undefined;
  landmarker.detect = () => null;
}

/** Prevent frame callbacks so disconnect is exercised without delivered frames. */
function silenceFrames(controller: TrackingController): void {
  const frames = (
    controller as unknown as {
      frames: { start: () => void; stop: () => void };
    }
  ).frames;
  frames.start = () => undefined;
  frames.stop = () => undefined;
}

describe("TrackingController cancellation", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("does not enter tracking after stop during pending getUserMedia", async () => {
    const track = createMockTrack();
    const stream = {
      getTracks: () => [track],
      getVideoTracks: () => [track],
      getAudioTracks: () => [],
      removeTrack: vi.fn(),
    } as unknown as MediaStream;

    let resolveGum!: (s: MediaStream) => void;
    const gum = vi.fn().mockImplementation(
      () =>
        new Promise<MediaStream>((resolve) => {
          resolveGum = resolve;
        }),
    );
    stubNavigator(gum);

    const controller = new TrackingController();
    wireLandmarkerReady(controller);

    const startPromise = controller.start(mockVideo());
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
    stubNavigator(getUserMedia);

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

    const startPromise = controller.start(mockVideo());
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

describe("TrackingController track ended without frames", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("enters device_error when the track ends with no subsequent frames", async () => {
    const track = createMockTrack();
    const stream = {
      getTracks: () => [track],
      getVideoTracks: () => [track],
      getAudioTracks: () => [],
      removeTrack: vi.fn(),
    } as unknown as MediaStream;
    stubNavigator(vi.fn().mockResolvedValue(stream));

    const updates: string[] = [];
    const controller = new TrackingController({
      onUpdate: (snap) => updates.push(snap.state),
    });
    wireLandmarkerReady(controller);
    silenceFrames(controller);

    // Seed stale landmarks as if a prior frame had succeeded.
    (
      controller as unknown as { features: FaceFeaturesV1 | null }
    ).features = {
      schema_version: 1,
      timestamp_ms: 1,
      face_confidence: 0.9,
      face_landmarks: [{ x: 0.5, y: 0.5, z: 0 }],
      left_eye: [],
      right_eye: [],
      left_iris: [],
      right_iris: [],
      left_eye_openness: 0.8,
      right_eye_openness: 0.8,
      head_pose: null,
    };

    await controller.start(mockVideo());
    expect(controller.getSnapshot().state).toBe("tracking");
    expect(track.addEventListener).toHaveBeenCalledWith("ended", expect.any(Function));

    // Disconnect with zero delivered frames after start.
    track.emitEnded();
    await flush();

    const snap = controller.getSnapshot();
    expect(snap.state).toBe("device_error");
    expect(snap.error).toMatch(/disconnected/i);
    expect(snap.features).toBeNull();
    expect(controller.getRunId()).toBe(0);
    expect(updates).toContain("device_error");

    await controller.dispose();
  });

  it("does not report device_error on deliberate stop", async () => {
    const track = createMockTrack();
    const stream = {
      getTracks: () => [track],
      getVideoTracks: () => [track],
      getAudioTracks: () => [],
      removeTrack: vi.fn(),
    } as unknown as MediaStream;
    stubNavigator(vi.fn().mockResolvedValue(stream));

    const controller = new TrackingController();
    wireLandmarkerReady(controller);
    silenceFrames(controller);

    await controller.start(mockVideo());
    expect(controller.getSnapshot().state).toBe("tracking");

    await controller.stop();

    expect(controller.getSnapshot().state).toBe("idle");
    expect(controller.getSnapshot().error).toBeNull();
    expect(track.stop).toHaveBeenCalled();
    await controller.dispose();
  });

  it("restarts cleanly after an unexpected disconnect", async () => {
    const track1 = createMockTrack();
    const track2 = createMockTrack();
    const stream1 = {
      getTracks: () => [track1],
      getVideoTracks: () => [track1],
      getAudioTracks: () => [],
      removeTrack: vi.fn(),
    } as unknown as MediaStream;
    const stream2 = {
      getTracks: () => [track2],
      getVideoTracks: () => [track2],
      getAudioTracks: () => [],
      removeTrack: vi.fn(),
    } as unknown as MediaStream;

    const gum = vi
      .fn()
      .mockResolvedValueOnce(stream1)
      .mockResolvedValueOnce(stream2);
    stubNavigator(gum);

    const controller = new TrackingController();
    wireLandmarkerReady(controller);
    silenceFrames(controller);

    const video = mockVideo();
    await controller.start(video);
    expect(controller.getSnapshot().state).toBe("tracking");

    track1.emitEnded();
    await flush();
    expect(controller.getSnapshot().state).toBe("device_error");

    await controller.start(video);
    expect(controller.getSnapshot().state).toBe("tracking");
    expect(controller.getSnapshot().error).toBeNull();
    expect(gum).toHaveBeenCalledTimes(2);

    await controller.dispose();
  });
});

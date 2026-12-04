import { afterEach, describe, expect, it, vi } from "vitest";
import { CameraService } from "./cameraService";

type MockTrack = MediaStreamTrack & {
  readyState: MediaStreamTrackState;
  emitEnded: () => void;
};

function mockTrack(readyState: MediaStreamTrackState = "live"): MockTrack {
  const listeners = new Map<string, Set<EventListener>>();
  const track = {
    kind: "video",
    readyState,
    stop: vi.fn(() => {
      track.readyState = "ended";
      // Browsers also fire `ended` when stop() is called.
      for (const fn of [...(listeners.get("ended") ?? [])]) {
        (fn as EventListener)(new Event("ended"));
      }
    }),
    getSettings: () => ({ width: 640, height: 360, deviceId: "cam-1" }),
    addEventListener: vi.fn((type: string, fn: EventListener) => {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(fn);
    }),
    removeEventListener: vi.fn((type: string, fn: EventListener) => {
      listeners.get(type)?.delete(fn);
    }),
    emitEnded: () => {
      track.readyState = "ended";
      for (const fn of [...(listeners.get("ended") ?? [])]) {
        (fn as EventListener)(new Event("ended"));
      }
    },
  };
  return track as unknown as MockTrack;
}

function mockStream(tracks: MediaStreamTrack[]) {
  return {
    getTracks: () => tracks,
    getVideoTracks: () => tracks.filter((t) => t.kind === "video"),
    getAudioTracks: () => tracks.filter((t) => t.kind === "audio"),
    removeTrack: vi.fn(),
  } as unknown as MediaStream;
}

function stubMedia(stream: MediaStream) {
  vi.stubGlobal("navigator", {
    mediaDevices: {
      getUserMedia: vi.fn().mockResolvedValue(stream),
      enumerateDevices: vi.fn().mockResolvedValue([
        { kind: "videoinput", deviceId: "cam-1", label: "FaceCam" },
      ]),
    },
  });
}

function mockVideo(): HTMLVideoElement {
  return {
    srcObject: null as MediaStream | null,
    muted: false,
    playsInline: false,
    videoWidth: 640,
    videoHeight: 360,
    play: vi.fn().mockResolvedValue(undefined),
    pause: vi.fn(),
  } as unknown as HTMLVideoElement;
}

describe("CameraService", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("requests video only and cleans up on stop", async () => {
    const track = mockTrack();
    const stream = mockStream([track]);
    stubMedia(stream);

    const video = mockVideo();
    const camera = new CameraService();
    const size = await camera.start(video, { deviceId: "cam-1" });
    expect(size.width).toBe(640);
    expect(size.height).toBe(360);
    expect(navigator.mediaDevices.getUserMedia).toHaveBeenCalledWith(
      expect.objectContaining({ audio: false }),
    );
    expect(video.srcObject).toBe(stream);

    await camera.stop();
    expect(track.stop).toHaveBeenCalled();
    expect(video.srcObject).toBeNull();
  });

  it("maps permission denial to permission_denied", async () => {
    vi.stubGlobal("navigator", {
      mediaDevices: {
        getUserMedia: vi
          .fn()
          .mockRejectedValue(Object.assign(new Error("denied"), { name: "NotAllowedError" })),
      },
    });
    const video = mockVideo();
    const camera = new CameraService();
    await expect(camera.start(video)).rejects.toMatchObject({ name: "permission_denied" });
  });

  it("releases late streams when start is cancelled mid getUserMedia", async () => {
    const track = mockTrack();
    const stream = mockStream([track]);
    let resolveGum!: (s: MediaStream) => void;
    const gumPromise = new Promise<MediaStream>((resolve) => {
      resolveGum = resolve;
    });
    vi.stubGlobal("navigator", {
      mediaDevices: {
        getUserMedia: vi.fn().mockReturnValue(gumPromise),
      },
    });

    const video = mockVideo();
    const camera = new CameraService();
    const startPromise = camera.start(video);
    await camera.stop();
    resolveGum(stream);
    await expect(startPromise).rejects.toMatchObject({ name: "cancelled" });
    expect(track.stop).toHaveBeenCalled();
    expect(camera.getStream()).toBeNull();
  });

  it("lists videoinput devices only", async () => {
    vi.stubGlobal("navigator", {
      mediaDevices: {
        enumerateDevices: vi.fn().mockResolvedValue([
          { kind: "audioinput", deviceId: "mic", label: "Mic" },
          { kind: "videoinput", deviceId: "cam", label: "Cam" },
        ]),
      },
    });
    const camera = new CameraService();
    await expect(camera.listDevices()).resolves.toEqual([
      { deviceId: "cam", label: "Cam" },
    ]);
  });

  it("notifies onTrackEnded when the video track ends without a stop", async () => {
    const track = mockTrack();
    const stream = mockStream([track]);
    stubMedia(stream);
    const onTrackEnded = vi.fn();
    const camera = new CameraService();
    const { epoch } = await camera.start(mockVideo(), { onTrackEnded });

    expect(track.addEventListener).toHaveBeenCalledWith("ended", expect.any(Function));
    track.emitEnded();

    expect(onTrackEnded).toHaveBeenCalledTimes(1);
    expect(onTrackEnded).toHaveBeenCalledWith({ epoch });
  });

  it("does not notify onTrackEnded for intentional stop", async () => {
    const track = mockTrack();
    const stream = mockStream([track]);
    stubMedia(stream);
    const onTrackEnded = vi.fn();
    const camera = new CameraService();
    await camera.start(mockVideo(), { onTrackEnded });

    await camera.stop();

    expect(track.stop).toHaveBeenCalled();
    expect(onTrackEnded).not.toHaveBeenCalled();
  });
});

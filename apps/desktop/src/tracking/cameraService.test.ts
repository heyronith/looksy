import { afterEach, describe, expect, it, vi } from "vitest";
import { CameraService } from "./cameraService";

function mockTrack(readyState: MediaStreamTrackState = "live") {
  return {
    kind: "video",
    readyState,
    stop: vi.fn(),
    getSettings: () => ({ width: 640, height: 360, deviceId: "cam-1" }),
    addEventListener: vi.fn(),
  } as unknown as MediaStreamTrack;
}

function mockStream(tracks: MediaStreamTrack[]) {
  return {
    getTracks: () => tracks,
    getVideoTracks: () => tracks.filter((t) => t.kind === "video"),
    getAudioTracks: () => tracks.filter((t) => t.kind === "audio"),
    removeTrack: vi.fn(),
  } as unknown as MediaStream;
}

describe("CameraService", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("requests video only and cleans up on stop", async () => {
    const track = mockTrack();
    const stream = mockStream([track]);
    const getUserMedia = vi.fn().mockResolvedValue(stream);
    vi.stubGlobal("navigator", {
      mediaDevices: {
        getUserMedia,
        enumerateDevices: vi.fn().mockResolvedValue([
          { kind: "videoinput", deviceId: "cam-1", label: "FaceCam" },
        ]),
      },
    });

    const video = {
      srcObject: null as MediaStream | null,
      muted: false,
      playsInline: false,
      videoWidth: 640,
      videoHeight: 360,
      play: vi.fn().mockResolvedValue(undefined),
      pause: vi.fn(),
    } as unknown as HTMLVideoElement;

    const camera = new CameraService();
    const size = await camera.start(video, { deviceId: "cam-1" });
    expect(size.width).toBe(640);
    expect(size.height).toBe(360);
    expect(getUserMedia).toHaveBeenCalledWith(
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
    const video = {
      play: vi.fn(),
      pause: vi.fn(),
      srcObject: null,
    } as unknown as HTMLVideoElement;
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

    const video = {
      srcObject: null as MediaStream | null,
      muted: false,
      playsInline: false,
      videoWidth: 640,
      videoHeight: 360,
      play: vi.fn().mockResolvedValue(undefined),
      pause: vi.fn(),
    } as unknown as HTMLVideoElement;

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
});

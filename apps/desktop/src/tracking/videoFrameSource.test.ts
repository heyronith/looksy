import { describe, expect, it, vi } from "vitest";
import { VideoFrameSource } from "./videoFrameSource";

describe("VideoFrameSource", () => {
  it("ignores duplicate presentedFrames and counts unique deliveries", () => {
    const source = new VideoFrameSource();
    const ticks: number[] = [];
    const video = {
      currentTime: 0,
    } as unknown as HTMLVideoElement;

    let cb:
      | ((now: number, meta: { mediaTime: number; presentedFrames: number }) => void)
      | null = null;
    (
      video as unknown as {
        requestVideoFrameCallback: (
          fn: (now: number, meta: { mediaTime: number; presentedFrames: number }) => void,
        ) => number;
      }
    ).requestVideoFrameCallback = (fn) => {
      cb = fn;
      return 1;
    };
    (
      video as unknown as { cancelVideoFrameCallback: (id: number) => void }
    ).cancelVideoFrameCallback = vi.fn();

    source.start(video, (t) => ticks.push(t.presentedFrames ?? -1));
    expect(cb).toBeTruthy();
    cb!(0, { mediaTime: 0.1, presentedFrames: 1 });
    cb!(16, { mediaTime: 0.1, presentedFrames: 1 }); // duplicate — ignored
    cb!(33, { mediaTime: 0.13, presentedFrames: 2 });
    expect(ticks).toEqual([1, 2]);
    expect(source.getCameraFps(performance.now())).toBe(2);
    source.stop();
  });

  it("fallback currentTime path ignores unchanged times", () => {
    vi.useFakeTimers();
    const source = new VideoFrameSource();
    const ticks: number[] = [];
    const video = { currentTime: 0 } as unknown as HTMLVideoElement;

    source.start(video, (t) => ticks.push(t.mediaTime));
    // First poll with 0 is ignored until playback advances.
    vi.advanceTimersByTime(20);
    (video as { currentTime: number }).currentTime = 0.04;
    vi.advanceTimersByTime(20);
    (video as { currentTime: number }).currentTime = 0.04;
    vi.advanceTimersByTime(20);
    (video as { currentTime: number }).currentTime = 0.08;
    vi.advanceTimersByTime(20);
    expect(ticks).toEqual([0.04, 0.08]);
    source.stop();
    vi.useRealTimers();
  });
});

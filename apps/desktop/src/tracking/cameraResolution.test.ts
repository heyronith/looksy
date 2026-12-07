import { describe, expect, it, vi } from "vitest";
import {
  GLANCE_LAB_CAMERA_FALLBACK,
  GLANCE_LAB_CAMERA_PRIMARY,
  preferCameraResolution,
} from "./cameraResolution";

describe("glance lab camera resolution (05.5)", () => {
  it("requests 1920×1080 then falls back to 1280×720", async () => {
    const applyConstraints = vi
      .fn()
      .mockRejectedValueOnce(new Error("unsupported"))
      .mockResolvedValueOnce(undefined);
    const track = {
      readyState: "live",
      applyConstraints,
      getSettings: () => ({
        width: GLANCE_LAB_CAMERA_FALLBACK.width,
        height: GLANCE_LAB_CAMERA_FALLBACK.height,
      }),
    } as unknown as MediaStreamTrack;

    const logs: string[] = [];
    const res = await preferCameraResolution(track, {
      log: (m) => logs.push(m),
    });
    expect(applyConstraints).toHaveBeenCalledTimes(2);
    expect(applyConstraints.mock.calls[0]![0]).toEqual({
      width: { ideal: GLANCE_LAB_CAMERA_PRIMARY.width },
      height: { ideal: GLANCE_LAB_CAMERA_PRIMARY.height },
      frameRate: { ideal: 30, min: 24 },
    });
    expect(applyConstraints.mock.calls[1]![0]).toEqual({
      width: { ideal: GLANCE_LAB_CAMERA_FALLBACK.width },
      height: { ideal: GLANCE_LAB_CAMERA_FALLBACK.height },
      frameRate: { ideal: 30, min: 24 },
    });
    expect(res).toEqual({
      ...GLANCE_LAB_CAMERA_FALLBACK,
      frameRate: null,
    });
    expect(logs.some((l) => l.includes("1280×720"))).toBe(true);
    expect(logs.some((l) => l.includes("camera resolution"))).toBe(true);
  });
});

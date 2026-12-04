import { describe, expect, it, vi } from "vitest";
import { TrackingController } from "./trackingController";

describe("TrackingController state machine", () => {
  it("starts idle and returns to idle after stop without camera", async () => {
    const controller = new TrackingController();
    expect(controller.getSnapshot().state).toBe("idle");

    vi.stubGlobal("navigator", {
      mediaDevices: undefined,
    });

    const video = {
      readyState: 0,
      videoWidth: 0,
      videoHeight: 0,
      srcObject: null,
      muted: false,
      playsInline: false,
      play: vi.fn(),
      pause: vi.fn(),
    } as unknown as HTMLVideoElement;

    await controller.start(video);
    const afterStart = controller.getSnapshot().state;
    expect(["device_error", "model_error", "permission_denied"]).toContain(afterStart);

    await controller.stop();
    expect(controller.getSnapshot().state).toBe("idle");
    expect(controller.getSnapshot().features).toBeNull();
    await controller.dispose();
    vi.unstubAllGlobals();
  });
});

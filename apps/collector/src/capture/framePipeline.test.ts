import { describe, expect, it, vi } from "vitest";
import { FramePipeline } from "./framePipeline";
import { StageTimingTracker } from "./stageTimings";
import { SessionStore, type FrameJsonlRow } from "../storage/sessionStore";
import type { CropEncodeClient, JpegCropBundle } from "./encodeClient";

function row(frameIndex: number, tPerfMs: number): FrameJsonlRow {
  return {
    frameIndex,
    tPerfMs,
    mediaTime: frameIndex * 0.033,
    captureTime: null,
    expectedDisplayTime: tPerfMs,
    dropped: false,
    landmarkIndex: frameIndex,
    eyeLeftPath: `f${String(frameIndex).padStart(6, "0")}_eye_left.jpg`,
    eyeRightPath: `f${String(frameIndex).padStart(6, "0")}_eye_right.jpg`,
    facePath: `f${String(frameIndex).padStart(6, "0")}_face.jpg`,
    transforms: {
      eyeLeft: {
        sourceWidth: 64,
        sourceHeight: 32,
        offsetX: 0,
        offsetY: 0,
        cropWidth: 64,
        cropHeight: 32,
        outWidth: 64,
        outHeight: 32,
        kind: "eye_left",
      },
      eyeRight: {
        sourceWidth: 64,
        sourceHeight: 32,
        offsetX: 0,
        offsetY: 0,
        cropWidth: 64,
        cropHeight: 32,
        outWidth: 64,
        outHeight: 32,
        kind: "eye_right",
      },
      face: {
        sourceWidth: 224,
        sourceHeight: 224,
        offsetX: 0,
        offsetY: 0,
        cropWidth: 224,
        cropHeight: 224,
        outWidth: 224,
        outHeight: 224,
        kind: "face",
      },
    },
    facialMatrix4x4: null,
    yawDeg: null,
    pitchDeg: null,
    rollDeg: null,
    faceCentreNormX: 0.5,
    faceCentreNormY: 0.45,
    faceSizeNorm: 0.3,
    irisDiameterPx: 20,
    distanceMm: 550,
    eyeBrightness: null,
    eyeContrast: null,
    phase: "guided",
    wordId: `w-${frameIndex}`,
    highlightKey: null,
    highlightPaintPerfMs: null,
    spaceEvent: false,
    rEvent: false,
    practice: false,
  };
}

function tinyImage(w = 8, h = 8): ImageData {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = 120;
    data[i + 1] = 100;
    data[i + 2] = 80;
    data[i + 3] = 255;
  }
  return new ImageData(data, w, h);
}

describe("FramePipeline ordered writes (06.0b)", () => {
  it("writes frames in frameIndex order even when encode finishes out of order", async () => {
    const store = new SessionStore("pipe", 1);
    await store.init();
    const appendOrder: number[] = [];
    const realAppend = store.appendFrame.bind(store);
    vi.spyOn(store, "appendFrame").mockImplementation(async (r, lm, crops) => {
      appendOrder.push(r.frameIndex);
      return realAppend(r, lm, crops);
    });

    // Delays: frame 0 slowest, then 2, then 1 — finish order 1,2,0 but write 0,1,2.
    const delays = new Map<number, number>([
      [0, 40],
      [1, 5],
      [2, 15],
    ]);

    const encoder = {
      encodeBitmaps: vi.fn(),
      encode: vi.fn(async (frameIndex: number) => {
        await new Promise((r) => setTimeout(r, delays.get(frameIndex) ?? 0));
        const bundle: JpegCropBundle = {
          frameIndex,
          eyeLeft: new Uint8Array([1]),
          eyeRight: new Uint8Array([2]),
          face: new Uint8Array([3]),
          eyeBrightness: 60,
          eyeContrast: 20,
        };
        return bundle;
      }),
      dispose: vi.fn(),
    } as unknown as CropEncodeClient;

    const timings = new StageTimingTracker();
    const pipe = new FramePipeline({ store, encoder, timings });
    const img = tinyImage();
    const landmarks = Array.from({ length: 478 }, () => ({
      x: 0.5,
      y: 0.5,
      z: 0,
    }));

    for (let i = 0; i < 3; i++) {
      expect(
        pipe.tryEnqueue({
          frameIndex: i,
          row: row(i, 1000 + i * 33),
          landmarks,
          eyeLeft: null,
          eyeRight: null,
          face: null,
          eyeLeftData: img,
          eyeRightData: img,
          faceData: img,
          drawMs: 1,
          detectMs: 2,
          cropMs: 3,
        }),
      ).toBe(true);
    }

    await pipe.drain();
    expect(appendOrder).toEqual([0, 1, 2]);
    expect(store.frameCount).toBe(3);
    expect(store.getFrames().map((f) => f.frameIndex)).toEqual([0, 1, 2]);
    expect(store.getFrames().map((f) => f.tPerfMs)).toEqual([1000, 1033, 1066]);
    pipe.close();
  });
});

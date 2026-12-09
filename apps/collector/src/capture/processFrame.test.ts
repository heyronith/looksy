import { describe, expect, it, vi } from "vitest";
import {
  FRAME_SCHEMA_KEYS,
  processCollectorFrame,
} from "./processFrame";
import { SessionStore } from "../storage/sessionStore";
import { CropEncodeClient } from "./encodeClient";
import type { FaceFeaturesV1 } from "../tracking/types";

function syntheticLandmarks(): FaceFeaturesV1["face_landmarks"] {
  const out: FaceFeaturesV1["face_landmarks"] = [];
  for (let i = 0; i < 478; i++) {
    out.push({ x: 0.4 + (i % 10) * 0.01, y: 0.4 + (i % 7) * 0.01, z: 0 });
  }
  out[4] = { x: 0.5, y: 0.45, z: 0 };
  out[103] = { x: 0.32, y: 0.28, z: 0 };
  out[150] = { x: 0.3, y: 0.72, z: 0 };
  out[332] = { x: 0.68, y: 0.28, z: 0 };
  out[379] = { x: 0.7, y: 0.72, z: 0 };
  out[151] = { x: 0.5, y: 0.32, z: 0 };
  out[195] = { x: 0.5, y: 0.55, z: 0 };
  return out;
}

describe("live processCollectorFrame → appendFrame schema (06.0a)", () => {
  it("calls appendFrame with every schema field via mocked detector", async () => {
    const store = new SessionStore("test", 1);
    await store.init();
    const appendSpy = vi.spyOn(store, "appendFrame");
    const encoder = new CropEncodeClient();
    const landmarks = syntheticLandmarks();
    const features: FaceFeaturesV1 = {
      schema_version: 1,
      timestamp_ms: 1,
      face_landmarks: landmarks,
      left_eye: [],
      right_eye: [],
      left_iris: [
        { x: 0.42, y: 0.44 },
        { x: 0.45, y: 0.44 },
      ],
      right_iris: [
        { x: 0.55, y: 0.44 },
        { x: 0.58, y: 0.44 },
      ],
      left_eye_openness: 1,
      right_eye_openness: 1,
      head_pose: { yaw: 1, pitch: -0.5, roll: 0.2 },
      face_confidence: null,
    };

    const detect = vi.fn(() => ({
      features,
      result: {
        faceLandmarks: [landmarks],
        facialTransformationMatrixes: [
          {
            rows: 4,
            columns: 4,
            data: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -550, 1],
          },
        ],
      } as never,
    }));

    const full = new ImageData(320, 240);
    for (let i = 0; i < full.data.length; i += 4) {
      full.data[i] = 120;
      full.data[i + 1] = 110;
      full.data[i + 2] = 100;
      full.data[i + 3] = 255;
    }
    const detectCanvas = {
      width: 160,
      height: 120,
    } as OffscreenCanvas;

    const out = await processCollectorFrame({
      fullFrame: full,
      detectCanvas,
      detect,
      encoder,
      store,
      tag: {
        phase: "guided",
        wordId: "s1-g-cat-1",
        highlightKey: "c",
        highlightPaintPerfMs: 12.5,
        spaceEvent: false,
        rEvent: false,
        practice: true,
        dotIndex: null,
        dotTargetNormX: null,
        dotTargetNormY: null,
        dotTargetPxX: null,
        dotTargetPxY: null,
        dotTargetMmX: null,
        dotTargetMmY: null,
        dotPhase: null,
        dotPaintPerfMs: null,
      },
      tPerfMs: 1000,
      videoMeta: {
        mediaTime: 1.0,
        captureTime: 0.99,
        expectedDisplayTime: 1001,
      },
      frameWidthPx: 320,
      distanceMm: 550,
      prevIntervalMedianMs: 33,
      lastIntervalMs: 34,
    });

    expect(detect).toHaveBeenCalled();
    expect(appendSpy).toHaveBeenCalledTimes(1);
    const row = appendSpy.mock.calls[0]![0]!;
    for (const k of FRAME_SCHEMA_KEYS) {
      expect(row).toHaveProperty(k);
    }
    expect(row.phase).toBe("guided");
    expect(row.wordId).toBe("s1-g-cat-1");
    expect(row.practice).toBe(true);
    expect(row.facialMatrix4x4).toHaveLength(16);
    expect(row.transforms.eyeLeft.sourceWidth).toBe(320);
    expect(row.transforms.face.sourceHeight).toBe(240);
    expect(out.facePresent).toBe(true);
    expect(store.frameCount).toBe(1);
    encoder.dispose();
  });
});

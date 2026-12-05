import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as tf from "@tensorflow/tfjs";
import {
  buildCalibSupportBatch,
  disposeCalibSupportBatch,
  type CalibSupportX,
} from "./adaptSupportBatch";

function makeSupportSample(batch = 1): {
  supportX: CalibSupportX;
  supportY: tf.Tensor;
} {
  return {
    supportX: {
      eyePatches: tf.ones([batch, 2, 2, 3]),
      headVectors: tf.ones([batch, 3]),
      faceOrigins3D: tf.ones([batch, 3]),
    },
    supportY: tf.zeros([batch, 2]),
  };
}

describe("adaptSupportBatch dispose safety", () => {
  beforeAll(async () => {
    await tf.setBackend("cpu");
    await tf.ready();
  });

  afterAll(() => {
    tf.disposeVariables();
  });

  it("keeps stored calibData tensors alive across two adapt-style cycles", () => {
    const calibSupportX: CalibSupportX[] = [];
    const calibSupportY: tf.Tensor[] = [];

    // Cycle 1 — single sample aliases stored tensors (must not dispose).
    const s1 = makeSupportSample(1);
    calibSupportX.push(s1.supportX);
    calibSupportY.push(s1.supportY);
    const batch1 = buildCalibSupportBatch(calibSupportX, calibSupportY);
    expect(batch1.createdByConcat).toBe(false);
    disposeCalibSupportBatch(batch1);
    expect(s1.supportX.eyePatches.isDisposed).toBe(false);
    expect(s1.supportY.isDisposed).toBe(false);

    // Cycle 2 — concat allocates new tensors; stored samples stay live.
    const s2 = makeSupportSample(1);
    calibSupportX.push(s2.supportX);
    calibSupportY.push(s2.supportY);
    const batch2 = buildCalibSupportBatch(calibSupportX, calibSupportY);
    expect(batch2.createdByConcat).toBe(true);
    expect(batch2.tfEyePatches.shape[0]).toBe(2);
    disposeCalibSupportBatch(batch2);

    expect(s1.supportX.eyePatches.isDisposed).toBe(false);
    expect(s1.supportX.headVectors.isDisposed).toBe(false);
    expect(s1.supportX.faceOrigins3D.isDisposed).toBe(false);
    expect(s1.supportY.isDisposed).toBe(false);
    expect(s2.supportX.eyePatches.isDisposed).toBe(false);
    expect(s2.supportY.isDisposed).toBe(false);

    // A third concat over stored tensors must still succeed.
    const batch3 = buildCalibSupportBatch(calibSupportX, calibSupportY);
    expect(batch3.createdByConcat).toBe(true);
    expect(batch3.tfEyePatches.shape[0]).toBe(2);
    disposeCalibSupportBatch(batch3);

    for (const s of calibSupportX) {
      tf.dispose([s.eyePatches, s.headVectors, s.faceOrigins3D]);
    }
    for (const y of calibSupportY) tf.dispose(y);
  });
});

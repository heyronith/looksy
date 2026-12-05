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

  it("20 tidy steps + 9 adapt cycles do not grow numTensors unboundedly", () => {
    const maxPoints = 9;
    const calibSupportX: CalibSupportX[] = [];
    const calibSupportY: tf.Tensor[] = [];

    const prune = () => {
      if (calibSupportX.length <= maxPoints) return;
      const drop = calibSupportX.length - maxPoints;
      const droppedX = calibSupportX.splice(0, drop);
      const droppedY = calibSupportY.splice(0, drop);
      for (const s of droppedX) {
        tf.dispose([s.eyePatches, s.headVectors, s.faceOrigins3D]);
      }
      for (const y of droppedY) tf.dispose(y);
    };

    // Warmup + baseline after any tfjs bookkeeping tensors settle.
    tf.tidy(() => {
      tf.ones([2, 2, 3]).mean();
    });
    const baseline = tf.memory().numTensors;

    // 20 simulated per-frame forward passes (must not leak).
    for (let i = 0; i < 20; i += 1) {
      tf.tidy(() => {
        const patch = tf.ones([1, 2, 2, 3]);
        const head = tf.ones([1, 3]);
        const origin = tf.ones([1, 3]);
        // Do not return — tidy keeps returned tensors alive.
        patch.mean().add(head.mean()).add(origin.mean());
      });
    }
    expect(tf.memory().numTensors).toBeLessThanOrEqual(baseline + 2);

    // 9 adapt-style cycles with concat dispose + prune beyond maxPoints.
    for (let i = 0; i < 9; i += 1) {
      prune();
      const sample = makeSupportSample(5);
      calibSupportX.push(sample.supportX);
      calibSupportY.push(sample.supportY);
      const batch = buildCalibSupportBatch(calibSupportX, calibSupportY);
      tf.tidy(() => {
        const pred = tf.zeros([batch.tfEyePatches.shape[0]!, 2]);
        tf.losses.meanSquaredError(batch.tfSupportY, pred).asScalar();
      });
      disposeCalibSupportBatch(batch);
    }

    const afterNine = tf.memory().numTensors;
    // 9 samples × (3 X tensors + 1 Y) = 36 stored tensors above baseline, plus slack.
    expect(afterNine - baseline).toBeLessThanOrEqual(36 + 8);

    // Extra cycles beyond maxPoints must plateau (prune disposes oldest).
    for (let i = 0; i < 11; i += 1) {
      prune();
      const sample = makeSupportSample(5);
      calibSupportX.push(sample.supportX);
      calibSupportY.push(sample.supportY);
      prune();
      const batch = buildCalibSupportBatch(calibSupportX, calibSupportY);
      tf.tidy(() => {
        const pred = tf.zeros([batch.tfEyePatches.shape[0]!, 2]);
        tf.losses.meanSquaredError(batch.tfSupportY, pred).asScalar();
      });
      disposeCalibSupportBatch(batch);
    }
    expect(tf.memory().numTensors).toBeLessThanOrEqual(afterNine + 8);

    for (const s of calibSupportX) {
      tf.dispose([s.eyePatches, s.headVectors, s.faceOrigins3D]);
    }
    for (const y of calibSupportY) tf.dispose(y);
  });
});

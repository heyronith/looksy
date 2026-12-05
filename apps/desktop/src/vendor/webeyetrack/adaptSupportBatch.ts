import * as tf from "@tensorflow/tfjs";

/** One calibration support sample stored in calibData. */
export type CalibSupportX = {
  eyePatches: tf.Tensor;
  headVectors: tf.Tensor;
  faceOrigins3D: tf.Tensor;
};

export type CalibSupportBatch = {
  tfEyePatches: tf.Tensor;
  tfHeadVectors: tf.Tensor;
  tfFaceOrigins3D: tf.Tensor;
  tfSupportY: tf.Tensor;
  /**
   * True when the four tensors were allocated by tf.concat in this call and
   * must be disposed afterward. False when they alias stored calibData tensors.
   */
  createdByConcat: boolean;
};

/**
 * Build the batched tensors used by adapt().
 * When only one support sample exists, returns aliases of the stored tensors
 * (do not dispose). When multiple exist, concatenates copies and marks them
 * for disposal.
 */
export function buildCalibSupportBatch(
  supportXList: CalibSupportX[],
  supportYList: tf.Tensor[],
): CalibSupportBatch {
  if (supportXList.length === 0 || supportYList.length === 0) {
    throw new Error("buildCalibSupportBatch requires at least one support sample");
  }
  if (supportXList.length > 1) {
    return {
      tfEyePatches: tf.concat(
        supportXList.map((s) => s.eyePatches),
        0,
      ),
      tfHeadVectors: tf.concat(
        supportXList.map((s) => s.headVectors),
        0,
      ),
      tfFaceOrigins3D: tf.concat(
        supportXList.map((s) => s.faceOrigins3D),
        0,
      ),
      tfSupportY: tf.concat(supportYList, 0),
      createdByConcat: true,
    };
  }
  const s0 = supportXList[0]!;
  return {
    tfEyePatches: s0.eyePatches,
    tfHeadVectors: s0.headVectors,
    tfFaceOrigins3D: s0.faceOrigins3D,
    tfSupportY: supportYList[0]!,
    createdByConcat: false,
  };
}

/** Dispose concat-allocated batch tensors only — never stored calibData tensors. */
export function disposeCalibSupportBatch(batch: CalibSupportBatch): void {
  if (!batch.createdByConcat) return;
  tf.dispose([
    batch.tfEyePatches,
    batch.tfHeadVectors,
    batch.tfFaceOrigins3D,
    batch.tfSupportY,
  ]);
}

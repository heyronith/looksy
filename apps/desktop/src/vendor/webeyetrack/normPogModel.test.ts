import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as tf from "@tensorflow/tfjs";
import { applyAffineMatrix } from "./utils/mathUtils";

describe("normPogModel vs normPogRaw", () => {
  beforeAll(async () => {
    await tf.setBackend("cpu");
    await tf.ready();
  });

  afterAll(() => {
    tf.disposeVariables();
  });

  it("differs from normPogRaw when an affine matrix is set", async () => {
    // Mirrors stepWithLandmarks: model = BlazeGaze out; raw = affine(model).
    const model = tf.tensor2d([[0.1, -0.2]]);
    const affine = tf.tensor2d(
      [
        [1, 0, 0.05],
        [0, 1, 0.1],
      ],
      [2, 3],
      "float32",
    );
    const raw = applyAffineMatrix(affine, model);
    const modelArr = (await model.array()) as number[][];
    const rawArr = (await raw.array()) as number[][];
    const normPogModel = modelArr[0]!;
    const normPogRaw = rawArr[0]!;
    expect(normPogRaw[0]).toBeCloseTo(normPogModel[0]! + 0.05, 5);
    expect(normPogRaw[1]).toBeCloseTo(normPogModel[1]! + 0.1, 5);
    expect(normPogModel[0]).not.toBeCloseTo(normPogRaw[0]!, 5);
    expect(normPogModel[1]).not.toBeCloseTo(normPogRaw[1]!, 5);
    tf.dispose([model, affine, raw]);
  });
});

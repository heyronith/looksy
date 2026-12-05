import * as tf from "@tensorflow/tfjs";

// TensorFlow.js LayersModel wrapper for BlazeGaze.

export default class BlazeGaze {
  private model: tf.LayersModel | null = null;

  async loadModel(modelPath = "/models/blazegaze/model.json"): Promise<void> {
    this.model = await tf.loadLayersModel(modelPath);
    this.model.getLayer("cnn_encoder").trainable = false;
  }

  predict(
    image: tf.Tensor,
    headVector: tf.Tensor,
    faceOrigin3d: tf.Tensor,
  ): tf.Tensor {
    if (!this.model) {
      throw new Error("Model not loaded. Call loadModel() first.");
    }
    const output = this.model.predict([
      image,
      headVector,
      faceOrigin3d,
    ]) as tf.Tensor | tf.Tensor[];
    return Array.isArray(output) ? output[0]! : output;
  }
}

import {
  FaceLandmarkerResult,
  NormalizedLandmark,
} from "@mediapipe/tasks-vision";
import * as tf from "@tensorflow/tfjs";
import { Matrix } from "ml-matrix";

import { Point, GazeResult } from "./types";
import BlazeGaze from "./BlazeGaze";
import {
  computeFaceOrigin3D,
  createIntrinsicsMatrix,
  createPerspectiveMatrix,
  translateMatrix,
  faceReconstruction,
  estimateFaceWidth,
  getHeadVector,
  obtainEyePatch,
  computeEAR,
  computeAffineMatrixML,
  applyAffineMatrix,
} from "./utils/mathUtils";
import { KalmanFilter2D } from "./utils/filter";
import {
  buildCalibSupportBatch,
  disposeCalibSupportBatch,
} from "./adaptSupportBatch";

interface SupportX {
  eyePatches: tf.Tensor;
  headVectors: tf.Tensor;
  faceOrigins3D: tf.Tensor;
}

function generateSupport(
  eyePatches: ImageData[],
  headVectors: number[][],
  faceOrigins3D: number[][],
  normPogs: number[][],
): { supportX: SupportX, supportY: tf.Tensor } {
  // tidy keeps the returned eyePatches tensor; intermediates (fromPixels/stack/div) dispose.
  const supportX: SupportX = {
    eyePatches: tf.tidy(() =>
      tf
        .stack(eyePatches.map((patch) => tf.browser.fromPixels(patch)), 0)
        .toFloat()
        .div(255),
    ),
    headVectors: tf.tensor(headVectors, [headVectors.length, 3], "float32"),
    faceOrigins3D: tf.tensor(
      faceOrigins3D,
      [faceOrigins3D.length, 3],
      "float32",
    ),
  };
  const supportY = tf.tensor(normPogs, [normPogs.length, 2], "float32");

  return { supportX, supportY };
}

export default class WebEyeTrack {
  private blazeGaze: BlazeGaze;
  private faceWidthComputed: boolean = false;
  private faceWidthCm: number = -1;
  private perspectiveMatrixSet: boolean = false;
  private perspectiveMatrix: Matrix = new Matrix(4, 4);
  private intrinsicsMatrixSet: boolean = false;
  private intrinsicsMatrix: Matrix = new Matrix(3, 3);
  private affineMatrix: tf.Tensor | null = null;
  private kalmanFilter: KalmanFilter2D;

  public loaded: boolean = false;
  public backend: "webgl" | "cpu" = "cpu";
  public latestGazeResult: GazeResult | null = null;
  public calibData: {
    supportX: SupportX[];
    supportY: tf.Tensor[];
    timestamps: number[];
    ptType: "calib"[];
  } = {
    supportX: [],
    supportY: [],
    timestamps: [],
    ptType: [],
  };

  public maxPoints: number = 5;

  constructor(maxPoints: number = 5) {
    this.blazeGaze = new BlazeGaze();
    this.kalmanFilter = new KalmanFilter2D();
    this.maxPoints = maxPoints;
  }

  async initialize(modelPath?: string): Promise<void> {
    try {
      await tf.setBackend("webgl");
      await tf.ready();
      this.backend = "webgl";
    } catch {
      await tf.setBackend("cpu");
      await tf.ready();
      this.backend = "cpu";
    }
    await this.blazeGaze.loadModel(modelPath);
    this.loaded = true;
  }

  pruneCalibData() {
    if (this.calibData.supportX.length <= this.maxPoints) return;
    const drop = this.calibData.supportX.length - this.maxPoints;
    const droppedX = this.calibData.supportX.slice(0, drop);
    const droppedY = this.calibData.supportY.slice(0, drop);
    for (const s of droppedX) {
      tf.dispose([s.eyePatches, s.headVectors, s.faceOrigins3D]);
    }
    for (const y of droppedY) {
      tf.dispose(y);
    }
    this.calibData.supportX = this.calibData.supportX.slice(-this.maxPoints);
    this.calibData.supportY = this.calibData.supportY.slice(-this.maxPoints);
    this.calibData.timestamps = this.calibData.timestamps.slice(-this.maxPoints);
    this.calibData.ptType = this.calibData.ptType.slice(-this.maxPoints);
  }

  /**
   * Optional crop geometry (Task 04.3a): `frame` may be an eye-region ImageData
   * while intrinsics / landmark→px use the full camera frame. Landmarks for
   * obtainEyePatch are converted into crop-local pixels via offset.
   */
  computeFaceOrigin3D(
    frameWidth: number,
    frameHeight: number,
    normFaceLandmarks: Point[],
    faceLandmarks: Point[],
    faceRT: Matrix,
  ): number[] {

    if (this.faceWidthComputed === false) {
      this.faceWidthCm = estimateFaceWidth(faceLandmarks);
      this.faceWidthComputed = true;
    }
    const [metricTransform, metricFace] = faceReconstruction(
      this.perspectiveMatrix,
      normFaceLandmarks as [number, number][],
      faceRT,
      this.intrinsicsMatrix,
      this.faceWidthCm,
      frameWidth,
      frameHeight,
      this.latestGazeResult?.faceOrigin3D?.[2] ?? 60
    );
    void metricTransform;
    const faceOrigin3D = computeFaceOrigin3D(
      metricFace
    );
    return faceOrigin3D;
  }

  prepareInput(
    frame: ImageData,
    result: FaceLandmarkerResult,
    geometry?: {
      fullWidth: number;
      fullHeight: number;
      offsetX: number;
      offsetY: number;
    },
  ):  [ImageData, number[], number[]] {

    const fullWidth = geometry?.fullWidth ?? frame.width;
    const fullHeight = geometry?.fullHeight ?? frame.height;
    const offsetX = geometry?.offsetX ?? 0;
    const offsetY = geometry?.offsetY ?? 0;

    if (!this.perspectiveMatrixSet) {
      const aspectRatio = fullWidth / fullHeight;
      this.perspectiveMatrix = createPerspectiveMatrix(aspectRatio);
      this.perspectiveMatrixSet = true;
    }

    if (!this.intrinsicsMatrixSet) {
      // Use full-frame size even when `frame` is a crop (Looksy 04.3a).
      this.intrinsicsMatrix = createIntrinsicsMatrix(fullWidth, fullHeight);
      this.intrinsicsMatrixSet = true;
    }

    const landmarks = result.faceLandmarks[0];
    // Full-frame pixel coords (for face-width / 3D); crop-local for eye-patch sampling.
    const landmarks2dFull: Point[] = landmarks.map((landmark: NormalizedLandmark) => {
      return [
        Math.floor(landmark.x * fullWidth),
        Math.floor(landmark.y * fullHeight),
      ];
    });
    const landmarks2dCrop: Point[] = landmarks2dFull.map(([x, y]) => [
      x - offsetX,
      y - offsetY,
    ]);

    const faceRT = translateMatrix(result.facialTransformationMatrixes[0]);

    const eyePatch = obtainEyePatch(
      frame,
      landmarks2dCrop,
    );

    const face_origin_3d = this.computeFaceOrigin3D(
      fullWidth,
      fullHeight,
      landmarks.map((l: NormalizedLandmark) => [l.x, l.y]),
      landmarks2dFull,
      faceRT
    )

    const head_vector = getHeadVector(
      faceRT
    );

    return [
      eyePatch,
      head_vector,
      face_origin_3d
    ];
  }

  async adapt(
    eyePatches: ImageData[],
    headVectors: number[][],
    faceOrigins3D: number[][],
    normPogs: number[][],
    stepsInner: number = 1,
    innerLR: number = 1e-5,
    ptType: "calib" = "calib",
  ): Promise<void> {
    this.pruneCalibData();

    // Upstream order: Adam optimizer, then generateSupport / push, then affine, then inner steps.
    const opt = tf.train.adam(innerLR, 0.85, 0.9, 1e-8);
    const { supportX, supportY } = generateSupport(
      eyePatches,
      headVectors,
      faceOrigins3D,
      normPogs,
    );

    this.calibData.supportX.push(supportX);
    this.calibData.supportY.push(supportY);
    this.calibData.timestamps.push(Date.now());
    this.calibData.ptType.push(ptType);

    const batch = buildCalibSupportBatch(
      this.calibData.supportX,
      this.calibData.supportY,
    );
    const { tfEyePatches, tfHeadVectors, tfFaceOrigins3D, tfSupportY } = batch;

    try {
      // Affine fit first (upstream: only when batch size > 3).
      if (tfEyePatches.shape[0]! > 3) {
        const supportPreds = tf.tidy(() => {
          return this.blazeGaze.predict(
            tfEyePatches,
            tfHeadVectors,
            tfFaceOrigins3D,
          );
        });
        const [supportPredsNumber, supportYNumber] = await Promise.all([
          supportPreds.array() as Promise<number[][]>,
          tfSupportY.array() as Promise<number[][]>,
        ]);
        tf.dispose(supportPreds);
        const affineMatrixML = computeAffineMatrixML(
          supportPredsNumber,
          supportYNumber,
        );
        if (this.affineMatrix) {
          tf.dispose(this.affineMatrix);
        }
        this.affineMatrix = tf.tensor2d(affineMatrixML, [2, 3], "float32");
      }

      // Inner fine-tuning loop (upstream defaults: stepsInner=1, innerLR=1e-5).
      tf.tidy(() => {
        for (let i = 0; i < stepsInner; i++) {
          const { grads, value: loss } = tf.variableGrads(() => {
            const preds = this.blazeGaze.predict(
              tfEyePatches,
              tfHeadVectors,
              tfFaceOrigins3D,
            );
            const predsTransformed = this.affineMatrix
              ? applyAffineMatrix(this.affineMatrix, preds)
              : preds;
            const stepLoss = tf.losses.meanSquaredError(
              tfSupportY,
              predsTransformed,
            );
            return stepLoss.asScalar();
          });
          // Upstream applies grads via Adam; loss logging removed for offline spike.
          // @ts-expect-error tfjs Optimizer.applyGradients typing is incomplete
          opt.applyGradients(grads);
          void loss;
        }
      });
    } finally {
      opt.dispose();
      // Dispose only concat-allocated tensors — never calibData storage.
      disposeCalibSupportBatch(batch);
    }
  }

  async stepWithLandmarks(
    frame: ImageData,
    result: FaceLandmarkerResult | null,
    timestampMs: number,
    geometry?: {
      fullWidth: number;
      fullHeight: number;
      offsetX: number;
      offsetY: number;
    },
  ): Promise<GazeResult> {
    const tic1 = performance.now();
    const tic2 = performance.now();
    if (!result || !result.faceLandmarks || result.faceLandmarks.length === 0) {
      return {
        facialLandmarks: [],
        faceRt: {rows: 0, columns: 0, data: []}, // Placeholder for face transformation matrix
        faceBlendshapes: [],
        eyePatch: new ImageData(1, 1), // Placeholder for eye patch
        headVector: [0, 0, 0], // Placeholder for head vector
        faceOrigin3D: [0, 0, 0], // Placeholder for face
        metric_transform: {rows: 3, columns: 3, data: [1, 0, 0, 1, 0, 0, 1, 0, 0]}, // Placeholder for metric transform
        gazeState: 'closed', // Default to closed state if no landmarks
        normPog: [0, 0], // Placeholder for normalized point of gaze
        durations: {
          faceLandmarker: tic2 - tic1,
          prepareInput: 0,
          blazeGaze: 0,
          kalmanFilter: 0,
          total: 0
        },
        normPogModel: [0, 0],
        normPogRaw: [0, 0],
        timestamp: timestampMs,
      };
    }

    const [eyePatch, headVector, faceOrigin3D] = this.prepareInput(
      frame,
      result,
      geometry,
    );
    const tic3 = performance.now();

    let gaze_state: "open" | "closed" = "open";
    const leftEAR = computeEAR(result.faceLandmarks[0], "left");
    const rightEAR = computeEAR(result.faceLandmarks[0], "right");
    if ( leftEAR < 0.2 || rightEAR < 0.2) {
      gaze_state = "closed";
    }

    if (gaze_state === "closed") {
      return {
        facialLandmarks: result.faceLandmarks[0],
        faceRt: result.facialTransformationMatrixes[0],
        faceBlendshapes: result.faceBlendshapes,
        eyePatch: eyePatch,
        headVector: headVector,
        faceOrigin3D: faceOrigin3D,
        metric_transform: {rows: 3, columns: 3, data: [1, 0, 0, 1, 0, 0, 1, 0, 0]},
        gazeState: gaze_state,
        normPogModel: [0, 0],
        normPogRaw: [0, 0],
        normPog: [0, 0],
        durations: {
          faceLandmarker: tic2 - tic1,
          prepareInput: tic3 - tic2,
          blazeGaze: 0, // No BlazeGaze inference if eyes are closed
          kalmanFilter: 0, // No Kalman filter step if eyes are closed
          total: tic3 - tic1
        },
        timestamp: timestampMs,
      };
    }

    const [predModel, predRaw, tic4] = tf.tidy(() => {
      const inputTensor = tf.browser.fromPixels(eyePatch).toFloat().expandDims(0);
      const normalizedInputTensor = inputTensor.div(tf.scalar(255.0));
      const headVectorTensor = tf.tensor2d(headVector, [1, 3]);
      const faceOriginTensor = tf.tensor2d(faceOrigin3D, [1, 3]);
      const modelTensor = this.blazeGaze.predict(
        normalizedInputTensor,
        headVectorTensor,
        faceOriginTensor,
      );
      tf.dispose([inputTensor, normalizedInputTensor, headVectorTensor, faceOriginTensor]);
      const tic4 = performance.now();
      let rawTensor = modelTensor;
      if (this.affineMatrix) {
        rawTensor = applyAffineMatrix(this.affineMatrix, modelTensor);
      }
      if (!rawTensor || rawTensor.shape.length === 0) {
        throw new Error("BlazeGaze model did not return valid output");
      }
      return [modelTensor, rawTensor, tic4];
    });

    // Async reads (await .array()) — avoids dataSync / main-thread stalls in workers.
    const [normPogModel, normPogRaw] = (await Promise.all([
      predModel.array() as Promise<number[][]>,
      predRaw.array() as Promise<number[][]>,
    ])) as [number[][], number[][]];
    if (predModel === predRaw) {
      tf.dispose(predModel);
    } else {
      tf.dispose([predModel, predRaw]);
    }

    const kalmanOutput = this.kalmanFilter.step(normPogRaw[0]!);
    const tic5 = performance.now();

    kalmanOutput[0] = Math.max(-0.5, Math.min(0.5, kalmanOutput[0]));
    kalmanOutput[1] = Math.max(-0.5, Math.min(0.5, kalmanOutput[1]));

    const durations = {
      faceLandmarker: tic2 - tic1,
      prepareInput: tic3 - tic2,
      blazeGaze: tic4 - tic3,
      kalmanFilter: tic5 - tic4,
      total: tic5 - tic1
    };

    const gaze_result: GazeResult = {
      facialLandmarks: result.faceLandmarks[0],
      faceRt: result.facialTransformationMatrixes[0],
      faceBlendshapes: result.faceBlendshapes,
      eyePatch: eyePatch,
      headVector: headVector,
      faceOrigin3D: faceOrigin3D,
      metric_transform: {rows: 3, columns: 3, data: [1, 0, 0, 1, 0, 0, 1, 0, 0]},
      gazeState: gaze_state,
      normPogModel: normPogModel[0]!,
      normPogRaw: normPogRaw[0]!,
      normPog: kalmanOutput,
      durations: durations,
      timestamp: timestampMs,
    };
    this.latestGazeResult = gaze_result;
    return gaze_result;
  }

  /** Row-major 2×3 affine (6 numbers), or null before the first successful fit. */
  getAffineMatrixFlat(): number[] | null {
    if (!this.affineMatrix) return null;
    const data = this.affineMatrix.dataSync();
    return [data[0]!, data[1]!, data[2]!, data[3]!, data[4]!, data[5]!];
  }

  dispose(): void {
    if (this.affineMatrix) {
      tf.dispose(this.affineMatrix);
      this.affineMatrix = null;
    }
    for (const s of this.calibData.supportX) {
      tf.dispose([s.eyePatches, s.headVectors, s.faceOrigins3D]);
    }
    for (const y of this.calibData.supportY) {
      tf.dispose(y);
    }
    this.calibData = { supportX: [], supportY: [], timestamps: [], ptType: [] };
    this.latestGazeResult = null;
    this.faceWidthComputed = false;
    this.perspectiveMatrixSet = false;
    this.intrinsicsMatrixSet = false;
    this.loaded = false;
  }
}
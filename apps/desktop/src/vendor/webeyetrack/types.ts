import { Classifications, Matrix, NormalizedLandmark } from "@mediapipe/tasks-vision";

// export type Point = [number, number];
export type Point = number[];

export enum TrackingStatus {
  FAILED = 0,
  SUCCESS = 1,
}

export interface GazeResult {

  // Inputs
  facialLandmarks: NormalizedLandmark[]; // [N, 5]
  faceRt: Matrix;
  faceBlendshapes: Classifications[]; // [N, 1]

  // Preprocessing
  eyePatch: ImageData; // [H, W, 3] - RGB image of the eye region
  headVector: Array<number>; // [3,] - Head vector in camera coordinates
  faceOrigin3D: Array<number>; // X, Y, Z

  // Face Reconstruction
  // metricFace: Matrix;
  metric_transform: Matrix; // [4, 4]

  // Gaze state (blinking)
  gazeState: 'open' | 'closed';

  // PoG (normalized screen coordinates, WET space ≈ [-0.5, 0.5])
  normPogModel: Array<number>; // [2,] BlazeGaze output before affine / Kalman
  normPogRaw: Array<number>; // [2,] post-affine, pre-Kalman
  normPog: Array<number>; // [2,] Kalman-filtered normalized screen coordinates

  // Meta data
  durations: Record<string, number>; // seconds
  timestamp: number; // milliseconds
}
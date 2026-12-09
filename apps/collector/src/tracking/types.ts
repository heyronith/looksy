/** Explicit tracking lifecycle states for the Settings diagnostics UI. */
import type { FaceLandmarkerResult } from "@mediapipe/tasks-vision";

/** Explicit tracking lifecycle states for the Settings diagnostics UI. */
export type TrackingState =
  | "idle"
  | "loading"
  | "ready"
  | "tracking"
  | "no_face"
  | "permission_denied"
  | "device_error"
  | "model_error";

export type LandmarkPoint = {
  /** Normalized image x in [0, 1] (left → right). */
  x: number;
  /** Normalized image y in [0, 1] (top → bottom). */
  y: number;
  /** Optional depth-ish z from MediaPipe (relative). */
  z?: number;
};

/**
 * Raw face/eye features from local landmark inference.
 * These are **not** calibrated keyboard-plane gaze samples (`GazeSampleV1`).
 */
export type FaceFeaturesV1 = {
  schema_version: 1;
  timestamp_ms: number;
  face_landmarks: LandmarkPoint[];
  left_eye: LandmarkPoint[];
  right_eye: LandmarkPoint[];
  left_iris: LandmarkPoint[];
  right_iris: LandmarkPoint[];
  /** 1 = open, 0 = closed when blendshapes available. */
  left_eye_openness: number | null;
  right_eye_openness: number | null;
  /**
   * Camera-space Euler degrees from the facial transform (Task 03.10 YXZ):
   * yaw=turn, pitch=nod, roll=tilt. Experimental proxy — not optical gaze.
   */
  head_pose: { yaw: number; pitch: number; roll: number } | null;
  /** MediaPipe face detection score when provided. */
  face_confidence: number | null;
};

export type CameraDeviceInfo = {
  deviceId: string;
  label: string;
};

export type TrackingMetrics = {
  cameraWidth: number;
  cameraHeight: number;
  cameraFps: number;
  inferenceFps: number;
  latencyMs: number;
  faceDetected: boolean;
  faceConfidence: number | null;
};

export type TrackingSnapshot = {
  state: TrackingState;
  error: string | null;
  metrics: TrackingMetrics;
  features: FaceFeaturesV1 | null;
  landmarkerResult: FaceLandmarkerResult | null;
  devices: CameraDeviceInfo[];
  selectedDeviceId: string | null;
  previewHidden: boolean;
};

export const EMPTY_METRICS: TrackingMetrics = {
  cameraWidth: 0,
  cameraHeight: 0,
  cameraFps: 0,
  inferenceFps: 0,
  latencyMs: 0,
  faceDetected: false,
  faceConfidence: null,
};

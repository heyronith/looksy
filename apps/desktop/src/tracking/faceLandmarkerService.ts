import {
  FaceLandmarker,
  FilesetResolver,
  type FaceLandmarkerResult,
} from "@mediapipe/tasks-vision";
import { FACE_LANDMARKER_MODEL, MEDIAPIPE_WASM_BASE, assertLocalModelPresent } from "./assets";
import type { FaceFeaturesV1, LandmarkPoint } from "./types";
import { validateFaceFeaturesV1 } from "./validateFeatures";

function toPoints(
  landmarks: Array<{ x: number; y: number; z?: number }> | undefined,
): LandmarkPoint[] {
  if (!landmarks) return [];
  return landmarks.map((p) => ({
    x: p.x,
    y: p.y,
    z: typeof p.z === "number" ? p.z : undefined,
  }));
}

function pickConnections(
  all: LandmarkPoint[],
  connections: Array<{ start: number; end: number }> | undefined,
): LandmarkPoint[] {
  if (!connections?.length || !all.length) return [];
  const idxs = new Set<number>();
  for (const c of connections) {
    idxs.add(c.start);
    idxs.add(c.end);
  }
  return [...idxs]
    .filter((i) => i >= 0 && i < all.length)
    .sort((a, b) => a - b)
    .map((i) => all[i]!);
}

function blendshapeScore(
  categories: Array<{ categoryName: string; score: number }> | undefined,
  name: string,
): number | null {
  const hit = categories?.find((c) => c.categoryName === name);
  if (!hit || !Number.isFinite(hit.score)) return null;
  return Math.min(1, Math.max(0, hit.score));
}

/** Convert facial transformation matrix to rough yaw/pitch/roll (degrees). */
function matrixToHeadPose(
  matrix: { rows?: number; columns?: number; data: number[] } | undefined,
): FaceFeaturesV1["head_pose"] {
  if (!matrix?.data || matrix.data.length < 16) return null;
  const m = matrix.data;
  // Column-major 4x4 rotation (MediaPipe facial transformation).
  const r00 = m[0]!;
  const r10 = m[1]!;
  const r20 = m[2]!;
  const r21 = m[6]!;
  const r22 = m[10]!;
  const pitch = Math.atan2(-r20, Math.hypot(r00, r10)) * (180 / Math.PI);
  const yaw = Math.atan2(r10, r00) * (180 / Math.PI);
  const roll = Math.atan2(r21, r22) * (180 / Math.PI);
  if (![yaw, pitch, roll].every(Number.isFinite)) return null;
  return { yaw, pitch, roll };
}

export class FaceLandmarkerService {
  private landmarker: FaceLandmarker | null = null;

  async init(): Promise<void> {
    await assertLocalModelPresent();
    // Prefer CPU for predictable offline desktop behavior; fall back message if init fails.
    const vision = await FilesetResolver.forVisionTasks(MEDIAPIPE_WASM_BASE);
    try {
      this.landmarker = await FaceLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: FACE_LANDMARKER_MODEL,
          delegate: "CPU",
        },
        runningMode: "VIDEO",
        numFaces: 1,
        outputFaceBlendshapes: true,
        outputFacialTransformationMatrixes: true,
      });
    } catch (err) {
      throw Object.assign(
        new Error(
          `Face Landmarker model failed to initialize: ${
            err instanceof Error ? err.message : String(err)
          }`,
        ),
        { name: "model_error" },
      );
    }
  }

  isReady(): boolean {
    return this.landmarker !== null;
  }

  detect(video: HTMLVideoElement, timestampMs: number): FaceFeaturesV1 | null {
    if (!this.landmarker) {
      throw new Error("Face Landmarker is not initialized");
    }
    if (video.readyState < 2 || video.videoWidth === 0) {
      return null;
    }

    let result: FaceLandmarkerResult;
    try {
      result = this.landmarker.detectForVideo(video, timestampMs);
    } catch (err) {
      throw Object.assign(
        new Error(err instanceof Error ? err.message : String(err)),
        { name: "model_error" },
      );
    }

    const face = result.faceLandmarks?.[0];
    if (!face?.length) {
      return null;
    }

    const all = toPoints(face);
    const blend = result.faceBlendshapes?.[0]?.categories;
    const blinkLeft = blendshapeScore(blend, "eyeBlinkLeft");
    const blinkRight = blendshapeScore(blend, "eyeBlinkRight");

    const features: FaceFeaturesV1 = {
      schema_version: 1,
      timestamp_ms: Math.round(timestampMs),
      face_landmarks: all,
      left_eye: pickConnections(all, FaceLandmarker.FACE_LANDMARKS_LEFT_EYE),
      right_eye: pickConnections(all, FaceLandmarker.FACE_LANDMARKS_RIGHT_EYE),
      left_iris: pickConnections(all, FaceLandmarker.FACE_LANDMARKS_LEFT_IRIS),
      right_iris: pickConnections(all, FaceLandmarker.FACE_LANDMARKS_RIGHT_IRIS),
      left_eye_openness: blinkLeft === null ? null : 1 - blinkLeft,
      right_eye_openness: blinkRight === null ? null : 1 - blinkRight,
      head_pose: matrixToHeadPose(result.facialTransformationMatrixes?.[0]),
      face_confidence: null,
    };

    return validateFaceFeaturesV1(features);
  }

  async close(): Promise<void> {
    if (this.landmarker) {
      this.landmarker.close();
      this.landmarker = null;
    }
  }
}

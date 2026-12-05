import {
  FaceLandmarker,
  FilesetResolver,
  type FaceLandmarkerResult,
} from "@mediapipe/tasks-vision";
import { FACE_LANDMARKER_MODEL, MEDIAPIPE_WASM_BASE, assertLocalModelPresent } from "./assets";
import { matrixToHeadPose } from "./headPoseGeometry";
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

  detect(
    source: HTMLVideoElement | HTMLCanvasElement,
    timestampMs: number,
  ): {
    features: FaceFeaturesV1 | null;
    result: FaceLandmarkerResult | null;
  } {
    if (!this.landmarker) {
      throw new Error("Face Landmarker is not initialized");
    }
    const isVideo =
      typeof HTMLVideoElement !== "undefined"
        ? source instanceof HTMLVideoElement
        : "videoWidth" in source;
    if (isVideo) {
      const video = source as HTMLVideoElement;
      if (video.readyState < 2 || video.videoWidth === 0) {
        return { features: null, result: null };
      }
    } else {
      const canvas = source as HTMLCanvasElement;
      if (canvas.width === 0 || canvas.height === 0) {
        return { features: null, result: null };
      }
    }

    let result: FaceLandmarkerResult;
    try {
      result = this.landmarker.detectForVideo(source, timestampMs);
    } catch (err) {
      throw Object.assign(
        new Error(err instanceof Error ? err.message : String(err)),
        { name: "model_error" },
      );
    }

    const face = result.faceLandmarks?.[0];
    if (!face?.length) return { features: null, result };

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

    return { features: validateFaceFeaturesV1(features), result };
  }

  async close(): Promise<void> {
    if (this.landmarker) {
      this.landmarker.close();
      this.landmarker = null;
    }
  }
}

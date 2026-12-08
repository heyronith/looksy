/**
 * Pure per-frame processing for the live collector (Task 06.0a).
 * Separated so tests can mock the detector and assert appendFrame schema.
 */

import { buildFrameCrops, buildFrameCropsFromCanvas } from "./cropExport";
import type { CropEncodeClient } from "./encodeClient";
import type { FrameJsonlRow, SessionStore } from "../storage/sessionStore";
import {
  eyeLightingStats,
  faceCentreNorm,
} from "../keyboard/sessionQuality";
import { irisDiameterPx } from "../keyboard/glanceLabDistance";
import type { FaceFeaturesV1 } from "../tracking/types";
import type { FaceLandmarkerResult } from "@mediapipe/tasks-vision";

export type FrameTag = {
  phase: string;
  wordId: string | null;
  highlightKey: string | null;
  highlightPaintPerfMs: number | null;
  spaceEvent: boolean;
  rEvent: boolean;
  practice: boolean;
  /** 13-dot check tagging (Task 06.0e). */
  dotIndex: number | null;
  /** Normalized 0–1 target centre. */
  dotTargetNormX: number | null;
  dotTargetNormY: number | null;
  /** Absolute target in CSS px (viewport). */
  dotTargetPxX: number | null;
  dotTargetPxY: number | null;
  /** Absolute target in mm (via pxPerMm). */
  dotTargetMmX: number | null;
  dotTargetMmY: number | null;
  dotPhase: "dwell" | "glide" | null;
  /** performance.now() when the dot was painted (same clock as frames). */
  dotPaintPerfMs: number | null;
};

export function emptyFrameTag(phase = "position"): FrameTag {
  return {
    phase,
    wordId: null,
    highlightKey: null,
    highlightPaintPerfMs: null,
    spaceEvent: false,
    rEvent: false,
    practice: false,
    dotIndex: null,
    dotTargetNormX: null,
    dotTargetNormY: null,
    dotTargetPxX: null,
    dotTargetPxY: null,
    dotTargetMmX: null,
    dotTargetMmY: null,
    dotPhase: null,
    dotPaintPerfMs: null,
  };
}

export type VideoFrameMeta = {
  mediaTime: number | null;
  captureTime: number | null;
  expectedDisplayTime: number | null;
};

export type DetectorResult = {
  features: FaceFeaturesV1 | null;
  result: FaceLandmarkerResult | null;
};

export type ProcessFrameInput = {
  /** Preferred: live canvas — crops via regional getImageData only. */
  fullCanvas?: HTMLCanvasElement;
  /** Fallback / tests: already-copied full frame. */
  fullFrame?: ImageData;
  detectCanvas: HTMLCanvasElement | OffscreenCanvas;
  detect: (
    source: HTMLCanvasElement | OffscreenCanvas,
    timestampMs: number,
  ) => DetectorResult;
  encoder: CropEncodeClient;
  store: SessionStore;
  tag: FrameTag;
  tPerfMs: number;
  videoMeta: VideoFrameMeta;
  frameWidthPx: number;
  /** Optional distance from IrisDistanceTracker. */
  distanceMm: number | null;
  prevIntervalMedianMs: number | null;
  lastIntervalMs: number | null;
};

export type ProcessFrameOutput = {
  row: FrameJsonlRow;
  facePresent: boolean;
  faceCentreNormX: number | null;
  faceCentreNormY: number | null;
  faceSizeNorm: number | null;
  irisDiameterPx: number | null;
  distanceMm: number | null;
  eyeBrightness: number | null;
  eyeContrast: number | null;
  yawDeg: number | null;
  pitchDeg: number | null;
  rollDeg: number | null;
};

function facialMatrix4x4(
  result: FaceLandmarkerResult | null,
): number[] | null {
  const m = result?.facialTransformationMatrixes?.[0];
  if (!m?.data || m.data.length < 16) return null;
  return Array.from(m.data.slice(0, 16));
}

function faceSizeNorm(
  landmarks: Array<{ x: number; y: number }> | null | undefined,
): number | null {
  if (!landmarks?.length) return null;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of landmarks) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  if (!(maxX > minX && maxY > minY)) return null;
  return Math.max(maxX - minX, maxY - minY);
}

/**
 * Run MediaPipe on downscaled canvas, crop from full-res, encode, appendFrame.
 */
export async function processCollectorFrame(
  input: ProcessFrameInput,
): Promise<ProcessFrameOutput> {
  const detected = input.detect(input.detectCanvas, input.tPerfMs);
  const features = detected.features;
  const landmarks = features?.face_landmarks ?? [];
  const facePresent = landmarks.length >= 100;

  const centre = faceCentreNorm(landmarks);
  const size = faceSizeNorm(landmarks);
  const irisPx = irisDiameterPx(features, input.frameWidthPx);
  const matrix = facialMatrix4x4(detected.result);
  const pose = features?.head_pose ?? null;

  let eyeBrightness: number | null = null;
  let eyeContrast: number | null = null;
  let crops = null as ReturnType<typeof buildFrameCrops> | null;

  const sourceW =
    input.fullCanvas?.width ?? input.fullFrame?.width ?? input.frameWidthPx;
  const sourceH =
    input.fullCanvas?.height ?? input.fullFrame?.height ?? 0;

  if (facePresent && landmarks.length) {
    crops = input.fullCanvas
      ? buildFrameCropsFromCanvas(input.fullCanvas, landmarks)
      : buildFrameCrops(input.fullFrame!, landmarks);
    const lighting = eyeLightingStats(crops.eyeLeft);
    eyeBrightness = lighting?.brightness ?? null;
    eyeContrast = lighting?.contrast ?? null;
  }

  const frameIndex = input.store.frameCount;
  const pad = String(frameIndex).padStart(6, "0");
  const eyeLeftPath = `f${pad}_eye_left.jpg`;
  const eyeRightPath = `f${pad}_eye_right.jpg`;
  const facePath = `f${pad}_face.jpg`;

  let encoded: {
    eyeLeft: Uint8Array;
    eyeRight: Uint8Array;
    face: Uint8Array;
  } = {
    eyeLeft: new Uint8Array(0),
    eyeRight: new Uint8Array(0),
    face: new Uint8Array(0),
  };
  const transforms = crops?.transforms ?? {
    eyeLeft: {
      sourceWidth: sourceW,
      sourceHeight: sourceH,
      offsetX: 0,
      offsetY: 0,
      cropWidth: 0,
      cropHeight: 0,
      outWidth: 0,
      outHeight: 0,
      kind: "eye_left" as const,
    },
    eyeRight: {
      sourceWidth: sourceW,
      sourceHeight: sourceH,
      offsetX: 0,
      offsetY: 0,
      cropWidth: 0,
      cropHeight: 0,
      outWidth: 0,
      outHeight: 0,
      kind: "eye_right" as const,
    },
    face: {
      sourceWidth: sourceW,
      sourceHeight: sourceH,
      offsetX: 0,
      offsetY: 0,
      cropWidth: 0,
      cropHeight: 0,
      outWidth: 0,
      outHeight: 0,
      kind: "face" as const,
    },
  };

  if (crops) {
    const enc = await input.encoder.encode(
      frameIndex,
      crops.eyeLeft,
      crops.eyeRight,
      crops.face,
      0.9,
    );
    encoded = {
      eyeLeft: new Uint8Array(enc.eyeLeft),
      eyeRight: new Uint8Array(enc.eyeRight),
      face: new Uint8Array(enc.face),
    };
  }

  const dropped =
    input.prevIntervalMedianMs != null &&
    input.lastIntervalMs != null &&
    input.lastIntervalMs > 1.5 * input.prevIntervalMedianMs;

  const row: FrameJsonlRow = {
    frameIndex,
    tPerfMs: input.tPerfMs,
    mediaTime: input.videoMeta.mediaTime,
    captureTime: input.videoMeta.captureTime,
    expectedDisplayTime: input.videoMeta.expectedDisplayTime,
    dropped: Boolean(dropped),
    cropsMissing: false,
    landmarkIndex: frameIndex,
    eyeLeftPath,
    eyeRightPath,
    facePath,
    transforms,
    facialMatrix4x4: matrix,
    yawDeg: pose?.yaw ?? null,
    pitchDeg: pose?.pitch ?? null,
    rollDeg: pose?.roll ?? null,
    faceCentreNormX: centre?.x ?? null,
    faceCentreNormY: centre?.y ?? null,
    faceSizeNorm: size,
    irisDiameterPx: irisPx,
    distanceMm: input.distanceMm,
    eyeBrightness,
    eyeContrast,
    phase: input.tag.phase,
    wordId: input.tag.wordId,
    highlightKey: input.tag.highlightKey,
    highlightPaintPerfMs: input.tag.highlightPaintPerfMs,
    spaceEvent: input.tag.spaceEvent,
    rEvent: input.tag.rEvent,
    practice: input.tag.practice,
    dotIndex: input.tag.dotIndex,
    dotTargetNormX: input.tag.dotTargetNormX,
    dotTargetNormY: input.tag.dotTargetNormY,
    dotTargetPxX: input.tag.dotTargetPxX,
    dotTargetPxY: input.tag.dotTargetPxY,
    dotTargetMmX: input.tag.dotTargetMmX,
    dotTargetMmY: input.tag.dotTargetMmY,
    dotPhase: input.tag.dotPhase,
    dotPaintPerfMs: input.tag.dotPaintPerfMs,
  };

  await input.store.appendFrame(
    row,
    landmarks.length ? landmarks : blankLandmarks(),
    encoded,
  );

  return {
    row,
    facePresent,
    faceCentreNormX: centre?.x ?? null,
    faceCentreNormY: centre?.y ?? null,
    faceSizeNorm: size,
    irisDiameterPx: irisPx,
    distanceMm: input.distanceMm,
    eyeBrightness,
    eyeContrast,
    yawDeg: pose?.yaw ?? null,
    pitchDeg: pose?.pitch ?? null,
    rollDeg: pose?.roll ?? null,
  };
}

function blankLandmarks(): Array<{ x: number; y: number; z: number }> {
  return Array.from({ length: 478 }, () => ({ x: 0, y: 0, z: 0 }));
}

/** Schema keys required on every live appendFrame row. */
export const FRAME_SCHEMA_KEYS = [
  "frameIndex",
  "tPerfMs",
  "mediaTime",
  "captureTime",
  "expectedDisplayTime",
  "dropped",
  "cropsMissing",
  "landmarkIndex",
  "eyeLeftPath",
  "eyeRightPath",
  "facePath",
  "transforms",
  "facialMatrix4x4",
  "yawDeg",
  "pitchDeg",
  "rollDeg",
  "faceCentreNormX",
  "faceCentreNormY",
  "faceSizeNorm",
  "irisDiameterPx",
  "distanceMm",
  "eyeBrightness",
  "eyeContrast",
  "phase",
  "wordId",
  "highlightKey",
  "highlightPaintPerfMs",
  "spaceEvent",
  "rEvent",
  "practice",
  "dotIndex",
  "dotTargetNormX",
  "dotTargetNormY",
  "dotTargetPxX",
  "dotTargetPxY",
  "dotTargetMmX",
  "dotTargetMmY",
  "dotPhase",
  "dotPaintPerfMs",
] as const;

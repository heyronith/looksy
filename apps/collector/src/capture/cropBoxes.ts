/**
 * Crop rectangles for live createImageBitmap (Task 06.0c).
 * Eye region uses computeEyeRegionCropBox (widened for WebEyeTrack replay).
 */

import { computeEyeRegionCropBox } from "../gaze/engine/eyeCrop";
import type { CropTransform } from "./cropExport";

export type PixelRect = {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
};

export type LiveCropBoxes = {
  /** Dual-eye region covering WebEyeTrack warp sources. */
  eyeRegion: PixelRect;
  face: PixelRect;
  transforms: {
    eyeLeft: CropTransform;
    eyeRight: CropTransform;
    face: CropTransform;
  };
};

function faceAabb(
  landmarks: Array<{ x: number; y: number }>,
  fullW: number,
  fullH: number,
): PixelRect | null {
  if (!landmarks.length) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of landmarks) {
    const x = p.x * fullW;
    const y = p.y * fullH;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  if (!(maxX > minX) || !(maxY > minY)) return null;
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const side = Math.max(maxX - minX, maxY - minY) * 1.35;
  const half = side / 2;
  const sx = Math.max(0, Math.floor(cx - half));
  const sy = Math.max(0, Math.floor(cy - half));
  const ex = Math.min(fullW, Math.ceil(cx + half));
  const ey = Math.min(fullH, Math.ceil(cy + half));
  return { sx, sy, sw: Math.max(1, ex - sx), sh: Math.max(1, ey - sy) };
}

/** Eye-region + face rects in full-resolution video pixels. */
export function computeLiveCropBoxes(
  landmarks: Array<{ x: number; y: number }>,
  fullW: number,
  fullH: number,
): LiveCropBoxes | null {
  if (!(fullW > 0) || !(fullH > 0) || landmarks.length < 100) return null;
  const box = computeEyeRegionCropBox(landmarks, fullW, fullH);
  if (!(box.width > 0 && box.height > 0)) return null;
  const face = faceAabb(landmarks, fullW, fullH);
  if (!face) return null;

  const eyeRegion: PixelRect = {
    sx: box.x0,
    sy: box.y0,
    sw: box.width,
    sh: box.height,
  };
  const FACE_OUT = 224;
  const eyeBase = {
    sourceWidth: fullW,
    sourceHeight: fullH,
    offsetX: eyeRegion.sx,
    offsetY: eyeRegion.sy,
    cropWidth: eyeRegion.sw,
    cropHeight: eyeRegion.sh,
  };

  return {
    eyeRegion,
    face,
    transforms: {
      eyeLeft: {
        ...eyeBase,
        outWidth: 256,
        outHeight: 128,
        kind: "eye_left",
      },
      eyeRight: {
        ...eyeBase,
        outWidth: 256,
        outHeight: 128,
        kind: "eye_right",
      },
      face: {
        sourceWidth: fullW,
        sourceHeight: fullH,
        offsetX: face.sx,
        offsetY: face.sy,
        cropWidth: face.sw,
        cropHeight: face.sh,
        outWidth: FACE_OUT,
        outHeight: FACE_OUT,
        kind: "face",
      },
    },
  };
}

/** @deprecated use computeLiveCropBoxes */
export function computeThreeCropBoxes(
  landmarks: Array<{ x: number; y: number }>,
  fullW: number,
  fullH: number,
): LiveCropBoxes | null {
  return computeLiveCropBoxes(landmarks, fullW, fullH);
}

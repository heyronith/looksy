/**
 * Axis-aligned crop rectangles for live createImageBitmap (Task 06.0b).
 * No full-frame readback — rectangles only.
 */

import type { CropTransform } from "./cropExport";

export type PixelRect = {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
};

export type ThreeCropBoxes = {
  eyeLeft: PixelRect;
  eyeRight: PixelRect;
  face: PixelRect;
  transforms: {
    eyeLeft: CropTransform;
    eyeRight: CropTransform;
    face: CropTransform;
  };
};

const LEFT_EYE_IDX = [
  33, 133, 160, 159, 158, 157, 173, 246, 7, 163, 144, 145, 153, 154, 155,
  468, 469, 470, 471, 472,
] as const;

const RIGHT_EYE_IDX = [
  362, 263, 387, 386, 385, 384, 398, 466, 249, 390, 373, 374, 380, 381, 382,
  473, 474, 475, 476, 477,
] as const;

function aabb(
  landmarks: Array<{ x: number; y: number }>,
  indices: readonly number[],
  fullW: number,
  fullH: number,
  padFrac: number,
): PixelRect | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let n = 0;
  for (const i of indices) {
    const p = landmarks[i];
    if (!p) continue;
    const x = p.x * fullW;
    const y = p.y * fullH;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    n += 1;
  }
  if (!n || !(maxX > minX) || !(maxY > minY)) return null;
  const padX = (maxX - minX) * padFrac;
  const padY = (maxY - minY) * padFrac;
  const sx = Math.max(0, Math.floor(minX - padX));
  const sy = Math.max(0, Math.floor(minY - padY));
  const ex = Math.min(fullW, Math.ceil(maxX + padX));
  const ey = Math.min(fullH, Math.ceil(maxY + padY));
  return { sx, sy, sw: Math.max(1, ex - sx), sh: Math.max(1, ey - sy) };
}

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

/** Three crop rects in full-resolution video pixels. */
export function computeThreeCropBoxes(
  landmarks: Array<{ x: number; y: number }>,
  fullW: number,
  fullH: number,
): ThreeCropBoxes | null {
  if (!(fullW > 0) || !(fullH > 0) || landmarks.length < 100) return null;
  const eyeLeft = aabb(landmarks, LEFT_EYE_IDX, fullW, fullH, 0.35);
  const eyeRight = aabb(landmarks, RIGHT_EYE_IDX, fullW, fullH, 0.35);
  const face = faceAabb(landmarks, fullW, fullH);
  if (!eyeLeft || !eyeRight || !face) return null;

  const FACE_OUT = 224;
  return {
    eyeLeft,
    eyeRight,
    face,
    transforms: {
      eyeLeft: {
        sourceWidth: fullW,
        sourceHeight: fullH,
        offsetX: eyeLeft.sx,
        offsetY: eyeLeft.sy,
        cropWidth: eyeLeft.sw,
        cropHeight: eyeLeft.sh,
        outWidth: eyeLeft.sw,
        outHeight: eyeLeft.sh,
        kind: "eye_left",
      },
      eyeRight: {
        sourceWidth: fullW,
        sourceHeight: fullH,
        offsetX: eyeRight.sx,
        offsetY: eyeRight.sy,
        cropWidth: eyeRight.sw,
        cropHeight: eyeRight.sh,
        outWidth: eyeRight.sw,
        outHeight: eyeRight.sh,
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

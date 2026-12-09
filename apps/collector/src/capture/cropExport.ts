/**
 * Full-resolution eye/face crops + transforms for collector recording.
 */

import { obtainEyePatch, splitEyePatchHalves } from "../vendor/webeyetrack/utils/mathUtils";
import { computeEyeRegionCropBox, imageDataCrop } from "../gaze/engine/eyeCrop";

export type CropTransform = {
  /** Full-resolution camera frame size (never the MediaPipe downscale). */
  sourceWidth: number;
  sourceHeight: number;
  /** Crop origin in source pixels (before WET warp for eyes). */
  offsetX: number;
  offsetY: number;
  cropWidth: number;
  cropHeight: number;
  /** Output size of the stored JPEG. */
  outWidth: number;
  outHeight: number;
  kind: "eye_left" | "eye_right" | "face";
};

export type FrameCrops = {
  eyeLeft: ImageData;
  eyeRight: ImageData;
  face: ImageData;
  transforms: {
    eyeLeft: CropTransform;
    eyeRight: CropTransform;
    face: CropTransform;
  };
};

function landmarksToPoints(
  landmarks: Array<{ x: number; y: number; z?: number }>,
  fullW: number,
  fullH: number,
  offsetX = 0,
  offsetY = 0,
): number[][] {
  return landmarks.map((p) => [
    p.x * fullW - offsetX,
    p.y * fullH - offsetY,
    p.z ?? 0,
  ]);
}

/** Face crop ~224×224 centred on face from full-res frame. */
export function faceCrop224(
  full: ImageData,
  landmarks: Array<{ x: number; y: number }>,
): { image: ImageData; transform: CropTransform } {
  const fullW = full.width;
  const fullH = full.height;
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
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const side = Math.max(maxX - minX, maxY - minY) * 1.35;
  const half = side / 2;
  const x0 = Math.max(0, Math.floor(cx - half));
  const y0 = Math.max(0, Math.floor(cy - half));
  const x1 = Math.min(fullW, Math.ceil(cx + half));
  const y1 = Math.min(fullH, Math.ceil(cy + half));
  const w = Math.max(1, x1 - x0);
  const h = Math.max(1, y1 - y0);
  const cropped = imageDataCrop(full, x0, y0, w, h);
  // Nearest-neighbour resize to 224×224
  const out = new ImageData(224, 224);
  for (let y = 0; y < 224; y++) {
    for (let x = 0; x < 224; x++) {
      const sx = Math.min(w - 1, Math.floor((x / 224) * w));
      const sy = Math.min(h - 1, Math.floor((y / 224) * h));
      const si = (sy * w + sx) * 4;
      const di = (y * 224 + x) * 4;
      out.data[di] = cropped.data[si]!;
      out.data[di + 1] = cropped.data[si + 1]!;
      out.data[di + 2] = cropped.data[si + 2]!;
      out.data[di + 3] = cropped.data[si + 3]!;
    }
  }
  return {
    image: out,
    transform: {
      sourceWidth: fullW,
      sourceHeight: fullH,
      offsetX: x0,
      offsetY: y0,
      cropWidth: w,
      cropHeight: h,
      outWidth: 224,
      outHeight: 224,
      kind: "face",
    },
  };
}

/**
 * Build WET-format eye halves + face crop from a full-resolution ImageData.
 * Landmarks are normalized [0,1] vs the full frame.
 */
export function buildFrameCrops(
  full: ImageData,
  landmarks: Array<{ x: number; y: number; z?: number }>,
): FrameCrops {
  const fullW = full.width;
  const fullH = full.height;
  const box = computeEyeRegionCropBox(landmarks, fullW, fullH);
  const eyeRegion =
    box.width > 0 && box.height > 0
      ? imageDataCrop(full, box.x0, box.y0, box.width, box.height)
      : full;
  const offsetX = box.width > 0 ? box.x0 : 0;
  const offsetY = box.height > 0 ? box.y0 : 0;
  const pts = landmarksToPoints(landmarks, fullW, fullH, offsetX, offsetY);
  const dual = obtainEyePatch(eyeRegion, pts);
  const { left, right } = splitEyePatchHalves(dual);
  const face = faceCrop224(full, landmarks);

  const baseEye = {
    sourceWidth: fullW,
    sourceHeight: fullH,
    offsetX,
    offsetY,
    cropWidth: eyeRegion.width,
    cropHeight: eyeRegion.height,
  };

  return {
    eyeLeft: left,
    eyeRight: right,
    face: face.image,
    transforms: {
      eyeLeft: {
        ...baseEye,
        outWidth: left.width,
        outHeight: left.height,
        kind: "eye_left",
      },
      eyeRight: {
        ...baseEye,
        outWidth: right.width,
        outHeight: right.height,
        kind: "eye_right",
      },
      face: face.transform,
    },
  };
}

/**
 * Same as buildFrameCrops, but reads only the eye-region + face AABB from a
 * canvas via getImageData — avoids copying the entire 1080p frame each tick.
 */
export function buildFrameCropsFromCanvas(
  canvas: HTMLCanvasElement,
  landmarks: Array<{ x: number; y: number; z?: number }>,
): FrameCrops {
  const fullW = canvas.width;
  const fullH = canvas.height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("2d unavailable");

  const box = computeEyeRegionCropBox(landmarks, fullW, fullH);
  let eyeRegion: ImageData;
  let offsetX = 0;
  let offsetY = 0;
  if (box.width > 0 && box.height > 0) {
    eyeRegion = ctx.getImageData(box.x0, box.y0, box.width, box.height);
    offsetX = box.x0;
    offsetY = box.y0;
  } else {
    eyeRegion = ctx.getImageData(0, 0, fullW, fullH);
  }
  const pts = landmarksToPoints(landmarks, fullW, fullH, offsetX, offsetY);
  const dual = obtainEyePatch(eyeRegion, pts);
  const { left, right } = splitEyePatchHalves(dual);

  // Face AABB only — not the whole frame.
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
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const side = Math.max(maxX - minX, maxY - minY) * 1.35;
  const half = side / 2;
  const x0 = Math.max(0, Math.floor(cx - half));
  const y0 = Math.max(0, Math.floor(cy - half));
  const x1 = Math.min(fullW, Math.ceil(cx + half));
  const y1 = Math.min(fullH, Math.ceil(cy + half));
  const fw = Math.max(1, x1 - x0);
  const fh = Math.max(1, y1 - y0);
  const faceRegion = ctx.getImageData(x0, y0, fw, fh);
  // Reuse faceCrop224 resize path via a synthetic ImageData sized to the AABB
  // placed into a temporary full-size buffer would be wasteful — resize here.
  const faceOut = new ImageData(224, 224);
  for (let y = 0; y < 224; y++) {
    for (let x = 0; x < 224; x++) {
      const sx = Math.min(fw - 1, Math.floor((x / 224) * fw));
      const sy = Math.min(fh - 1, Math.floor((y / 224) * fh));
      const si = (sy * fw + sx) * 4;
      const di = (y * 224 + x) * 4;
      faceOut.data[di] = faceRegion.data[si]!;
      faceOut.data[di + 1] = faceRegion.data[si + 1]!;
      faceOut.data[di + 2] = faceRegion.data[si + 2]!;
      faceOut.data[di + 3] = faceRegion.data[si + 3]!;
    }
  }

  const baseEye = {
    sourceWidth: fullW,
    sourceHeight: fullH,
    offsetX,
    offsetY,
    cropWidth: eyeRegion.width,
    cropHeight: eyeRegion.height,
  };

  return {
    eyeLeft: left,
    eyeRight: right,
    face: faceOut,
    transforms: {
      eyeLeft: {
        ...baseEye,
        outWidth: left.width,
        outHeight: left.height,
        kind: "eye_left",
      },
      eyeRight: {
        ...baseEye,
        outWidth: right.width,
        outHeight: right.height,
        kind: "eye_right",
      },
      face: {
        sourceWidth: fullW,
        sourceHeight: fullH,
        offsetX: x0,
        offsetY: y0,
        cropWidth: fw,
        cropHeight: fh,
        outWidth: 224,
        outHeight: 224,
        kind: "face",
      },
    },
  };
}

/** Encode ImageData → JPEG blob (main thread / tests). Worker uses OffscreenCanvas. */
export async function imageDataToJpegBlob(
  image: ImageData,
  quality = 0.9,
): Promise<Blob> {
  if (typeof OffscreenCanvas !== "undefined") {
    const canvas = new OffscreenCanvas(image.width, image.height);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("2d unavailable");
    ctx.putImageData(image, 0, 0);
    return canvas.convertToBlob({ type: "image/jpeg", quality });
  }
  const canvas = document.createElement("canvas");
  canvas.width = image.width;
  canvas.height = image.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2d unavailable");
  ctx.putImageData(image, 0, 0);
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("toBlob failed"))),
      "image/jpeg",
      quality,
    );
  });
}

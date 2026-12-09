/**
 * Eye-region crop box for Task 04.3a crop-only getImageData.
 *
 * Padding must cover WebEyeTrack obtainEyePatch warp sources (face corners +
 * radial padding around landmark 4) so crop+offset patches match full-frame.
 */

import type { PixelBox } from "./landmarkScale";

/** Landmarks used by obtainEyePatch + both eye outlines / irises. */
const EYE_CROP_LANDMARK_IDX = [
  4, // nose bridge / face center for radial pad
  103, 150, 332, 379, // face warp corners
  151, 195, // eye-band vertical extent after warp
  33, 133, 362, 263, // eye horizontals
  468, 469, 470, 471, 472, // right iris
  473, 474, 475, 476, 477, // left iris
] as const;

/** Match obtainEyePatch default facePaddingCoefs; generous margin for warp. */
const RADIAL_PAD: [number, number] = [0.4, 0.2];
/** Extra pixels so homography sampling never hits crop edges (widened for 06.0c replay). */
const EXTRA_PX = 160;

export function computeEyeRegionCropBox(
  landmarks: Array<{ x: number; y: number }>,
  fullWidth: number,
  fullHeight: number,
): PixelBox {
  if (!landmarks.length || !(fullWidth > 0) || !(fullHeight > 0)) {
    return { x0: 0, y0: 0, x1: 0, y1: 0, width: 0, height: 0 };
  }

  const center = landmarks[4] ?? landmarks[0]!;
  const cx = center.x * fullWidth;
  const cy = center.y * fullHeight;

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const consider = (x: number, y: number) => {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  };

  for (const idx of EYE_CROP_LANDMARK_IDX) {
    const p = landmarks[idx];
    if (!p) continue;
    const x = p.x * fullWidth;
    const y = p.y * fullHeight;
    consider(x, y);
    // Radial pad like obtainEyePatch (from landmark 4).
    consider(x + (x - cx) * RADIAL_PAD[0], y + (y - cy) * RADIAL_PAD[1]);
  }

  if (!Number.isFinite(minX)) {
    return { x0: 0, y0: 0, x1: 0, y1: 0, width: 0, height: 0 };
  }

  const x0 = Math.max(0, Math.floor(minX - EXTRA_PX));
  const y0 = Math.max(0, Math.floor(minY - EXTRA_PX));
  const x1 = Math.min(fullWidth, Math.ceil(maxX + EXTRA_PX));
  const y1 = Math.min(fullHeight, Math.ceil(maxY + EXTRA_PX));
  return {
    x0,
    y0,
    x1,
    y1,
    width: Math.max(0, x1 - x0),
    height: Math.max(0, y1 - y0),
  };
}

/** Copy a rectangular RGBA region into a new ImageData (no canvas). */
export function imageDataCrop(
  source: ImageData,
  x0: number,
  y0: number,
  width: number,
  height: number,
): ImageData {
  const out = new ImageData(width, height);
  const src = source.data;
  const dst = out.data;
  const sw = source.width;
  for (let row = 0; row < height; row += 1) {
    const srcOff = ((y0 + row) * sw + x0) * 4;
    const dstOff = row * width * 4;
    dst.set(src.subarray(srcOff, srcOff + width * 4), dstOff);
  }
  return out;
}

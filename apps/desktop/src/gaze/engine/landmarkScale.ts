/**
 * Helpers for MediaPipe downscale: landmarks stay normalized 0–1 relative to the
 * detect canvas. Eye patches MUST be cropped from the full-resolution frame using
 * those normalized landmarks × full width/height (WebEyeTrack prepareInput).
 */

export type NormLandmark = { x: number; y: number; z?: number };

export type PixelBox = {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  width: number;
  height: number;
};

/** Axis-aligned bounding box of landmarks in full-res pixels. */
export function landmarksToFullResBoundingBox(
  landmarks: NormLandmark[],
  fullWidth: number,
  fullHeight: number,
  paddingFrac = 0.05,
): PixelBox {
  if (!landmarks.length || !(fullWidth > 0) || !(fullHeight > 0)) {
    return { x0: 0, y0: 0, x1: 0, y1: 0, width: 0, height: 0 };
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of landmarks) {
    const x = p.x * fullWidth;
    const y = p.y * fullHeight;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  const padX = (maxX - minX) * paddingFrac;
  const padY = (maxY - minY) * paddingFrac;
  const x0 = Math.max(0, Math.floor(minX - padX));
  const y0 = Math.max(0, Math.floor(minY - padY));
  const x1 = Math.min(fullWidth, Math.ceil(maxX + padX));
  const y1 = Math.min(fullHeight, Math.ceil(maxY + padY));
  return { x0, y0, x1, y1, width: Math.max(0, x1 - x0), height: Math.max(0, y1 - y0) };
}

/**
 * Map a landmark detected on a downscaled canvas back to full-res pixel coords.
 * Normalized landmarks already share the same 0–1 space, so this is × full size.
 */
export function normLandmarkToFullResPx(
  landmark: NormLandmark,
  fullWidth: number,
  fullHeight: number,
): { x: number; y: number } {
  return {
    x: Math.floor(landmark.x * fullWidth),
    y: Math.floor(landmark.y * fullHeight),
  };
}

export function mediapipeDetectSize(
  fullWidth: number,
  fullHeight: number,
  mode: "full" | "downscale_640x360",
): { width: number; height: number } {
  if (mode === "full") return { width: fullWidth, height: fullHeight };
  // Preserve aspect: fit inside 640×360.
  const targetW = 640;
  const targetH = 360;
  const scale = Math.min(targetW / fullWidth, targetH / fullHeight, 1);
  return {
    width: Math.max(1, Math.round(fullWidth * scale)),
    height: Math.max(1, Math.round(fullHeight * scale)),
  };
}

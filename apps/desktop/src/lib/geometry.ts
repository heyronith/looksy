/**
 * Keyboard-plane ↔ CSS mapping.
 *
 * Normalized plane: origin top-left of the keyboard container, +x right, +y down.
 * Key x/y are centers; width/height are normalized extents.
 *
 * pixel_x = ox + x * W
 * pixel_y = oy + y * H
 *
 * CSS percentages are relative to the keyboard-plane container so resize preserves geometry.
 */

export type CssBoxPercent = {
  left: number;
  top: number;
  width: number;
  height: number;
};

export function keyCssBox(
  x: number,
  y: number,
  width: number,
  height: number,
): CssBoxPercent {
  return {
    left: (x - width / 2) * 100,
    top: (y - height / 2) * 100,
    width: width * 100,
    height: height * 100,
  };
}

/** Inverse of keyCssBox midpoints — recovers normalized center from CSS %. */
export function cssBoxCenter(box: CssBoxPercent): { x: number; y: number } {
  return {
    x: box.left / 100 + box.width / 100 / 2,
    y: box.top / 100 + box.height / 100 / 2,
  };
}

export function normalizedToPixel(
  x: number,
  y: number,
  originX: number,
  originY: number,
  planeWidth: number,
  planeHeight: number,
): { px: number; py: number } {
  return {
    px: originX + x * planeWidth,
    py: originY + y * planeHeight,
  };
}

export function pixelToNormalized(
  px: number,
  py: number,
  originX: number,
  originY: number,
  planeWidth: number,
  planeHeight: number,
): { x: number; y: number } {
  return {
    x: (px - originX) / planeWidth,
    y: (py - originY) / planeHeight,
  };
}

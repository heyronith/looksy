/**
 * CSS-px ↔ visual-degree helpers for bias-invariant gesture checks (05.3e).
 */

export type DisplayMetrics = {
  widthMm: number;
  heightMm: number;
  viewingDistanceMm: number;
};

/** Default metrics matching the synthetic-gaze / confirmed desktop display. */
export const DEFAULT_DISPLAY_METRICS: DisplayMetrics = {
  widthMm: 345,
  heightMm: 215,
  viewingDistanceMm: 550,
};

export function pxToDegX(
  px: number,
  viewportWidth: number,
  display: DisplayMetrics = DEFAULT_DISPLAY_METRICS,
): number {
  const mmPerPx = display.widthMm / Math.max(1, viewportWidth);
  return (
    (Math.atan((px * mmPerPx) / display.viewingDistanceMm) * 180) / Math.PI
  );
}

export function pxToDegY(
  px: number,
  viewportHeight: number,
  display: DisplayMetrics = DEFAULT_DISPLAY_METRICS,
): number {
  const mmPerPx = display.heightMm / Math.max(1, viewportHeight);
  return (
    (Math.atan((px * mmPerPx) / display.viewingDistanceMm) * 180) / Math.PI
  );
}

export function degDistance(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  viewportWidth: number,
  viewportHeight: number,
  display: DisplayMetrics = DEFAULT_DISPLAY_METRICS,
): number {
  const dx = pxToDegX(ax - bx, viewportWidth, display);
  const dy = pxToDegY(ay - by, viewportHeight, display);
  return Math.hypot(dx, dy);
}

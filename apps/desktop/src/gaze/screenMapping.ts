import { pixelToNormalized } from "../lib/geometry";
import type { DisplayPolicy, PlaneBounds, Point2 } from "./types";

/**
 * Detect / document single-display support.
 * Multi-monitor layouts are rejected rather than silently remapped.
 */
export function assessDisplayPolicy(
  screenLike: {
    width: number;
    height: number;
    isExtended?: boolean;
    availLeft?: number;
    availTop?: number;
  } = typeof window !== "undefined"
    ? (window.screen as unknown as {
        width: number;
        height: number;
        isExtended?: boolean;
        availLeft?: number;
        availTop?: number;
      })
    : { width: 0, height: 0 },
): DisplayPolicy {
  if (screenLike.width <= 0 || screenLike.height <= 0) {
    return {
      supported: false,
      reason: "Screen metrics unavailable",
      singleDisplay: false,
    };
  }
  if (screenLike.isExtended === true) {
    return {
      supported: false,
      reason:
        "Multiple displays detected (screen.isExtended). Task 03 supports a single display only — move Looksy onto one screen and recalibrate.",
      singleDisplay: false,
    };
  }
  // availLeft/Top non-zero often indicates a non-primary origin in multi-monitor setups.
  const left = screenLike.availLeft ?? 0;
  const top = screenLike.availTop ?? 0;
  if (left < -1 || top < -1) {
    return {
      supported: false,
      reason:
        "Screen origin is not at (0,0); multi-monitor coordinate spaces are unsupported in Task 03.",
      singleDisplay: false,
    };
  }
  return {
    supported: true,
    reason: null,
    singleDisplay: true,
  };
}

/** Calibration-plane normalized → viewport CSS pixels using plane bounds. */
export function calibrationToScreenCss(
  point: Point2,
  plane: PlaneBounds,
): Point2 {
  return {
    x: plane.left + point.x * plane.width,
    y: plane.top + point.y * plane.height,
  };
}

/** Viewport CSS pixels → calibration-plane normalized (may leave [0,1]). */
export function screenCssToCalibration(
  css: Point2,
  plane: PlaneBounds,
): Point2 {
  return pixelToNormalized(css.x, css.y, plane.left, plane.top, plane.width, plane.height);
}

/**
 * Map screen CSS pixels to keyboard-plane normalized coords using the keyboard
 * container's bounds. Does not clamp — overshoot remains outside [0,1].
 */
export function screenCssToKeyboard(
  css: Point2,
  keyboardPlane: PlaneBounds,
): Point2 {
  if (keyboardPlane.width <= 0 || keyboardPlane.height <= 0) {
    throw new Error("Keyboard plane has non-positive size");
  }
  return pixelToNormalized(
    css.x,
    css.y,
    keyboardPlane.left,
    keyboardPlane.top,
    keyboardPlane.width,
    keyboardPlane.height,
  );
}

export function calibrationToKeyboard(
  point: Point2,
  calibrationPlane: PlaneBounds,
  keyboardPlane: PlaneBounds,
): Point2 {
  const css = calibrationToScreenCss(point, calibrationPlane);
  return screenCssToKeyboard(css, keyboardPlane);
}

export function boundsFromDomRect(rect: {
  left: number;
  top: number;
  width: number;
  height: number;
}): PlaneBounds {
  return {
    left: rect.left,
    top: rect.top,
    width: rect.width,
    height: rect.height,
  };
}

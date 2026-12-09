/**
 * Align keyboard CSS space with the calibration plane (Task 05.3g).
 */

import type { PlaneBounds } from "../gaze/types";

export const GEOMETRY_MISMATCH_PX = 2;

export type GeometryAlignReport = {
  plane: PlaneBounds;
  viewport: { width: number; height: number; originX: number; originY: number };
  devicePixelRatio: number;
  /** True when origin or size differs by more than {@link GEOMETRY_MISMATCH_PX}. */
  mismatch: boolean;
  delta: {
    originX: number;
    originY: number;
    width: number;
    height: number;
  };
  /**
   * Coordinate space both gaze and keys must use: plane size, origin at (0,0)
   * in the keyboard root (plane.left/top applied when positioning the root).
   */
  localPlane: PlaneBounds;
};

/**
 * Compare the live keyboard viewport (usually window.inner*) to the frozen
 * calibration plane. Always returns a localPlane at (0,0) with the plane's
 * width/height so mapping matches wet_refit plane-norm.
 */
export function alignKeyboardGeometry(options: {
  plane: PlaneBounds;
  viewportWidth: number;
  viewportHeight: number;
  viewportOriginX?: number;
  viewportOriginY?: number;
  devicePixelRatio?: number;
}): GeometryAlignReport {
  const originX = options.viewportOriginX ?? 0;
  const originY = options.viewportOriginY ?? 0;
  const dpr = options.devicePixelRatio ?? 1;
  const delta = {
    originX: options.plane.left - originX,
    originY: options.plane.top - originY,
    width: options.plane.width - options.viewportWidth,
    height: options.plane.height - options.viewportHeight,
  };
  const mismatch =
    Math.abs(delta.originX) > GEOMETRY_MISMATCH_PX ||
    Math.abs(delta.originY) > GEOMETRY_MISMATCH_PX ||
    Math.abs(delta.width) > GEOMETRY_MISMATCH_PX ||
    Math.abs(delta.height) > GEOMETRY_MISMATCH_PX;

  return {
    plane: { ...options.plane },
    viewport: {
      width: options.viewportWidth,
      height: options.viewportHeight,
      originX,
      originY,
    },
    devicePixelRatio: dpr,
    mismatch,
    delta,
    localPlane: {
      left: 0,
      top: 0,
      width: options.plane.width,
      height: options.plane.height,
    },
  };
}

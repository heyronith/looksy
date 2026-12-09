/**
 * Convert on-screen positions (CSS px / plane-norm) to visual degrees using the
 * confirmed physical display — not the simulator’s fixed layout (Task 05.3 / 05.3a).
 *
 * Gaze samples and key centres share {@link planeNormToDegrees}.
 */

import {
  signedAxisVisualAngleDegrees,
  type AngularGeometryContext,
  type PhysicalDisplayConfig,
} from "../gaze/physicalDisplayGeometry";
import type { PlaneBounds } from "../gaze/types";
import type { KeyRectPx } from "./keyboardLayout";

export type KeyCentreDegrees = {
  letter: string;
  x_deg: number;
  y_deg: number;
  norm_x: number;
  norm_y: number;
  cx_px: number;
  cy_px: number;
};

export function pxToPlaneNorm(
  xPx: number,
  yPx: number,
  plane: PlaneBounds,
): { x: number; y: number } {
  return {
    x: plane.width > 0 ? (xPx - plane.left) / plane.width : 0,
    y: plane.height > 0 ? (yPx - plane.top) / plane.height : 0,
  };
}

/** Map wet_refit plane-norm gaze → CSS px on the plane. */
export function planeNormToPx(
  norm: { x: number; y: number },
  plane: PlaneBounds,
): { x: number; y: number } {
  return {
    x: plane.left + norm.x * plane.width,
    y: plane.top + norm.y * plane.height,
  };
}

export function resolveAngularCtx(
  physical: PhysicalDisplayConfig,
  plane: PlaneBounds,
  ctx: AngularGeometryContext,
): AngularGeometryContext {
  if (
    ctx.quality === "unsupported" ||
    ctx.mmPerPxX == null ||
    ctx.eyeMm == null
  ) {
    return {
      quality: "ray_based",
      mmPerPxX: physical.widthMm / Math.max(1, plane.width),
      mmPerPxY: physical.heightMm / Math.max(1, plane.height),
      eyeMm: {
        x: physical.widthMm / 2,
        y: physical.heightMm / 2,
        z: physical.viewingDistanceMm,
      },
      note: "Fullscreen physical display mapping for keyboard degrees.",
    };
  }
  return ctx;
}

/**
 * Plane-normalized point → signed visual degrees from screen centre.
 * Same path for key centres and live gaze samples.
 */
export function planeNormToDegrees(
  norm: { x: number; y: number },
  plane: PlaneBounds,
  ctx: AngularGeometryContext,
): { x_deg: number; y_deg: number } {
  const ref = { x: 0.5, y: 0.5 };
  const x_deg =
    signedAxisVisualAngleDegrees({
      fromNorm: ref,
      toNorm: { x: norm.x, y: ref.y },
      axis: "x",
      plane,
      ctx,
    }) ?? 0;
  const y_deg =
    signedAxisVisualAngleDegrees({
      fromNorm: ref,
      toNorm: { x: ref.x, y: norm.y },
      axis: "y",
      plane,
      ctx,
    }) ?? 0;
  return { x_deg, y_deg };
}

/** CSS px on the plane → degrees (via plane-norm). */
export function pxToDegrees(
  xPx: number,
  yPx: number,
  plane: PlaneBounds,
  ctx: AngularGeometryContext,
): { x_deg: number; y_deg: number } {
  return planeNormToDegrees(pxToPlaneNorm(xPx, yPx, plane), plane, ctx);
}

/**
 * Letter key centres in degrees relative to screen centre, from live geometry.
 */
export function letterKeyCentresFromGeometry(options: {
  letters: KeyRectPx[];
  plane: PlaneBounds;
  ctx: AngularGeometryContext;
  physical: PhysicalDisplayConfig;
}): Record<string, KeyCentreDegrees> {
  const { letters, plane, physical } = options;
  const ctx = resolveAngularCtx(physical, plane, options.ctx);

  const out: Record<string, KeyCentreDegrees> = {};
  for (const k of letters) {
    if (k.kind !== "letter") continue;
    const norm = pxToPlaneNorm(k.cx, k.cy, plane);
    const { x_deg, y_deg } = planeNormToDegrees(norm, plane, ctx);
    out[k.id] = {
      letter: k.id,
      x_deg,
      y_deg,
      norm_x: norm.x,
      norm_y: norm.y,
      cx_px: k.cx,
      cy_px: k.cy,
    };
  }
  return out;
}

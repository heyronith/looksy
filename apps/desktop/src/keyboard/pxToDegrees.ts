/**
 * Convert on-screen key centres (CSS px) to visual degrees using the confirmed
 * physical display — not the simulator’s fixed layout (Task 05.3).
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

function makeFullscreenCtx(
  physical: PhysicalDisplayConfig,
  plane: PlaneBounds,
): AngularGeometryContext {
  return {
    quality: "ray_based",
    mmPerPxX: physical.widthMm / Math.max(1, plane.width),
    mmPerPxY: physical.heightMm / Math.max(1, plane.height),
    eyeMm: {
      x: physical.widthMm / 2,
      y: physical.heightMm / 2,
      z: physical.viewingDistanceMm,
    },
    note: "Fullscreen physical display mapping for keyboard key centres.",
  };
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
  const ctx =
    options.ctx.quality === "unsupported" ||
    options.ctx.mmPerPxX == null ||
    options.ctx.eyeMm == null
      ? makeFullscreenCtx(physical, plane)
      : options.ctx;

  const out: Record<string, KeyCentreDegrees> = {};
  const ref = { x: 0.5, y: 0.5 };
  for (const k of letters) {
    if (k.kind !== "letter") continue;
    const norm = pxToPlaneNorm(k.cx, k.cy, plane);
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

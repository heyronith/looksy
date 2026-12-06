/**
 * Fullscreen keyboard geometry in visual degrees (port of
 * ml/looksy_ml/decoder/geometry.py; same ray model as
 * gaze/physicalDisplayGeometry.ts).
 *
 * The keyboard plane spans the whole display (left = top = 0). The eye sits
 * `viewingDistanceMm` in front of the display centre. Degrees are signed
 * per-axis angles from the screen centre: +x right, +y down.
 */

import type { PhysicalDisplayConfig } from "../gaze/physicalDisplayGeometry";
import { loadCanonicalQwertyLayout } from "../lib/keyboardLayout";
import type { KeyCentreDegrees } from "./types";

export const DEFAULT_DISPLAY_WIDTH_MM = 345.0;
export const DEFAULT_DISPLAY_HEIGHT_MM = 215.0;
export const DEFAULT_VIEWING_DISTANCE_MM = 550.0;

export type DisplayMm = Pick<PhysicalDisplayConfig, "widthMm" | "heightMm" | "viewingDistanceMm">;

export const DEFAULT_DISPLAY_MM: DisplayMm = {
  widthMm: DEFAULT_DISPLAY_WIDTH_MM,
  heightMm: DEFAULT_DISPLAY_HEIGHT_MM,
  viewingDistanceMm: DEFAULT_VIEWING_DISTANCE_MM,
};

/** CSS-px rectangle of the fullscreen keyboard plane. */
export type PlanePx = { left: number; top: number; width: number; height: number };

type Vec3 = [number, number, number];

const RAD_TO_DEG = 180.0 / Math.PI;

function planePointMm(normX: number, normY: number, d: DisplayMm): Vec3 {
  return [normX * d.widthMm, normY * d.heightMm, 0.0];
}

function angleBetweenRaysDeg(eye: Vec3, a: Vec3, b: Vec3): number {
  const ax = a[0] - eye[0];
  const ay = a[1] - eye[1];
  const az = a[2] - eye[2];
  const bx = b[0] - eye[0];
  const by = b[1] - eye[1];
  const bz = b[2] - eye[2];
  const na = Math.hypot(ax, ay, az);
  const nb = Math.hypot(bx, by, bz);
  if (!(na > 0) || !(nb > 0)) return 0.0;
  const cos = Math.max(-1.0, Math.min(1.0, (ax * bx + ay * by + az * bz) / (na * nb)));
  return Math.acos(cos) * RAD_TO_DEG;
}

/** Signed axis angle between two plane-normalized points; +x right of ref, +y below. */
export function signedAxisVisualAngleDeg(
  fromNorm: { x: number; y: number },
  toNorm: { x: number; y: number },
  axis: "x" | "y",
  display: DisplayMm = DEFAULT_DISPLAY_MM,
): number {
  const a = { ...fromNorm };
  const b = { ...toNorm };
  if (axis === "x") {
    a.y = fromNorm.y;
    b.y = fromNorm.y;
  } else {
    a.x = fromNorm.x;
    b.x = fromNorm.x;
  }
  const eye: Vec3 = [display.widthMm / 2.0, display.heightMm / 2.0, display.viewingDistanceMm];
  const mag = angleBetweenRaysDeg(
    eye,
    planePointMm(a.x, a.y, display),
    planePointMm(b.x, b.y, display),
  );
  const delta = axis === "x" ? toNorm.x - fromNorm.x : toNorm.y - fromNorm.y;
  if (delta === 0) return 0.0;
  return mag * Math.sign(delta);
}

/** Plane-normalized point → degrees relative to the screen centre. */
export function normToDegrees(
  normX: number,
  normY: number,
  display: DisplayMm = DEFAULT_DISPLAY_MM,
): { x_deg: number; y_deg: number } {
  const ref = { x: 0.5, y: 0.5 };
  const to = { x: normX, y: normY };
  return {
    x_deg: signedAxisVisualAngleDeg(ref, to, "x", display),
    y_deg: signedAxisVisualAngleDeg(ref, to, "y", display),
  };
}

/** CSS px on the fullscreen plane → plane-normalized coordinates. */
export function pxToNorm(xPx: number, yPx: number, plane: PlanePx): { x: number; y: number } {
  return {
    x: plane.width > 0 ? (xPx - plane.left) / plane.width : 0.5,
    y: plane.height > 0 ? (yPx - plane.top) / plane.height : 0.5,
  };
}

/** CSS px on the fullscreen plane → degrees relative to the screen centre. */
export function pxToDegrees(
  xPx: number,
  yPx: number,
  plane: PlanePx,
  display: DisplayMm = DEFAULT_DISPLAY_MM,
): { x_deg: number; y_deg: number } {
  const n = pxToNorm(xPx, yPx, plane);
  return normToDegrees(n.x, n.y, display);
}

/** Convert a px gaze trace (same length arrays) to a degree trace. */
export function pxTraceToDegrees(
  trace: { t_ms: ArrayLike<number>; x_px: ArrayLike<number>; y_px: ArrayLike<number> },
  plane: PlanePx,
  display: DisplayMm = DEFAULT_DISPLAY_MM,
): { t_ms: number[]; x_deg: number[]; y_deg: number[] } {
  const n = trace.t_ms.length;
  const t_ms: number[] = new Array(n);
  const x_deg: number[] = new Array(n);
  const y_deg: number[] = new Array(n);
  for (let i = 0; i < n; i += 1) {
    const d = pxToDegrees(trace.x_px[i]!, trace.y_px[i]!, plane, display);
    t_ms[i] = trace.t_ms[i]!;
    x_deg[i] = d.x_deg;
    y_deg[i] = d.y_deg;
  }
  return { t_ms, x_deg, y_deg };
}

/** Letter label + plane-normalized key centre. */
export type KeyNorm = { label: string; x: number; y: number };

/** a–z key centres in degrees from plane-normalized key centres. */
export function keyCentresFromNorms(
  keys: readonly KeyNorm[],
  display: DisplayMm = DEFAULT_DISPLAY_MM,
): Record<string, KeyCentreDegrees> {
  const out: Record<string, KeyCentreDegrees> = {};
  for (const key of keys) {
    const label = key.label.trim().toLowerCase();
    if (label.length !== 1 || label < "a" || label > "z") continue;
    const { x_deg, y_deg } = normToDegrees(key.x, key.y, display);
    out[label] = { letter: label, x_deg, y_deg, norm_x: key.x, norm_y: key.y };
  }
  const missing = [..."abcdefghijklmnopqrstuvwxyz"].filter((ch) => !out[ch]);
  if (missing.length) {
    throw new Error(`Expected 26 letter keys; missing ${missing.join(",")}`);
  }
  return out;
}

/**
 * a–z key centres for on-screen letter keys given as CSS-px centres on the
 * fullscreen plane (e.g. `computeKeyboardGeometryPx(...).letters`).
 */
export function keyCentresFromPx(
  letters: ReadonlyArray<{ id: string; cx: number; cy: number }>,
  plane: PlanePx,
  display: DisplayMm = DEFAULT_DISPLAY_MM,
): Record<string, KeyCentreDegrees> {
  return keyCentresFromNorms(
    letters.map((k) => {
      const n = pxToNorm(k.cx, k.cy, plane);
      return { label: k.id, x: n.x, y: n.y };
    }),
    display,
  );
}

/** Python `letter_key_centres_deg()` — canonical QWERTY fixture, default display. */
export function letterKeyCentresDeg(
  display: DisplayMm = DEFAULT_DISPLAY_MM,
): Record<string, KeyCentreDegrees> {
  return keyCentresFromNorms(loadCanonicalQwertyLayout().keys, display);
}

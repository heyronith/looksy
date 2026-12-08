/**
 * Physical display → visual-angle helpers for Task 03.11.
 *
 * Degrees are computed as the angle between eye→target and eye→prediction rays
 * in a plane-aligned millimetre frame. Geometry is marked unsupported when the
 * operator has not confirmed physical dimensions, or approximate when the
 * plane does not cover the full measured display pixel extent.
 */

import type { PlaneBounds, Point2 } from "./types";
import type { WindowGeometrySnapshot } from "../lib/windowGeometry";

export type AngularGeometryQuality =
  | "ray_based"
  | "approximate_partial_plane"
  | "unsupported";

export type PhysicalDisplayConfig = {
  /** Active monitor width in millimetres (operator-entered). */
  widthMm: number;
  /** Active monitor height in millimetres (operator-entered). */
  heightMm: number;
  /** Eye-to-screen distance in millimetres. */
  viewingDistanceMm: number;
  /**
   * Operator explicitly confirmed the physical mm / distance values.
   * Silent defaults must not produce exact-degree claims.
   */
  confirmed: boolean;
  /** Optional key width in mm on the intended operating layout. */
  keyWidthMm?: number | null;
  /**
   * Eye offset from the geometric screen center in mm (right +, up +).
   * Null/omitted ⇒ assumed centered (documented assumption).
   */
  eyeOffsetMmX?: number | null;
  eyeOffsetMmY?: number | null;
};

export type FrozenDisplayGeometry = {
  window: WindowGeometrySnapshot;
  plane: PlaneBounds;
  camera: { widthPx: number; heightPx: number };
  devicePixelRatio: number;
};

export type AngularGeometryContext = {
  quality: AngularGeometryQuality;
  /** CSS px → mm along X using display width / display pixel width. */
  mmPerPxX: number | null;
  /** CSS px → mm along Y using display height / display pixel height. */
  mmPerPxY: number | null;
  /** Assumed eye position in plane mm coords (origin = plane top-left). */
  eyeMm: { x: number; y: number; z: number } | null;
  note: string;
};

function finitePositive(n: number | null | undefined): n is number {
  return n != null && Number.isFinite(n) && n > 0;
}

/** Build angular context from frozen window/plane + confirmed physical mm. */
export function buildAngularGeometryContext(options: {
  physical: PhysicalDisplayConfig;
  frozen: FrozenDisplayGeometry;
}): AngularGeometryContext {
  const { physical: p, frozen } = options;
  // Tauri inner sizes are physical pixels; plane bounds are CSS/layout px.
  const sf =
    frozen.window.scaleFactor > 0 ? frozen.window.scaleFactor : 1;
  const displayWpx = frozen.window.innerWidth / sf;
  const displayHpx = frozen.window.innerHeight / sf;
  if (
    !p.confirmed ||
    !finitePositive(p.widthMm) ||
    !finitePositive(p.heightMm) ||
    !finitePositive(p.viewingDistanceMm) ||
    !finitePositive(displayWpx) ||
    !finitePositive(displayHpx) ||
    !finitePositive(frozen.plane.width) ||
    !finitePositive(frozen.plane.height)
  ) {
    return {
      quality: "unsupported",
      mmPerPxX: null,
      mmPerPxY: null,
      eyeMm: null,
      note: p.confirmed
        ? "Angular geometry unsupported — non-finite or non-positive physical/display extents."
        : "Angular geometry unsupported — confirm operator-entered physical dimensions first.",
    };
  }

  const mmPerPxX = p.widthMm / displayWpx;
  const mmPerPxY = p.heightMm / displayHpx;
  // Plane origin relative to the display's CSS viewport (inner window).
  // In borderless fullscreen the plane should match the viewport; otherwise
  // we still map via getBoundingClientRect-style plane.left/top.
  const eyeOffsetX = p.eyeOffsetMmX ?? 0;
  const eyeOffsetY = p.eyeOffsetMmY ?? 0;
  // Screen center in the same display-mm frame (viewport origin).
  const displayCenterXmm = (displayWpx / 2) * mmPerPxX;
  const displayCenterYmm = (displayHpx / 2) * mmPerPxY;
  // Eye above the assumed screen-center (or offset); express eye XY in plane-local mm.
  const eyeDisplayXmm = displayCenterXmm + eyeOffsetX;
  const eyeDisplayYmm = displayCenterYmm - eyeOffsetY; // up + in eye frame → smaller CSS y
  const eyeMm = {
    x: eyeDisplayXmm - frozen.plane.left * mmPerPxX,
    y: eyeDisplayYmm - frozen.plane.top * mmPerPxY,
    z: p.viewingDistanceMm,
  };

  const coversDisplay =
    Math.abs(frozen.plane.left) <= 2 &&
    Math.abs(frozen.plane.top) <= 2 &&
    Math.abs(frozen.plane.width - displayWpx) <= 4 &&
    Math.abs(frozen.plane.height - displayHpx) <= 4;

  if (!coversDisplay) {
    return {
      quality: "approximate_partial_plane",
      mmPerPxX,
      mmPerPxY,
      eyeMm,
      note:
        "Partial-plane / off-fullscreen mapping — degrees use display mm scales and plane offset; mark approximate.",
    };
  }

  return {
    quality: "ray_based",
    mmPerPxX,
    mmPerPxY,
    eyeMm,
    note:
      p.eyeOffsetMmX != null || p.eyeOffsetMmY != null
        ? "Ray-based visual angles with operator eye offset from screen center."
        : "Ray-based visual angles assuming eye centered on the active display.",
  };
}

function planePointMm(
  norm: Point2,
  plane: PlaneBounds,
  mmPerPxX: number,
  mmPerPxY: number,
): { x: number; y: number; z: number } {
  return {
    x: norm.x * plane.width * mmPerPxX,
    y: norm.y * plane.height * mmPerPxY,
    z: 0,
  };
}

function angleBetweenRaysDeg(
  eye: { x: number; y: number; z: number },
  a: { x: number; y: number; z: number },
  b: { x: number; y: number; z: number },
): number | null {
  const ax = a.x - eye.x;
  const ay = a.y - eye.y;
  const az = a.z - eye.z;
  const bx = b.x - eye.x;
  const by = b.y - eye.y;
  const bz = b.z - eye.z;
  const na = Math.hypot(ax, ay, az);
  const nb = Math.hypot(bx, by, bz);
  if (!(na > 0) || !(nb > 0)) return null;
  const cos = Math.min(1, Math.max(-1, (ax * bx + ay * by + az * bz) / (na * nb)));
  return (Math.acos(cos) * 180) / Math.PI;
}

/**
 * Angle (degrees) between eye→target and eye→prediction rays.
 * Returns null when geometry quality is unsupported.
 */
export function angularErrorDegrees(options: {
  targetNorm: Point2;
  predNorm: Point2;
  plane: PlaneBounds;
  ctx: AngularGeometryContext;
}): number | null {
  const { ctx } = options;
  if (
    ctx.quality === "unsupported" ||
    ctx.mmPerPxX == null ||
    ctx.mmPerPxY == null ||
    ctx.eyeMm == null
  ) {
    return null;
  }
  const t = planePointMm(
    options.targetNorm,
    options.plane,
    ctx.mmPerPxX,
    ctx.mmPerPxY,
  );
  const p = planePointMm(
    options.predNorm,
    options.plane,
    ctx.mmPerPxX,
    ctx.mmPerPxY,
  );
  return angleBetweenRaysDeg(ctx.eyeMm, t, p);
}

/**
 * Axis-aligned visual angle (degrees) between two plane-normalized points
 * along X or Y — used for gain estimation vs known target separation.
 */
export function axisVisualAngleDegrees(options: {
  fromNorm: Point2;
  toNorm: Point2;
  axis: "x" | "y";
  plane: PlaneBounds;
  ctx: AngularGeometryContext;
}): number | null {
  const { ctx } = options;
  if (
    ctx.quality === "unsupported" ||
    ctx.mmPerPxX == null ||
    ctx.mmPerPxY == null ||
    ctx.eyeMm == null
  ) {
    return null;
  }
  const a = { ...options.fromNorm };
  const b = { ...options.toNorm };
  if (options.axis === "x") {
    a.y = options.fromNorm.y;
    b.y = options.fromNorm.y;
  } else {
    a.x = options.fromNorm.x;
    b.x = options.fromNorm.x;
  }
  return angularErrorDegrees({
    targetNorm: a,
    predNorm: b,
    plane: options.plane,
    ctx,
  });
}

/**
 * Signed axis visual angle (degrees): +x = prediction right of reference,
 * +y = prediction below reference (plane-normalized +y down).
 */
export function signedAxisVisualAngleDegrees(options: {
  fromNorm: Point2;
  toNorm: Point2;
  axis: "x" | "y";
  plane: PlaneBounds;
  ctx: AngularGeometryContext;
}): number | null {
  const mag = axisVisualAngleDegrees(options);
  if (mag == null) return null;
  const delta =
    options.axis === "x"
      ? options.toNorm.x - options.fromNorm.x
      : options.toNorm.y - options.fromNorm.y;
  if (delta === 0) return 0;
  return mag * Math.sign(delta);
}

/** Convert mean key width in mm → CSS px on the frozen plane (X scale). */
export function keyWidthPxFromPhysical(
  physical: PhysicalDisplayConfig,
  ctx: AngularGeometryContext,
): number | null {
  const mm = physical.keyWidthMm;
  if (mm == null || !finitePositive(mm) || ctx.mmPerPxX == null) return null;
  return mm / ctx.mmPerPxX;
}

/**
 * Legacy center-atan helper retained for smoke tests of scale magnitude.
 * Prefer {@link angularErrorDegrees} for reported feasibility degrees.
 */
export function pxToVisualDegrees(
  errorPx: number,
  options: {
    planeWidthPx: number;
    displayWidthMm: number;
    viewingDistanceMm: number;
  },
): number | null {
  if (
    !(options.planeWidthPx > 0) ||
    !(options.displayWidthMm > 0) ||
    !(options.viewingDistanceMm > 0) ||
    !Number.isFinite(errorPx)
  ) {
    return null;
  }
  const mmPerPx = options.displayWidthMm / options.planeWidthPx;
  const errorMm = Math.abs(errorPx) * mmPerPx;
  return (Math.atan(errorMm / options.viewingDistanceMm) * 180) / Math.PI;
}

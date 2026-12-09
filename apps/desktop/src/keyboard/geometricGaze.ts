/**
 * Full 3D geometric gaze (Task 05.6f) — parallel to WET/refit, not used for typing.
 *
 * Eye position from iris distance + face centre in frame; gaze direction from
 * iris-vs-eye-corners plus head yaw/pitch; ray cast onto the screen plane;
 * optional affine from the same 25 calibration dots.
 */

import type {
  AngularGeometryContext,
  PhysicalDisplayConfig,
} from "../gaze/physicalDisplayGeometry";
import { applyAffine2x3Flat, fitLsAllAffine2d } from "../gaze/webEyeTrackSpikeRefit";
import type { PlaneBounds } from "../gaze/types";
import type { FaceFeaturesV1, LandmarkPoint } from "../tracking/types";
import { faceCentreNorm } from "./sessionQuality";

/** Degrees of visual angle corresponding to iris at the outer eye corner. */
const IRIS_TO_CORNER_DEG = 28;

function meanPoint(
  pts: readonly LandmarkPoint[],
): { x: number; y: number } | null {
  if (!pts.length) return null;
  let sx = 0;
  let sy = 0;
  let n = 0;
  for (const p of pts) {
    if (!(Number.isFinite(p.x) && Number.isFinite(p.y))) continue;
    sx += p.x;
    sy += p.y;
    n += 1;
  }
  if (!n) return null;
  return { x: sx / n, y: sy / n };
}

/**
 * Iris offset within one eye → local yaw/pitch degrees.
 * +yaw = look right, +pitch = look down (screen +y).
 */
export function irisLocalGazeDeg(
  eye: readonly LandmarkPoint[],
  iris: readonly LandmarkPoint[],
): { yawDeg: number; pitchDeg: number } | null {
  if (eye.length < 2 || iris.length < 1) return null;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of eye) {
    if (!(Number.isFinite(p.x) && Number.isFinite(p.y))) continue;
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  const irisC = meanPoint(iris);
  if (!irisC || !(maxX > minX) || !(maxY > minY)) return null;
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const halfW = (maxX - minX) / 2;
  const halfH = (maxY - minY) / 2;
  const nx = halfW > 0 ? (irisC.x - cx) / halfW : 0;
  const ny = halfH > 0 ? (irisC.y - cy) / halfH : 0;
  return {
    yawDeg: nx * IRIS_TO_CORNER_DEG,
    pitchDeg: ny * IRIS_TO_CORNER_DEG,
  };
}

/** Binocular mean of left/right iris-local gaze. */
export function binocularIrisGazeDeg(
  features: FaceFeaturesV1,
): { yawDeg: number; pitchDeg: number } | null {
  const L = irisLocalGazeDeg(features.left_eye, features.left_iris);
  const R = irisLocalGazeDeg(features.right_eye, features.right_iris);
  if (L && R) {
    return {
      yawDeg: (L.yawDeg + R.yawDeg) / 2,
      pitchDeg: (L.pitchDeg + R.pitchDeg) / 2,
    };
  }
  return L ?? R;
}

/**
 * Cast a gaze ray from eye (plane mm, z = distance) with yaw/pitch degrees
 * onto the screen plane z = 0. Returns plane-normalized hit, or null.
 */
export function rayHitPlaneNorm(options: {
  eyeMm: { x: number; y: number; z: number };
  yawDeg: number;
  pitchDeg: number;
  plane: PlaneBounds;
  mmPerPxX: number;
  mmPerPxY: number;
}): { x: number; y: number } | null {
  const yaw = (options.yawDeg * Math.PI) / 180;
  const pitch = (options.pitchDeg * Math.PI) / 180;
  // Eye looks toward −z (screen). +yaw → +x, +pitch → +y (down on CSS plane).
  const dir = {
    x: Math.sin(yaw) * Math.cos(pitch),
    y: Math.sin(pitch),
    z: -Math.cos(yaw) * Math.cos(pitch),
  };
  if (!(Math.abs(dir.z) > 1e-6)) return null;
  const t = -options.eyeMm.z / dir.z;
  if (!(t > 0)) return null;
  const hitX = options.eyeMm.x + t * dir.x;
  const hitY = options.eyeMm.y + t * dir.y;
  const { plane, mmPerPxX, mmPerPxY } = options;
  if (!(mmPerPxX > 0 && mmPerPxY > 0 && plane.width > 0 && plane.height > 0)) {
    return null;
  }
  return {
    x: hitX / (plane.width * mmPerPxX),
    y: hitY / (plane.height * mmPerPxY),
  };
}

/**
 * Raw geometric plane-norm gaze (pre-affine) from face features + distance.
 */
export function estimateGeometricPlaneNorm(options: {
  features: FaceFeaturesV1;
  distanceMm: number;
  physical: PhysicalDisplayConfig;
  plane: PlaneBounds;
  ctx: AngularGeometryContext;
}): { x: number; y: number } | null {
  const { features, distanceMm, plane, ctx } = options;
  if (
    !(distanceMm > 0) ||
    ctx.mmPerPxX == null ||
    ctx.mmPerPxY == null ||
    ctx.eyeMm == null ||
    ctx.quality === "unsupported"
  ) {
    return null;
  }
  const face = faceCentreNorm(features.face_landmarks);
  const iris = binocularIrisGazeDeg(features);
  if (!face || !iris) return null;

  // Lateral eye position: shift the assumed screen-center eye by face offset
  // in the camera frame, scaled by distance / typical FOV (~60° horizontal).
  const faceDx = face.x - 0.5;
  const faceDy = face.y - 0.5;
  const fovHalfRad = (30 * Math.PI) / 180;
  const eyeMm = {
    x: ctx.eyeMm.x + Math.tan(faceDx * 2 * fovHalfRad) * distanceMm,
    y: ctx.eyeMm.y + Math.tan(faceDy * 2 * fovHalfRad) * distanceMm,
    z: distanceMm,
  };

  const head = features.head_pose;
  const yawDeg = iris.yawDeg + (head?.yaw ?? 0);
  const pitchDeg = iris.pitchDeg + (head?.pitch ?? 0);

  return rayHitPlaneNorm({
    eyeMm,
    yawDeg,
    pitchDeg,
    plane,
    mmPerPxX: ctx.mmPerPxX,
    mmPerPxY: ctx.mmPerPxY,
  });
}

/** Fit OLS affine geometric-raw → calib targets (same 25 dots as wet_refit). */
export function fitGeometricRefitAffine(
  pairs: readonly {
    id: string;
    raw: { x: number; y: number };
    target: { x: number; y: number };
  }[],
): number[] | null {
  if (pairs.length < 3) return null;
  try {
    const fit = fitLsAllAffine2d({
      points: pairs.map((p) => ({
        id: p.id,
        src: p.raw,
        dst: p.target,
      })),
    });
    return fit.matrixFlat;
  } catch {
    return null;
  }
}

export function applyGeometricRefit(
  raw: { x: number; y: number },
  matrixFlat: number[] | null | undefined,
): { x: number; y: number } {
  if (!matrixFlat || matrixFlat.length < 6) return raw;
  return applyAffine2x3Flat(matrixFlat, raw);
}

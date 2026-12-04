import type { FrameSize } from "./frameGeometry";
import { isUsableFrameSize, toPixelCoords } from "./frameGeometry";
import {
  FEATURE_NAMES,
  MESH,
  type FaceFeaturesV1,
  type GazeFeatureSample,
  type Point2,
} from "./types";

const BLINK_OPENNESS_MAX = 0.32;
const LOW_OPENNESS = 0.45;
/** Minimum normalized-axis span (unit square). */
const MIN_NORM_SPAN = 1e-4;
/** Minimum pixel eye span before geometry is degenerate. */
const MIN_PIXEL_SPAN = 1.0;
/**
 * Floor for vertical eyelid opening relative to horizontal eye width
 * (avoids amplifying noise under partial closure).
 */
const MIN_V_TO_H_RATIO = 0.15;

export type ExtractGazeOptions = {
  /** Actual camera frame size in pixels (from tracking metrics). */
  frame?: FrameSize | null;
};

function centroid(points: { x: number; y: number }[]): Point2 | null {
  if (!points.length) return null;
  let sx = 0;
  let sy = 0;
  for (const p of points) {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return null;
    sx += p.x;
    sy += p.y;
  }
  return { x: sx / points.length, y: sy / points.length };
}

function meshPoint(
  landmarks: FaceFeaturesV1["face_landmarks"],
  index: number,
): Point2 | null {
  const p = landmarks[index];
  if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return null;
  return { x: p.x, y: p.y };
}

function irisCenter(
  features: FaceFeaturesV1,
  side: "left" | "right",
): Point2 | null {
  const meshIdx = side === "left" ? MESH.LEFT_IRIS_CENTER : MESH.RIGHT_IRIS_CENTER;
  const fromMesh = meshPoint(features.face_landmarks, meshIdx);
  if (fromMesh) return fromMesh;
  const arr = side === "left" ? features.left_iris : features.right_iris;
  return centroid(arr);
}

/**
 * Anatomical outer/inner corners. Landmark correspondence:
 * - Left: 33 outer (temporal), 133 inner (nasal)
 * - Right: 263 outer (temporal), 362 inner (nasal)
 */
function eyeCorners(
  features: FaceFeaturesV1,
  side: "left" | "right",
): { outer: Point2; inner: Point2 } | null {
  if (side === "left") {
    const outer = meshPoint(features.face_landmarks, MESH.LEFT_EYE_OUTER);
    const inner = meshPoint(features.face_landmarks, MESH.LEFT_EYE_INNER);
    if (outer && inner) return { outer, inner };
  } else {
    const outer = meshPoint(features.face_landmarks, MESH.RIGHT_EYE_OUTER);
    const inner = meshPoint(features.face_landmarks, MESH.RIGHT_EYE_INNER);
    if (outer && inner) return { outer, inner };
  }
  const eye = side === "left" ? features.left_eye : features.right_eye;
  if (eye.length < 2) return null;
  let minX = eye[0]!;
  let maxX = eye[0]!;
  for (const p of eye) {
    if (p.x < minX.x) minX = p;
    if (p.x > maxX.x) maxX = p;
  }
  return side === "left"
    ? { outer: minX, inner: maxX }
    : { outer: maxX, inner: minX };
}

function eyelidPoints(
  features: FaceFeaturesV1,
  side: "left" | "right",
): { upper: Point2; lower: Point2 } | null {
  const upperIdx =
    side === "left" ? MESH.LEFT_EYE_UPPER : MESH.RIGHT_EYE_UPPER;
  const lowerIdx =
    side === "left" ? MESH.LEFT_EYE_LOWER : MESH.RIGHT_EYE_LOWER;
  const upper = meshPoint(features.face_landmarks, upperIdx);
  const lower = meshPoint(features.face_landmarks, lowerIdx);
  if (upper && lower) return { upper, lower };
  const eye = side === "left" ? features.left_eye : features.right_eye;
  if (eye.length < 2) return null;
  let minY = eye[0]!;
  let maxY = eye[0]!;
  for (const p of eye) {
    if (p.y < minY.y) minY = p;
    if (p.y > maxY.y) maxY = p;
  }
  return { upper: minY, lower: maxY };
}

/**
 * Gaze-centric iris ratios.
 *
 * +u = right of eye midpoint, +v = below midpoint (image-relative directions —
 * not physical screen gaze).
 *
 * With known camera pixels: geometry is computed in pixel-equivalent space so
 * non-square frames stay isotropic. Vertical scale uses eyelid opening floored
 * relative to horizontal width to avoid noise under partial closure.
 *
 * Without frame size: uses a per-axis normalized convention (x-only / y-only
 * denominators) — never Math.hypot across mixed axes.
 */
export function irisInEyeGazeCentric(
  iris: Point2,
  corners: { outer: Point2; inner: Point2 },
  lids: { upper: Point2; lower: Point2 } | null,
  frame: FrameSize | null,
): { u: number; v: number; note: string } | null {
  if (isUsableFrameSize(frame)) {
    const i = toPixelCoords(iris, frame!);
    const o = toPixelCoords(corners.outer, frame!);
    const n = toPixelCoords(corners.inner, frame!);
    const midX = (o.x + n.x) / 2;
    const midY = (o.y + n.y) / 2;
    const horizSpan = Math.hypot(n.x - o.x, n.y - o.y);
    if (horizSpan < MIN_PIXEL_SPAN) return null;

    let vScale = horizSpan; // safe isotropic fallback in pixel space
    let note =
      "Pixel-space geometry with horizontal-span v fallback (eyelids unavailable/degenerate).";
    if (lids) {
      const up = toPixelCoords(lids.upper, frame!);
      const lo = toPixelCoords(lids.lower, frame!);
      const lidSpan = Math.abs(lo.y - up.y);
      const floored = Math.max(lidSpan, horizSpan * MIN_V_TO_H_RATIO);
      if (lidSpan >= MIN_PIXEL_SPAN * 0.25) {
        vScale = floored;
        note =
          lidSpan < horizSpan * MIN_V_TO_H_RATIO
            ? "Pixel-space geometry; eyelid opening floored vs eye width (partial closure)."
            : "Pixel-space isotropic geometry using eyelid opening for v.";
      }
    }
    const u = (i.x - midX) / horizSpan;
    const v = (i.y - midY) / vScale;
    if (![u, v].every(Number.isFinite)) return null;
    return { u, v, note };
  }

  // Dimensionless per-axis convention when camera size is unknown.
  const midX = (corners.outer.x + corners.inner.x) / 2;
  const midY = (corners.outer.y + corners.inner.y) / 2;
  const dx = Math.abs(corners.inner.x - corners.outer.x);
  if (dx < MIN_NORM_SPAN) return null;
  let dy = dx;
  let note =
    "Normalized per-axis geometry (frame size unknown); x-only / y-only scales — not isotropic.";
  if (lids) {
    const lid = Math.abs(lids.lower.y - lids.upper.y);
    dy = Math.max(lid, dx * MIN_V_TO_H_RATIO);
    if (lid < MIN_NORM_SPAN) {
      dy = dx;
      note =
        "Normalized per-axis geometry; degenerate eyelids → horizontal x-span used for v.";
    } else if (lid < dx * MIN_V_TO_H_RATIO) {
      note =
        "Normalized per-axis geometry; eyelid opening floored vs eye width.";
    } else {
      note = "Normalized per-axis geometry with eyelid y-scale for v.";
    }
  }
  const u = (iris.x - midX) / dx;
  const v = (iris.y - midY) / dy;
  if (![u, v].every(Number.isFinite)) return null;
  return { u, v, note };
}

/**
 * Extract a calibration feature sample from FaceFeaturesV1.
 *
 * Pass the same `frame` size used for live inference so collection and
 * estimation share identical geometry conventions.
 */
export function extractGazeFeatures(
  features: FaceFeaturesV1 | null,
  options: ExtractGazeOptions = {},
): GazeFeatureSample {
  const frame = isUsableFrameSize(options.frame) ? options.frame! : null;

  if (!features || features.face_landmarks.length === 0) {
    return {
      timestamp_ms: features?.timestamp_ms ?? 0,
      validity: "no_face",
      vector: null,
      leftIris: null,
      rightIris: null,
      notes: ["No face landmarks in this frame (observed absence)."],
    };
  }

  const notes: string[] = [];
  if (frame) {
    notes.push(
      `Camera frame ${frame.widthPx}×${frame.heightPx}px used for isotropic eye geometry.`,
    );
  } else {
    notes.push(
      "Camera frame size unavailable — using per-axis normalized geometry (not isotropic).",
    );
  }

  const leftIris = irisCenter(features, "left");
  const rightIris = irisCenter(features, "right");
  const leftCorners = eyeCorners(features, "left");
  const rightCorners = eyeCorners(features, "right");
  const leftLids = eyelidPoints(features, "left");
  const rightLids = eyelidPoints(features, "right");

  const openL = features.left_eye_openness;
  const openR = features.right_eye_openness;
  const openAvg =
    openL != null && openR != null
      ? (openL + openR) / 2
      : openL ?? openR ?? null;

  if (openAvg != null && openAvg < BLINK_OPENNESS_MAX) {
    return {
      timestamp_ms: features.timestamp_ms,
      validity: "blink",
      vector: null,
      leftIris,
      rightIris,
      notes: [
        "Blink / closed eyes inferred from MediaPipe eyeBlink blendshapes (heuristic threshold).",
      ],
    };
  }

  if (!leftIris && !rightIris) {
    return {
      timestamp_ms: features.timestamp_ms,
      validity: "missing_iris",
      vector: null,
      leftIris: null,
      rightIris: null,
      notes: ["Iris landmarks missing (observed)."],
    };
  }

  if (openAvg != null && openAvg < LOW_OPENNESS) {
    return {
      timestamp_ms: features.timestamp_ms,
      validity: "low_openness",
      vector: null,
      leftIris,
      rightIris,
      notes: ["Eye openness below calibration threshold (blendshape heuristic)."],
    };
  }

  let leftUV: { u: number; v: number; note: string } | null = null;
  let rightUV: { u: number; v: number; note: string } | null = null;
  if (leftIris && leftCorners) {
    leftUV = irisInEyeGazeCentric(leftIris, leftCorners, leftLids, frame);
  }
  if (rightIris && rightCorners) {
    rightUV = irisInEyeGazeCentric(rightIris, rightCorners, rightLids, frame);
  }

  if (!leftUV && !rightUV) {
    return {
      timestamp_ms: features.timestamp_ms,
      validity: "degenerate_eye",
      vector: null,
      leftIris,
      rightIris,
      notes: ["Could not form eye-normalized iris ratios (degenerate geometry)."],
    };
  }

  const lu = leftUV?.u ?? rightUV!.u;
  const lv = leftUV?.v ?? rightUV!.v;
  const ru = rightUV?.u ?? leftUV!.u;
  const rv = rightUV?.v ?? leftUV!.v;
  if (!leftUV || !rightUV) {
    notes.push(
      "One iris/eye ratio missing — mirrored from the available eye (inferred).",
    );
  }
  if (leftUV) notes.push(`Left eye: ${leftUV.note}`);
  if (rightUV) notes.push(`Right eye: ${rightUV.note}`);

  let iod = 0;
  if (leftIris && rightIris) {
    if (frame) {
      const a = toPixelCoords(leftIris, frame);
      const b = toPixelCoords(rightIris, frame);
      iod = Math.hypot(a.x - b.x, a.y - b.y) / frame.widthPx;
      notes.push("IOD is pixel-space distance / frame width (dimensionless scale).");
    } else {
      iod = Math.abs(leftIris.x - rightIris.x);
      notes.push("IOD is |Δx| in normalized image coords (frame size unknown).");
    }
  } else if (leftCorners && rightCorners) {
    const lc = {
      x: (leftCorners.outer.x + leftCorners.inner.x) / 2,
      y: (leftCorners.outer.y + leftCorners.inner.y) / 2,
    };
    const rc = {
      x: (rightCorners.outer.x + rightCorners.inner.x) / 2,
      y: (rightCorners.outer.y + rightCorners.inner.y) / 2,
    };
    if (frame) {
      const a = toPixelCoords(lc, frame);
      const b = toPixelCoords(rc, frame);
      iod = Math.hypot(a.x - b.x, a.y - b.y) / frame.widthPx;
    } else {
      iod = Math.abs(lc.x - rc.x);
    }
    notes.push("IOD from eye-corner midpoints.");
  }

  const face = centroid(features.face_landmarks);
  const faceCx = face?.x ?? 0.5;
  const faceCy = face?.y ?? 0.5;
  notes.push("Face center is the mean of MediaPipe face mesh points (observed).");

  const pose = features.head_pose;
  const yawNorm = pose ? Math.min(1, Math.max(0, (pose.yaw + 45) / 90)) : 0.5;
  const pitchNorm = pose
    ? Math.min(1, Math.max(0, (pose.pitch + 45) / 90))
    : 0.5;
  const rollNorm = pose ? Math.min(1, Math.max(0, (pose.roll + 45) / 90)) : 0.5;
  if (pose) {
    notes.push(
      "Head pose yaw/pitch/roll are YXZ Euler degrees from the MediaPipe facial matrix (Task 03.10; experimental proxy).",
    );
  } else {
    notes.push("Head pose unavailable — neutral defaults used (inferred).");
  }

  const irisCoverage =
    leftIris && rightIris ? 1 : leftIris || rightIris ? 0.5 : 0;

  const vector = [
    lu,
    lv,
    ru,
    rv,
    (lu + ru) / 2,
    (lv + rv) / 2,
    iod,
    faceCx,
    faceCy,
    yawNorm,
    pitchNorm,
    rollNorm,
    openAvg ?? 0.8,
    irisCoverage,
  ];

  if (vector.length !== FEATURE_NAMES.length) {
    throw new Error("Feature vector length mismatch");
  }

  notes.push(
    "Iris u/v are image-relative gaze-centric ratios (+u right, +v down) — geometric inference, not physical screen gaze / optical axis.",
  );

  return {
    timestamp_ms: features.timestamp_ms,
    validity: "valid",
    vector,
    leftIris,
    rightIris,
    notes,
  };
}

export function isUsableForCalibration(sample: GazeFeatureSample): boolean {
  return sample.validity === "valid" && sample.vector !== null;
}

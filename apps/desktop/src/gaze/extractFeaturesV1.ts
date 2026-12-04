/**
 * Legacy Task 03 feature extractor (pre–03.6), preserved for signal audit.
 *
 * Differences vs current v2 (`extractFeatures.ts`):
 * - Iris u/v are along the outer→inner eye segment (local eye frame), not
 *   gaze-centric image axes (+u right, +v down).
 * - Uses Math.hypot on normalized image coords (not camera-aspect isotropic).
 * - No eyelid / frame-size vertical scaling.
 *
 * Diagnostic only — does not change FEATURE_SCHEMA_VERSION.
 */
import {
  FEATURE_NAMES,
  MESH,
  type FaceFeaturesV1,
  type GazeFeatureSample,
  type Point2,
} from "./types";

const BLINK_OPENNESS_MAX = 0.32;
const LOW_OPENNESS = 0.45;
const MIN_EYE_SPAN = 1e-4;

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

/**
 * Normalize iris position inside the eye segment (outer→inner).
 * This is a geometric ratio in the image plane — not a measured optical gaze angle.
 */
function irisInEye(
  iris: Point2,
  corners: { outer: Point2; inner: Point2 },
): { u: number; v: number } | null {
  const dx = corners.inner.x - corners.outer.x;
  const dy = corners.inner.y - corners.outer.y;
  const span = Math.hypot(dx, dy);
  if (span < MIN_EYE_SPAN) return null;
  const ux = dx / span;
  const uy = dy / span;
  const vx = -uy;
  const vy = ux;
  const rx = iris.x - corners.outer.x;
  const ry = iris.y - corners.outer.y;
  const u = (rx * ux + ry * uy) / span;
  const v = (rx * vx + ry * vy) / span;
  if (![u, v].every(Number.isFinite)) return null;
  return { u, v };
}

function clamp01(v: number): number {
  return Math.min(1, Math.max(0, v));
}

/** Legacy v1 extractor for Task 03.7 A/B comparison on identical observations. */
export function extractGazeFeaturesV1(
  features: FaceFeaturesV1 | null,
): GazeFeatureSample {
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
  const leftIris = irisCenter(features, "left");
  const rightIris = irisCenter(features, "right");
  const leftCorners = eyeCorners(features, "left");
  const rightCorners = eyeCorners(features, "right");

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

  let leftUV: { u: number; v: number } | null = null;
  let rightUV: { u: number; v: number } | null = null;
  if (leftIris && leftCorners) {
    leftUV = irisInEye(leftIris, leftCorners);
  }
  if (rightIris && rightCorners) {
    rightUV = irisInEye(rightIris, rightCorners);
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

  // Fill missing eye with the available one so the vector stays fixed-length.
  const lu = leftUV?.u ?? rightUV!.u;
  const lv = leftUV?.v ?? rightUV!.v;
  const ru = rightUV?.u ?? leftUV!.u;
  const rv = rightUV?.v ?? leftUV!.v;
  if (!leftUV || !rightUV) {
    notes.push("One iris/eye ratio missing — mirrored from the available eye (inferred).");
  }

  let iod = 0;
  if (leftIris && rightIris) {
    iod = Math.hypot(leftIris.x - rightIris.x, leftIris.y - rightIris.y);
  } else if (leftCorners && rightCorners) {
    const lc = {
      x: (leftCorners.outer.x + leftCorners.inner.x) / 2,
      y: (leftCorners.outer.y + leftCorners.inner.y) / 2,
    };
    const rc = {
      x: (rightCorners.outer.x + rightCorners.inner.x) / 2,
      y: (rightCorners.outer.y + rightCorners.inner.y) / 2,
    };
    iod = Math.hypot(lc.x - rc.x, lc.y - rc.y);
    notes.push("IOD from eye-corner midpoints (observed geometry).");
  }
  notes.push("IOD is an image-plane distance (observed), not metric depth.");

  const face = centroid(features.face_landmarks);
  const faceCx = face?.x ?? 0.5;
  const faceCy = face?.y ?? 0.5;
  notes.push("Face center is the mean of MediaPipe face mesh points (observed).");

  const pose = features.head_pose;
  const yawNorm = pose ? clamp01((pose.yaw + 45) / 90) : 0.5;
  const pitchNorm = pose ? clamp01((pose.pitch + 45) / 90) : 0.5;
  const rollNorm = pose ? clamp01((pose.roll + 45) / 90) : 0.5;
  if (pose) {
    notes.push(
      "Head pose yaw/pitch/roll are heuristic Euler angles from the facial matrix (inferred, experimental).",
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
    "Legacy v1: iris u/v along outer→inner eye segment (geometric inference, not optical axis / image-relative gaze).",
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

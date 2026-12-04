import {
  FEATURE_NAMES,
  MESH,
  type FaceFeaturesV1,
  type GazeFeatureSample,
  type GazeFeatureValidity,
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

/** Vertical eyelid opening in image coords (down positive). */
function eyeVerticalSpan(
  features: FaceFeaturesV1,
  side: "left" | "right",
): number | null {
  const upperIdx =
    side === "left" ? MESH.LEFT_EYE_UPPER : MESH.RIGHT_EYE_UPPER;
  const lowerIdx =
    side === "left" ? MESH.LEFT_EYE_LOWER : MESH.RIGHT_EYE_LOWER;
  const upper = meshPoint(features.face_landmarks, upperIdx);
  const lower = meshPoint(features.face_landmarks, lowerIdx);
  if (upper && lower) {
    const span = Math.abs(lower.y - upper.y);
    return span >= MIN_EYE_SPAN ? span : null;
  }
  const eye = side === "left" ? features.left_eye : features.right_eye;
  if (eye.length < 2) return null;
  let minY = eye[0]!.y;
  let maxY = eye[0]!.y;
  for (const p of eye) {
    minY = Math.min(minY, p.y);
    maxY = Math.max(maxY, p.y);
  }
  const span = maxY - minY;
  return span >= MIN_EYE_SPAN ? span : null;
}

/**
 * Gaze-centric iris ratios in the image plane.
 *
 * +u = iris right of eye midpoint (conjugate look-right)
 * +v = iris below eye midpoint (conjugate look-down)
 *
 * Both eyes share image axes so conjugate movements agree in sign.
 * Horizontal scale = outer↔inner span; vertical scale = eyelid opening
 * when available (aspect-aware), else falls back to horizontal span.
 */
export function irisInEyeGazeCentric(
  iris: Point2,
  corners: { outer: Point2; inner: Point2 },
  verticalSpan: number | null,
): { u: number; v: number } | null {
  const midX = (corners.outer.x + corners.inner.x) / 2;
  const midY = (corners.outer.y + corners.inner.y) / 2;
  const horizSpan = Math.hypot(
    corners.inner.x - corners.outer.x,
    corners.inner.y - corners.outer.y,
  );
  if (horizSpan < MIN_EYE_SPAN) return null;
  const vScale =
    verticalSpan != null && verticalSpan >= MIN_EYE_SPAN
      ? verticalSpan
      : horizSpan;
  const u = (iris.x - midX) / horizSpan;
  const v = (iris.y - midY) / vScale;
  if (![u, v].every(Number.isFinite)) return null;
  return { u, v };
}

/**
 * Extract a calibration feature sample from FaceFeaturesV1.
 *
 * Returns validity codes for blink / missing iris / tracking loss so callers
 * can reject frames during calibration instead of silently fitting garbage.
 */
export function extractGazeFeatures(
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
  const leftVSpan = eyeVerticalSpan(features, "left");
  const rightVSpan = eyeVerticalSpan(features, "right");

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
    leftUV = irisInEyeGazeCentric(leftIris, leftCorners, leftVSpan);
  }
  if (rightIris && rightCorners) {
    rightUV = irisInEyeGazeCentric(rightIris, rightCorners, rightVSpan);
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
    notes.push(
      "One iris/eye ratio missing — mirrored from the available eye (inferred).",
    );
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
  const yawNorm = pose ? Math.min(1, Math.max(0, (pose.yaw + 45) / 90)) : 0.5;
  const pitchNorm = pose
    ? Math.min(1, Math.max(0, (pose.pitch + 45) / 90))
    : 0.5;
  const rollNorm = pose ? Math.min(1, Math.max(0, (pose.roll + 45) / 90)) : 0.5;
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
    "Iris u/v are gaze-centric image ratios (+u right, +v down) scaled by eye span / eyelid opening — geometric inference, not optical axis.",
  );

  const validity: GazeFeatureValidity = "valid";
  return {
    timestamp_ms: features.timestamp_ms,
    validity,
    vector,
    leftIris,
    rightIris,
    notes,
  };
}

export function isUsableForCalibration(sample: GazeFeatureSample): boolean {
  return sample.validity === "valid" && sample.vector !== null;
}

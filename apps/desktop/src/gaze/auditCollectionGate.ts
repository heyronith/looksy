import { MESH, type FaceFeaturesV1 } from "./types";

/**
 * Extractor-independent collection gate for signal audit.
 * Does **not** require successful iris u/v geometry (v1/v2/minimal decide that later).
 */
export type AuditGateResult =
  | { ok: true }
  | {
      ok: false;
      reason:
        | "no_face"
        | "blink"
        | "low_openness"
        | "missing_iris"
        | "null_frame";
    };

const BLINK_OPENNESS_MAX = 0.32;
const LOW_OPENNESS = 0.45;

function meshOk(
  landmarks: FaceFeaturesV1["face_landmarks"],
  index: number,
): boolean {
  const p = landmarks[index];
  return !!p && Number.isFinite(p.x) && Number.isFinite(p.y);
}

export function auditCollectionGate(
  features: FaceFeaturesV1 | null,
): AuditGateResult {
  if (!features) return { ok: false, reason: "null_frame" };
  if (!features.face_landmarks.length) return { ok: false, reason: "no_face" };

  const openL = features.left_eye_openness;
  const openR = features.right_eye_openness;
  const openAvg =
    openL != null && openR != null
      ? (openL + openR) / 2
      : openL ?? openR ?? null;
  if (openAvg != null && openAvg < BLINK_OPENNESS_MAX) {
    return { ok: false, reason: "blink" };
  }
  if (openAvg != null && openAvg < LOW_OPENNESS) {
    return { ok: false, reason: "low_openness" };
  }

  const left =
    meshOk(features.face_landmarks, MESH.LEFT_IRIS_CENTER) ||
    features.left_iris.length > 0;
  const right =
    meshOk(features.face_landmarks, MESH.RIGHT_IRIS_CENTER) ||
    features.right_iris.length > 0;
  if (!left && !right) return { ok: false, reason: "missing_iris" };
  return { ok: true };
}

/** Image-plane iris motion (extractor-independent), for fixation stability. */
export function irisCentersMotion(
  prev: FaceFeaturesV1,
  next: FaceFeaturesV1,
): number | null {
  const pts = (f: FaceFeaturesV1) => {
    const l = f.face_landmarks[MESH.LEFT_IRIS_CENTER];
    const r = f.face_landmarks[MESH.RIGHT_IRIS_CENTER];
    if (
      !l ||
      !r ||
      ![l.x, l.y, r.x, r.y].every(Number.isFinite)
    ) {
      return null;
    }
    return [l.x, l.y, r.x, r.y] as const;
  };
  const a = pts(prev);
  const b = pts(next);
  if (!a || !b) return null;
  let s = 0;
  for (let i = 0; i < 4; i += 1) s += (a[i]! - b[i]!) ** 2;
  return Math.sqrt(s);
}

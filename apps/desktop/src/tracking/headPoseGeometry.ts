/**
 * Head-pose Euler extraction from MediaPipe Face Landmarker facial
 * transformation matrices (@mediapipe/tasks-vision@0.10.21).
 *
 * Storage (verified against MediaPipe Tasks docs / Java FaceLandmarkerResult):
 * the 4×4 matrix is a flat **column-major** float16 array of length 16.
 * Element (row r, column c) is at `data[c * rows + r]` with rows=columns=4.
 * The upper-left 3×3 is the rotation mapping the canonical face model into
 * the detected face’s metric/camera space.
 *
 * Looksy angle labels (camera space, degrees):
 * - yaw   — turn about vertical (Y): subject looking left/right
 * - pitch — nod about lateral (X): chin up/down
 * - roll  — tilt about depth (Z): ear toward shoulder
 *
 * Decomposition is intrinsic **YXZ** (R ≈ Ry(yaw) · Rx(pitch) · Rz(roll)),
 * which assigns pure Ry → yaw, pure Rx → pitch, pure Rz → roll.
 *
 * Task 03.10: the pre-03.10 extractor used a ZYX-style formula that cyclically
 * mislabeled axes (pure yaw→pitch, pure pitch→roll, pure roll→yaw).
 */

export type HeadPoseDegrees = {
  yaw: number;
  pitch: number;
  roll: number;
};

export type FacialTransformMatrix = {
  rows?: number;
  columns?: number;
  data: number[];
};

/** Documented MediaPipe Tasks Vision package this unpacking targets. */
export const MEDIAPIPE_TASKS_VISION_POSE_VERSION = "0.10.21";

/** Column-major layout: index of matrix element (r, c). */
export function columnMajorIndex(
  row: number,
  col: number,
  rows = 4,
): number {
  return col * rows + row;
}

/** Pose-convention id embedded in Task 03.11+ exports. */
export const POSE_CONVENTION_VERSION =
  "yxz_v1_mediapipe_tasks_vision_0.10.21" as const;

/** Minimum |det(R)| and column norms for a usable rotation. */
export const MIN_ROTATION_DET = 0.5;
export const MIN_COLUMN_NORM = 0.5;
export const MAX_COLUMN_DOT = 0.35;

function columnNorm(r: number[][], col: number): number {
  return Math.hypot(r[0]![col]!, r[1]![col]!, r[2]![col]!);
}

function columnDot(r: number[][], a: number, b: number): number {
  return (
    r[0]![a]! * r[0]![b]! + r[1]![a]! * r[1]![b]! + r[2]![a]! * r[2]![b]!
  );
}

function det3(r: number[][]): number {
  return (
    r[0]![0]! * (r[1]![1]! * r[2]![2]! - r[1]![2]! * r[2]![1]!) -
    r[0]![1]! * (r[1]![0]! * r[2]![2]! - r[1]![2]! * r[2]![0]!) +
    r[0]![2]! * (r[1]![0]! * r[2]![1]! - r[1]![1]! * r[2]![0]!)
  );
}

/**
 * Reject degenerate / non-orthonormal 3×3 blocks (near-zero det, collapsed
 * columns, or strongly non-orthogonal axes).
 */
export function isUsableRotation3x3(r: number[][]): boolean {
  if (r.length !== 3 || r.some((row) => row.length !== 3)) return false;
  for (const row of r) {
    for (const v of row) {
      if (!Number.isFinite(v)) return false;
    }
  }
  const d = Math.abs(det3(r));
  if (!(d >= MIN_ROTATION_DET)) return false;
  for (let c = 0; c < 3; c += 1) {
    if (!(columnNorm(r, c) >= MIN_COLUMN_NORM)) return false;
  }
  if (Math.abs(columnDot(r, 0, 1)) > MAX_COLUMN_DOT) return false;
  if (Math.abs(columnDot(r, 0, 2)) > MAX_COLUMN_DOT) return false;
  if (Math.abs(columnDot(r, 1, 2)) > MAX_COLUMN_DOT) return false;
  return true;
}

/**
 * Read the 3×3 rotation from a MediaPipe facial transformation matrix.
 * Returns null when dimensions/data are missing, non-finite, or degenerate.
 */
export function readRotation3x3(
  matrix: FacialTransformMatrix | null | undefined,
): number[][] | null {
  if (!matrix?.data) return null;
  const rows = matrix.rows ?? 4;
  const cols = matrix.columns ?? 4;
  if (rows < 3 || cols < 3 || matrix.data.length < rows * cols) return null;
  if (matrix.data.length < 16 && rows === 4 && cols === 4) return null;

  const r: number[][] = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  for (let row = 0; row < 3; row += 1) {
    for (let col = 0; col < 3; col += 1) {
      const v = matrix.data[columnMajorIndex(row, col, rows)];
      if (v == null || !Number.isFinite(v)) return null;
      r[row]![col] = v;
    }
  }
  if (!isUsableRotation3x3(r)) return null;
  return r;
}

/**
 * Build a column-major 4×4 facial transform from a 3×3 rotation (tests / synth).
 */
export function facialMatrixFromRotation3x3(
  r: number[][],
  options?: { translation?: [number, number, number] },
): FacialTransformMatrix {
  const data = new Array(16).fill(0);
  for (let row = 0; row < 3; row += 1) {
    for (let col = 0; col < 3; col += 1) {
      data[columnMajorIndex(row, col)] = r[row]![col]!;
    }
  }
  const [tx, ty, tz] = options?.translation ?? [0, 0, 0];
  data[columnMajorIndex(0, 3)] = tx;
  data[columnMajorIndex(1, 3)] = ty;
  data[columnMajorIndex(2, 3)] = tz;
  data[columnMajorIndex(3, 3)] = 1;
  return { rows: 4, columns: 4, data };
}

function deg(rad: number): number {
  return (rad * 180) / Math.PI;
}

function rad(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

/** Rotation about X (pitch axis) in degrees. */
export function rotationX(degrees: number): number[][] {
  const a = rad(degrees);
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [
    [1, 0, 0],
    [0, c, -s],
    [0, s, c],
  ];
}

/** Rotation about Y (yaw axis) in degrees. */
export function rotationY(degrees: number): number[][] {
  const a = rad(degrees);
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [
    [c, 0, s],
    [0, 1, 0],
    [-s, 0, c],
  ];
}

/** Rotation about Z (roll axis) in degrees. */
export function rotationZ(degrees: number): number[][] {
  const a = rad(degrees);
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [
    [c, -s, 0],
    [s, c, 0],
    [0, 0, 1],
  ];
}

/** Multiply 3×3 matrices: a · b. */
export function matMul3(a: number[][], b: number[][]): number[][] {
  const out: number[][] = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  for (let i = 0; i < 3; i += 1) {
    for (let j = 0; j < 3; j += 1) {
      out[i]![j] =
        a[i]![0]! * b[0]![j]! +
        a[i]![1]! * b[1]![j]! +
        a[i]![2]! * b[2]![j]!;
    }
  }
  return out;
}

/**
 * Intrinsic YXZ composition used by matrixToHeadPose:
 * R = Ry(yaw) · Rx(pitch) · Rz(roll).
 */
export function composeYxzDegrees(
  yaw: number,
  pitch: number,
  roll: number,
): number[][] {
  return matMul3(rotationY(yaw), matMul3(rotationX(pitch), rotationZ(roll)));
}

/**
 * Convert a MediaPipe facial transformation matrix to yaw/pitch/roll degrees.
 * Returns null for malformed / non-finite input.
 */
export function matrixToHeadPose(
  matrix: FacialTransformMatrix | null | undefined,
): HeadPoseDegrees | null {
  const r = readRotation3x3(matrix);
  if (!r) return null;

  const r10 = r[1]![0]!;
  const r11 = r[1]![1]!;
  const r12 = r[1]![2]!;
  const r02 = r[0]![2]!;
  const r22 = r[2]![2]!;

  // YXZ: pitch from r12 = −sin(pitch); yaw/roll from remaining columns/rows.
  const pitch = deg(Math.atan2(-r12, Math.hypot(r10, r11)));
  const yaw = deg(Math.atan2(r02, r22));
  const roll = deg(Math.atan2(r10, r11));

  if (![yaw, pitch, roll].every(Number.isFinite)) return null;
  return { yaw, pitch, roll };
}

/**
 * Live orientation coach hints from instantaneous Euler degrees.
 * Intended for Settings diagnostics while the operator nods / turns / tilts.
 */
export function orientationDiagnosticHints(pose: HeadPoseDegrees | null): {
  primaryChannel: "yaw" | "pitch" | "roll" | "neutral" | "unavailable";
  summary: string;
  cues: string[];
} {
  if (!pose) {
    return {
      primaryChannel: "unavailable",
      summary: "Head pose unavailable.",
      cues: ["Start tracking with a visible face to enable orientation checks."],
    };
  }
  const absYaw = Math.abs(pose.yaw);
  const absPitch = Math.abs(pose.pitch);
  const absRoll = Math.abs(pose.roll);
  const thresh = 8;
  const cues = [
    "Nod (chin up/down) should move pitch.",
    "Turn (look left/right) should move yaw.",
    "Tilt (ear to shoulder) should move roll.",
    "Angles are camera-space degrees (preview is mirrored; signs follow the matrix, not the mirror).",
  ];
  const dominant = Math.max(absYaw, absPitch, absRoll);
  if (dominant < thresh) {
    return {
      primaryChannel: "neutral",
      summary: `Near neutral — y ${pose.yaw.toFixed(0)}° · p ${pose.pitch.toFixed(0)}° · r ${pose.roll.toFixed(0)}°.`,
      cues,
    };
  }
  if (dominant === absPitch) {
    return {
      primaryChannel: "pitch",
      summary: `Nodding / pitch dominant (${pose.pitch.toFixed(0)}°).`,
      cues,
    };
  }
  if (dominant === absYaw) {
    return {
      primaryChannel: "yaw",
      summary: `Turning / yaw dominant (${pose.yaw.toFixed(0)}°).`,
      cues,
    };
  }
  return {
    primaryChannel: "roll",
    summary: `Tilting / roll dominant (${pose.roll.toFixed(0)}°).`,
    cues,
  };
}

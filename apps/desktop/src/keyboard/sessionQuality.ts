/**
 * Session-quality diagnostics: lighting + head drift (Task 05.6c).
 * Aggregates only — eye crops are never retained.
 */

import type { FaceFeaturesV1, LandmarkPoint } from "../tracking/types";

/** Thresholds (logged at session start). */
export const SESSION_QUALITY = {
  /** Live distance vs baseline. */
  distanceChangeFrac: 0.06,
  /** Face-centre shift as a fraction of frame width (normalized x/y). */
  faceCentreMoveFrac: 0.04,
  /** Absolute yaw / pitch change (degrees). */
  yawPitchChangeDeg: 5,
  /** Mean eye-crop luma (0–255); below → low-light warning. */
  eyeBrightnessMin: 45,
  /** Eye-crop luma std-dev; below → low-contrast / flat lighting. */
  eyeContrastMin: 12,
} as const;

export type SessionQualitySnapshot = {
  faceCentreNormX: number | null;
  faceCentreNormY: number | null;
  distanceMm: number | null;
  yawDeg: number | null;
  pitchDeg: number | null;
  /** Mean luma of eye crop(s), 0–255. */
  eyeBrightness: number | null;
  /** Luma standard deviation of eye crop(s). */
  eyeContrast: number | null;
};

export type SessionQualityDrift = {
  distanceChangeFrac: number | null;
  faceCentreMoveFrac: number | null;
  yawChangeDeg: number | null;
  pitchChangeDeg: number | null;
  eyeBrightness: number | null;
  eyeContrast: number | null;
};

export type SessionQualityWarningKind = "moved" | "low_light";

export type SessionQualityWarning = {
  kind: SessionQualityWarningKind;
  message: string;
};

export function logSessionQualityThresholds(
  log: (msg: string) => void = console.info,
): void {
  log(
    `[session-quality] thresholds: distance>±${(SESSION_QUALITY.distanceChangeFrac * 100).toFixed(0)}% · face>±${(SESSION_QUALITY.faceCentreMoveFrac * 100).toFixed(0)}% frame · yaw/pitch>±${SESSION_QUALITY.yawPitchChangeDeg}° · brightness<${SESSION_QUALITY.eyeBrightnessMin} · contrast<${SESSION_QUALITY.eyeContrastMin}`,
  );
}

/** Mean of MediaPipe face mesh points in normalized image coords. */
export function faceCentreNorm(
  landmarks: readonly LandmarkPoint[] | null | undefined,
): { x: number; y: number } | null {
  if (!landmarks?.length) return null;
  let sx = 0;
  let sy = 0;
  let n = 0;
  for (const p of landmarks) {
    if (!(Number.isFinite(p.x) && Number.isFinite(p.y))) continue;
    sx += p.x;
    sy += p.y;
    n += 1;
  }
  if (!n) return null;
  return { x: sx / n, y: sy / n };
}

/**
 * Mean brightness and contrast (std) of an RGBA eye crop.
 * Returns aggregates only — the caller must drop the pixel buffer.
 */
export function eyeLightingStats(
  rgba:
    | ArrayLike<number>
    | { data: ArrayLike<number>; width?: number; height?: number },
): { brightness: number; contrast: number } | null {
  const data =
    typeof rgba === "object" &&
    rgba != null &&
    "data" in rgba &&
    (rgba as { data: ArrayLike<number> }).data != null
      ? (rgba as { data: ArrayLike<number> }).data
      : (rgba as ArrayLike<number>);
  const nPix = Math.floor(data.length / 4);
  if (nPix < 4) return null;
  let sum = 0;
  // Rec. 601 luma.
  for (let i = 0; i < nPix; i += 1) {
    const o = i * 4;
    sum += 0.299 * data[o]! + 0.587 * data[o + 1]! + 0.114 * data[o + 2]!;
  }
  const brightness = sum / nPix;
  let varSum = 0;
  for (let i = 0; i < nPix; i += 1) {
    const o = i * 4;
    const y = 0.299 * data[o]! + 0.587 * data[o + 1]! + 0.114 * data[o + 2]!;
    const d = y - brightness;
    varSum += d * d;
  }
  const contrast = Math.sqrt(varSum / nPix);
  return { brightness, contrast };
}

export function snapshotFromFeatures(options: {
  features: FaceFeaturesV1 | null | undefined;
  distanceMm: number | null;
  eyePatch?:
    | ImageData
    | { data: ArrayLike<number>; width?: number; height?: number }
    | null;
}): SessionQualitySnapshot {
  const f = options.features;
  const centre = faceCentreNorm(f?.face_landmarks);
  const lighting = options.eyePatch
    ? eyeLightingStats(options.eyePatch)
    : null;
  return {
    faceCentreNormX: centre?.x ?? null,
    faceCentreNormY: centre?.y ?? null,
    distanceMm: options.distanceMm,
    yawDeg: f?.head_pose?.yaw ?? null,
    pitchDeg: f?.head_pose?.pitch ?? null,
    eyeBrightness: lighting?.brightness ?? null,
    eyeContrast: lighting?.contrast ?? null,
  };
}

/** Field-wise median of numeric snapshots (for calib baseline). */
export function medianSessionQuality(
  samples: readonly SessionQualitySnapshot[],
): SessionQualitySnapshot | null {
  if (!samples.length) return null;
  const med = (vals: number[]) => {
    if (!vals.length) return null;
    const s = [...vals].sort((a, b) => a - b);
    const mid = s.length >> 1;
    return s.length % 2 === 1 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
  };
  const pick = (key: keyof SessionQualitySnapshot) =>
    med(
      samples
        .map((s) => s[key])
        .filter((v): v is number => v != null && Number.isFinite(v)),
    );
  return {
    faceCentreNormX: pick("faceCentreNormX"),
    faceCentreNormY: pick("faceCentreNormY"),
    distanceMm: pick("distanceMm"),
    yawDeg: pick("yawDeg"),
    pitchDeg: pick("pitchDeg"),
    eyeBrightness: pick("eyeBrightness"),
    eyeContrast: pick("eyeContrast"),
  };
}

export function computeSessionQualityDrift(
  baseline: SessionQualitySnapshot,
  live: SessionQualitySnapshot,
): SessionQualityDrift {
  const distFrac =
    baseline.distanceMm != null &&
    live.distanceMm != null &&
    baseline.distanceMm > 0
      ? Math.abs(live.distanceMm - baseline.distanceMm) / baseline.distanceMm
      : null;
  let faceMove: number | null = null;
  if (
    baseline.faceCentreNormX != null &&
    baseline.faceCentreNormY != null &&
    live.faceCentreNormX != null &&
    live.faceCentreNormY != null
  ) {
    // Fraction of frame width: Euclidean in normalized coords ≈ width units.
    faceMove = Math.hypot(
      live.faceCentreNormX - baseline.faceCentreNormX,
      live.faceCentreNormY - baseline.faceCentreNormY,
    );
  }
  const yawChange =
    baseline.yawDeg != null && live.yawDeg != null
      ? Math.abs(live.yawDeg - baseline.yawDeg)
      : null;
  const pitchChange =
    baseline.pitchDeg != null && live.pitchDeg != null
      ? Math.abs(live.pitchDeg - baseline.pitchDeg)
      : null;
  return {
    distanceChangeFrac: distFrac,
    faceCentreMoveFrac: faceMove,
    yawChangeDeg: yawChange,
    pitchChangeDeg: pitchChange,
    eyeBrightness: live.eyeBrightness,
    eyeContrast: live.eyeContrast,
  };
}

/**
 * Prefer "moved" over "low_light" when both apply (recalibrate addresses both).
 */
export function evaluateSessionQualityWarnings(
  drift: SessionQualityDrift,
  thresholds: typeof SESSION_QUALITY = SESSION_QUALITY,
): SessionQualityWarning | null {
  const moved =
    (drift.distanceChangeFrac != null &&
      drift.distanceChangeFrac > thresholds.distanceChangeFrac) ||
    (drift.faceCentreMoveFrac != null &&
      drift.faceCentreMoveFrac > thresholds.faceCentreMoveFrac) ||
    (drift.yawChangeDeg != null &&
      drift.yawChangeDeg > thresholds.yawPitchChangeDeg) ||
    (drift.pitchChangeDeg != null &&
      drift.pitchChangeDeg > thresholds.yawPitchChangeDeg);
  if (moved) {
    return {
      kind: "moved",
      message:
        "You've moved since calibrating — recalibrate in this position",
    };
  }
  const lowLight =
    (drift.eyeBrightness != null &&
      drift.eyeBrightness < thresholds.eyeBrightnessMin) ||
    (drift.eyeContrast != null &&
      drift.eyeContrast < thresholds.eyeContrastMin);
  if (lowLight) {
    return {
      kind: "low_light",
      message: "Low light on your face — add light from the front",
    };
  }
  return null;
}

/** Export-safe numbers-only quality block (no arrays / buffers). */
export type SessionQualityExport = {
  baseline: SessionQualitySnapshot;
  live: SessionQualitySnapshot;
  drift: SessionQualityDrift;
  warning: SessionQualityWarningKind | null;
  warningMessage: string | null;
  thresholds: {
    distanceChangeFrac: number;
    faceCentreMoveFrac: number;
    yawPitchChangeDeg: number;
    eyeBrightnessMin: number;
    eyeContrastMin: number;
  };
};

export function buildSessionQualityExport(
  baseline: SessionQualitySnapshot,
  live: SessionQualitySnapshot,
): SessionQualityExport {
  const drift = computeSessionQualityDrift(baseline, live);
  const warn = evaluateSessionQualityWarnings(drift);
  return {
    baseline: { ...baseline },
    live: { ...live },
    drift: { ...drift },
    warning: warn?.kind ?? null,
    warningMessage: warn?.message ?? null,
    thresholds: { ...SESSION_QUALITY },
  };
}

/** True when a value tree contains only JSON-safe scalars / plain objects. */
export function sessionQualityExportIsNumbersOnly(value: unknown): boolean {
  if (value == null) return true;
  if (typeof value === "number" || typeof value === "string" || typeof value === "boolean") {
    return true;
  }
  if (Array.isArray(value)) {
    // Quality export must not ship pixel arrays.
    if (
      value.length > 64 &&
      value.every((x) => typeof x === "number")
    ) {
      return false;
    }
    return value.every(sessionQualityExportIsNumbersOnly);
  }
  if (typeof value === "object") {
    // Duck-type ImageData (unavailable in some Node test envs).
    if (
      typeof ImageData !== "undefined" &&
      value instanceof ImageData
    ) {
      return false;
    }
    if (
      "data" in value &&
      "width" in value &&
      "height" in value &&
      ArrayBuffer.isView((value as { data: unknown }).data)
    ) {
      return false;
    }
    if (ArrayBuffer.isView(value)) return false;
    return Object.values(value as Record<string, unknown>).every(
      sessionQualityExportIsNumbersOnly,
    );
  }
  return false;
}

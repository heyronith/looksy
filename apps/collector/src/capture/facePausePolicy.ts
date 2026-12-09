/**
 * Face framing, baseline locking, and cause-specific pause/resume policy (Task 06.0g).
 * Pure functions and small state helpers so unit tests and CaptureController share
 * identical logic.
 */

import { median } from "../keyboard/glanceLabDistance";
import { faceCentreNorm, SESSION_QUALITY } from "../keyboard/sessionQuality";
import type { LandmarkPoint } from "../tracking/types";

/** All landmarks must stay inside [margin, 1 - margin] on both axes. */
export const FACE_FRAME_MARGIN = 0.03;
/** Face centre must stay inside [0.15, 0.85] on both axes. */
export const FACE_CENTRE_MIN = 0.15;
export const FACE_CENTRE_MAX = 0.85;

/** Setup distance green band (mm). */
export const DISTANCE_MIN_MM = 450;
export const DISTANCE_MAX_MM = 650;

/** Hold window for locking baseline distance before Continue. */
export const BASELINE_WINDOW_MS = 2000;

/** Auto-pause triggers. */
export const FACE_LOST_PAUSE_MS = 300;
export const DISTANCE_DRIFT_PAUSE_FRAC = 0.15;

/** Cause-specific auto-resume criteria (lighting never blocks resume). */
export const FACE_RESUME_HOLD_MS = 500;
export const DISTANCE_RESUME_FRAC = 0.08;
export const DISTANCE_RESUME_HOLD_MS = 1000;

/** Show "Continue from here" after paused this long. */
export const REBASELINE_AFTER_PAUSED_MS = 5000;

export type FaceBoxNorm = {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
};

export type FaceFrameEvaluation = {
  facePresent: boolean;
  faceOk: boolean;
  centre: { x: number; y: number } | null;
  /** Bounding-box size in pixels (max of pixel width and pixel height). */
  sizePx: number | null;
  /** Pixel-derived ratio against the frame's long edge (no mixed normalized axes). */
  sizeRatio: number | null;
  boxNorm: FaceBoxNorm | null;
};

/**
 * Evaluate whether the face is fully in frame:
 * - all finite landmarks inside [0.03, 0.97] on both x and y;
 * - face centre inside [0.15, 0.85] on both x and y;
 * - no size rule here (distance 45–65 cm is the size check).
 * Size is computed strictly in pixels from frameWidthPx × frameHeightPx.
 */
export function evaluateFaceInFrame(
  landmarks: readonly LandmarkPoint[] | null | undefined,
  frameWidthPx: number,
  frameHeightPx: number,
): FaceFrameEvaluation {
  if (!landmarks || landmarks.length < 100) {
    return {
      facePresent: false,
      faceOk: false,
      centre: null,
      sizePx: null,
      sizeRatio: null,
      boxNorm: null,
    };
  }

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let count = 0;

  for (const p of landmarks) {
    if (!(Number.isFinite(p.x) && Number.isFinite(p.y))) continue;
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
    count += 1;
  }

  if (count < 100 || !(maxX > minX && maxY > minY)) {
    return {
      facePresent: false,
      faceOk: false,
      centre: null,
      sizePx: null,
      sizeRatio: null,
      boxNorm: null,
    };
  }

  const centre = faceCentreNorm(landmarks);
  const allInsideMargin =
    minX >= FACE_FRAME_MARGIN &&
    maxX <= 1 - FACE_FRAME_MARGIN &&
    minY >= FACE_FRAME_MARGIN &&
    maxY <= 1 - FACE_FRAME_MARGIN;
  const centreInBounds =
    centre != null &&
    centre.x >= FACE_CENTRE_MIN &&
    centre.x <= FACE_CENTRE_MAX &&
    centre.y >= FACE_CENTRE_MIN &&
    centre.y <= FACE_CENTRE_MAX;

  const hasDims = frameWidthPx > 0 && frameHeightPx > 0;
  const widthPx = hasDims ? (maxX - minX) * frameWidthPx : null;
  const heightPx = hasDims ? (maxY - minY) * frameHeightPx : null;
  const sizePx =
    widthPx != null && heightPx != null ? Math.max(widthPx, heightPx) : null;
  const longEdge = hasDims ? Math.max(frameWidthPx, frameHeightPx) : 0;
  const sizeRatio = sizePx != null && longEdge > 0 ? sizePx / longEdge : null;

  return {
    facePresent: true,
    faceOk: allInsideMargin && centreInBounds,
    centre,
    sizePx,
    sizeRatio,
    boxNorm: { minX, maxX, minY, maxY },
  };
}

export function classifyLighting(
  brightness: number | null,
  contrast: number | null,
): "bad" | "warn" | "ok" {
  if (
    brightness != null &&
    contrast != null &&
    brightness >= SESSION_QUALITY.eyeBrightnessMin &&
    contrast >= SESSION_QUALITY.eyeContrastMin
  ) {
    return "ok";
  }
  if (
    brightness != null &&
    brightness >= SESSION_QUALITY.eyeBrightnessMin * 0.7
  ) {
    return "warn";
  }
  return "bad";
}

export type TimedDistanceSample = {
  tPerfMs: number;
  distanceMm: number;
};

/** Push sample and keep only those within [tPerfMs - windowMs, tPerfMs]. */
export function pushTimedDistance(
  samples: TimedDistanceSample[],
  tPerfMs: number,
  distanceMm: number,
  windowMs = BASELINE_WINDOW_MS,
): void {
  if (!Number.isFinite(distanceMm) || distanceMm <= 0) return;
  samples.push({ tPerfMs, distanceMm });
  const cutoff = tPerfMs - windowMs;
  while (samples.length > 0 && samples[0]!.tPerfMs < cutoff) {
    samples.shift();
  }
}

export function medianDistanceMm(
  samples: readonly TimedDistanceSample[],
): number | null {
  if (!samples.length) return null;
  return median(samples.map((s) => s.distanceMm));
}

export type PauseReasonKind = "face_lost" | "distance_drift";

export type ResumeEvalInput = {
  pauseReason: string | null;
  pausedAtMs: number | null;
  resumeHoldSinceMs: number | null;
  facePresent: boolean;
  distanceMm: number | null;
  distanceBaselineMm: number | null;
  tPerfMs: number;
};

export type ResumeEvalResult = {
  resumeHoldSinceMs: number | null;
  /** 0..1 progress towards automatic resume. */
  progress: number;
  shouldResume: boolean;
  pausedElapsedMs: number;
  canRebaseline: boolean;
};

/**
 * Cause-specific resume evaluation:
 * - face_lost: face present for 500 ms.
 * - distance_drift: face present and within 8% of baseline for 1 s.
 * Lighting is intentionally NOT an input — it never blocks resume.
 */
export function evaluatePauseResume(input: ResumeEvalInput): ResumeEvalResult {
  const pausedElapsedMs =
    input.pausedAtMs != null ? Math.max(0, input.tPerfMs - input.pausedAtMs) : 0;
  const canRebaseline = pausedElapsedMs >= REBASELINE_AFTER_PAUSED_MS;

  let criterionMet = false;
  let holdMs = FACE_RESUME_HOLD_MS;

  if (input.pauseReason === "face_lost") {
    criterionMet = input.facePresent;
    holdMs = FACE_RESUME_HOLD_MS;
  } else if (input.pauseReason === "distance_drift") {
    holdMs = DISTANCE_RESUME_HOLD_MS;
    criterionMet =
      input.facePresent &&
      input.distanceMm != null &&
      input.distanceBaselineMm != null &&
      input.distanceBaselineMm > 0 &&
      Math.abs(input.distanceMm - input.distanceBaselineMm) /
        input.distanceBaselineMm <=
        DISTANCE_RESUME_FRAC;
  } else {
    criterionMet = input.facePresent;
    holdMs = FACE_RESUME_HOLD_MS;
  }

  if (!criterionMet) {
    return {
      resumeHoldSinceMs: null,
      progress: 0,
      shouldResume: false,
      pausedElapsedMs,
      canRebaseline,
    };
  }

  const since = input.resumeHoldSinceMs ?? input.tPerfMs;
  const held = Math.max(0, input.tPerfMs - since);
  const progress = Math.min(1, held / holdMs);
  return {
    resumeHoldSinceMs: since,
    progress,
    shouldResume: held >= holdMs,
    pausedElapsedMs,
    canRebaseline,
  };
}

export function formatPauseReason(
  reason: string | null,
  baselineMm: number | null,
  liveMm: number | null,
): string {
  if (reason === "face_lost") {
    return "face not visible";
  }
  if (reason === "distance_drift") {
    if (baselineMm != null && liveMm != null) {
      const wasCm = Math.round(baselineMm / 10);
      const nowCm = Math.round(liveMm / 10);
      return `you moved: was ${wasCm} cm, now ${nowCm} cm`;
    }
    return "you moved too far from your starting distance";
  }
  return "capture paused";
}

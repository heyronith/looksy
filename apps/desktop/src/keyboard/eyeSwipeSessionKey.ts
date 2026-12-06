/**
 * Primitive identity for one EyeSwipeSession per keyboard entry (Task 05.3h).
 * Object prop identity from the parent must not recreate the session.
 */

import type { EyeSwipeMode } from "./eyeSwipeSession";

export type EyeSwipeSessionKeyInput = {
  mode: EyeSwipeMode;
  planeLeft: number;
  planeTop: number;
  planeWidth: number;
  planeHeight: number;
  physicalWidthMm: number;
  physicalHeightMm: number;
  viewingDistanceMm: number;
  appGitSha: string;
  wetRefitApplied: boolean;
  wetRefitValidationMedianDeg: number | null;
};

/** Stable string key — equal values → one session even when objects are new. */
export function eyeSwipeSessionKey(input: EyeSwipeSessionKeyInput): string {
  return [
    input.mode,
    input.planeLeft,
    input.planeTop,
    input.planeWidth,
    input.planeHeight,
    input.physicalWidthMm,
    input.physicalHeightMm,
    input.viewingDistanceMm,
    input.appGitSha,
    input.wetRefitApplied ? 1 : 0,
    input.wetRefitValidationMedianDeg ?? "null",
  ].join("|");
}

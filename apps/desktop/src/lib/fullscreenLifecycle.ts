/**
 * Pure helpers for Task 03.11 fullscreen prepare → freeze lifecycle.
 * Keeps CalibrationPanel orchestration testable without Tauri.
 */

import type { PlaneBounds } from "../gaze/types";
import {
  geometrySnapshotsDiffer,
  planeMatchesFullscreenViewport,
  type WindowGeometrySnapshot,
} from "./windowGeometry";

export type FullscreenPrepareResult =
  | {
      ok: true;
      frozenWindow: WindowGeometrySnapshot;
      frozenPlane: PlaneBounds;
      devicePixelRatio: number;
    }
  | { ok: false; error: string };

/**
 * Decide whether preparing geometry is stable enough to freeze.
 * Requires confirmed native fullscreen, matching consecutive window snapshots,
 * and a plane that fills the logical inner viewport.
 */
export function evaluateFullscreenFreezeReady(options: {
  confirmedWindow: WindowGeometrySnapshot | null;
  previousWindow: WindowGeometrySnapshot | null;
  plane: PlaneBounds | null;
  devicePixelRatio: number;
}): FullscreenPrepareResult {
  const { confirmedWindow, previousWindow, plane, devicePixelRatio } = options;
  if (!confirmedWindow) {
    return { ok: false, error: "Window geometry unavailable during prepare." };
  }
  if (!confirmedWindow.fullscreen || confirmedWindow.decorations) {
    return {
      ok: false,
      error: "Native borderless fullscreen not confirmed.",
    };
  }
  if (!(devicePixelRatio > 0) || !Number.isFinite(devicePixelRatio)) {
    return { ok: false, error: "Invalid devicePixelRatio during prepare." };
  }
  if (
    previousWindow &&
    geometrySnapshotsDiffer(previousWindow, confirmedWindow)
  ) {
    return { ok: false, error: "Fullscreen window geometry still settling." };
  }
  if (!plane || !(plane.width > 100) || !(plane.height > 100)) {
    return { ok: false, error: "Fullscreen plane rect not ready." };
  }
  if (!planeMatchesFullscreenViewport(plane, confirmedWindow)) {
    return {
      ok: false,
      error:
        "Calibration plane does not yet fill the fullscreen viewport — not freezing prior/partial rect.",
    };
  }
  return {
    ok: true,
    frozenWindow: { ...confirmedWindow },
    frozenPlane: { ...plane },
    devicePixelRatio,
  };
}

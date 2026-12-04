import { applyModel } from "./fitCalibration";
import { median } from "./linalg";
import type {
  CalibrationModelV1,
  CollectedSample,
  PlaneBounds,
  Point2,
  SmoothingProbe,
} from "./types";

/**
 * Causal moving-average smoother over predictions, grouped by validation target.
 * History resets when `targetId` changes so one fixation cannot bleed into the next.
 *
 * `theoreticalLagMs` ≈ windowMs / 2 is the approximate effective lag of a uniform
 * causal moving-average filter — **not** a measured wall-clock processing delay
 * (the filter does not wait for future frames).
 *
 * Fixation-only gains often do **not** transfer to continuous eye-swipe
 * trajectories: swipe decoding needs responsive motion, and lag blurs path
 * curvature a decoder would rely on.
 */
export function probeTemporalSmoothing(options: {
  model: CalibrationModelV1;
  validationSamples: CollectedSample[];
  calibrationPlane: PlaneBounds;
  windowMs?: number;
}): SmoothingProbe {
  const windowMs = options.windowMs ?? 200;
  const plane = options.calibrationPlane;
  const usable = options.validationSamples
    .filter((s) => s.features.validity === "valid" && s.features.vector)
    .slice()
    .sort((a, b) => {
      const byTarget = a.targetId.localeCompare(b.targetId);
      if (byTarget !== 0) return byTarget;
      return a.features.timestamp_ms - b.features.timestamp_ms;
    });

  const rawErrs: number[] = [];
  const smoothErrs: number[] = [];
  let history: Array<{ t: number; p: Point2 }> = [];
  let activeTargetId: string | null = null;

  for (const s of usable) {
    if (s.targetId !== activeTargetId) {
      history = [];
      activeTargetId = s.targetId;
    }

    const pred = applyModel(options.model, s.features.vector!);
    const t = s.features.timestamp_ms;
    const dx = (pred.x - s.target.x) * plane.width;
    const dy = (pred.y - s.target.y) * plane.height;
    rawErrs.push(Math.hypot(dx, dy));

    history.push({ t, p: pred });
    const cutoff = t - windowMs;
    while (history.length && history[0]!.t < cutoff) history.shift();
    const sx = history.reduce((a, h) => a + h.p.x, 0) / history.length;
    const sy = history.reduce((a, h) => a + h.p.y, 0) / history.length;
    const sdx = (sx - s.target.x) * plane.width;
    const sdy = (sy - s.target.y) * plane.height;
    smoothErrs.push(Math.hypot(sdx, sdy));
  }

  return {
    windowMs,
    theoreticalLagMs: windowMs / 2,
    rawMedianPx: median(rawErrs),
    smoothedMedianPx: median(smoothErrs),
    note:
      "Per-target causal moving-average (history resets at target boundaries). theoreticalLagMs ≈ window/2 is filter lag theory, not measured processing delay. Fixation gains may not help continuous swipe decoding.",
  };
}

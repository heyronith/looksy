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
 * Causal moving-average smoother over predictions ordered by feature timestamp.
 * Added latency ≈ windowMs / 2 for a uniform window (documented, not claimed optimal).
 *
 * Fixation-only gains from smoothing often do **not** transfer to continuous
 * eye-swipe trajectories: swipe decoding needs responsive motion, and lag
 * blurs path curvature that a decoder would rely on.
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
    .sort((a, b) => a.features.timestamp_ms - b.features.timestamp_ms);

  const rawErrs: number[] = [];
  const smoothErrs: number[] = [];
  const history: Array<{ t: number; p: Point2 }> = [];

  for (const s of usable) {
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
    addedLatencyMs: windowMs / 2,
    rawMedianPx: median(rawErrs),
    smoothedMedianPx: median(smoothErrs),
    note:
      "Moving-average fixation smoother. Latency ≈ window/2. Improvements on held-out fixations may not help continuous swipe decoding, which needs low-lag motion.",
  };
}

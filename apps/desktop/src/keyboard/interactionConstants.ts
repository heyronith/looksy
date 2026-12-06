/**
 * Eye-swipe interaction thresholds (Task 05.3 / 05.3f).
 * Keep every gesture number in this one file.
 */

export const INTERACTION = {
  // --- Task 05.3f: uniform-distance reverse crossing ---
  /** Moving-median window (samples) for gesture detection. */
  hitTestMedianWindow: 5,
  /** Fixation window: smoothed samples in the last this many ms. */
  fixationWindowMs: 250,
  /**
   * Fixation: max distance from mean(W) across W must be ≤ this (degrees).
   */
  fixationRadiusDeg: 1.5,
  /**
   * Max time from the latest anchor sample to complete Up + Return.
   */
  gestureWindowMs: 1_500,
  /**
   * Up: vertical travel (P0.y − y) ≥ this × key height, in degrees.
   * No pad-position or row terms.
   */
  upTravelKeyHeights: 1.5,
  /** Up: |x − P0.x| ≤ this × key width (degrees). */
  upMaxLateralKeyWidths: 1.0,
  /**
   * Return: 2 consecutive smoothed samples within this × key width of P0
   * (Euclidean, degrees).
   */
  returnRadiusKeyWidths: 0.6,
  /** Consecutive smoothed samples required near P0 to complete return. */
  returnConsecutiveSamples: 2,

  // --- Shared ---
  /** Candidate-bar replacement dwell. */
  candidateReplaceDwellMs: 400,
  /** ⌫ / space / ↵ dwell. */
  specialKeyDwellMs: 600,
  /** Special-key dwell survives excursions off-target up to this duration. */
  dwellOffTargetGraceMs: 150,
  /** Cancel in-progress swipe if face lost longer than this. */
  faceLostCancelMs: 1_000,
  /** Cancel swipe if it lasts longer than this. */
  swipeMaxDurationMs: 8_000,

  /** @deprecated Alias for {@link gestureWindowMs}. */
  reverseCrossingWindowMs: 1_500,
  /** @deprecated Alias for {@link fixationWindowMs}. */
  actionPadDwellMs: 250,
  /** @deprecated Alias for {@link fixationWindowMs}. */
  fixationMinMs: 250,
} as const;

/**
 * Eye-swipe reverse-crossing and dwell thresholds (Task 05.3 / 05.3b / 05.3c).
 * Keep every interaction timeout in this one file.
 */

export const INTERACTION = {
  /** Gaze rest on a letter before the action pad appears. */
  actionPadDwellMs: 250,
  /**
   * Max time from pad appearance without entry, or from pad entry without
   * return to the key (also the reverse-crossing return window).
   */
  reverseCrossingWindowMs: 1_500,
  /** Candidate-bar replacement dwell. */
  candidateReplaceDwellMs: 400,
  /** ⌫ / space / ↵ dwell. */
  specialKeyDwellMs: 600,
  /** Cancel in-progress swipe if face lost longer than this. */
  faceLostCancelMs: 1_000,
  /** Cancel swipe if it lasts longer than this. */
  swipeMaxDurationMs: 8_000,

  // --- Task 05.3c: noise / transit tolerance ---
  /** Moving-median window (samples) for interaction hit-testing only. */
  hitTestMedianWindow: 5,
  /** Dwell survives excursions off-target up to this duration. */
  dwellOffTargetGraceMs: 150,
  /**
   * While a pad is shown/entered, resting on a different key this long
   * dismisses the pad (brief pass-overs do not).
   */
  padForeignKeyRestMs: 200,
} as const;
